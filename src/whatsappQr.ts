import qrcode from "qrcode-generator";
import { disconnect, saveConnection, setConnectionProblem } from "./channels/connections";
import { buildQrExternalId, callGateway, phoneLabelFromDigits, QR_CHANNEL, QrGatewayError, type QrSessionView } from "./channels/whatsappQr";
import { mediaToText } from "./mediaText";
import { handleMessage } from "./metaWebhook";
import { resolveTenantByRouteKey } from "./tenants";
import { sendAlertToOwner } from "./vigilante";

// WhatsApp por QR (prueba, no oficial). El gateway (carpeta gateway/) guarda
// las líneas; aquí está la parte del Worker: llaves, emparejamiento desde
// /admin y los avisos firmados que manda el gateway.

export const QR_WEBHOOK_PATH = "/webhook/whatsapp-qr";
export const SIGNATURE_HEADER = "x-radamantis-signature";
const SIGNATURE_TOLERANCE_S = 5 * 60;
const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface QrGateway {
  url: string | null;
  apiKey: string;
  webhookSecret: string;
  lastSeenAt: string | null;
}

export async function getQrGateway(db: D1Database): Promise<QrGateway | null> {
  const row = await db
    .prepare("SELECT url, api_key, webhook_secret, last_seen_at FROM whatsapp_qr_gateway WHERE id = 1")
    .first<{ url: string | null; api_key: string; webhook_secret: string; last_seen_at: string | null }>();
  return row ? { url: row.url, apiKey: row.api_key, webhookSecret: row.webhook_secret, lastSeenAt: row.last_seen_at } : null;
}

const randomHex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");

// Las filas de canal llevan la dirección y la llave copiadas (ver channels/whatsappQr.ts).
async function rewriteBindings(db: D1Database, gateway: Pick<QrGateway, "url" | "apiKey">): Promise<void> {
  await db
    .prepare("UPDATE channel_bindings SET external_id = route_key || '|' || ? || '|' || ? WHERE channel = ?")
    .bind(gateway.url ?? "", gateway.apiKey, QR_CHANNEL)
    .run();
}

// Llaves nuevas. Invalida las anteriores: hay que copiarlas al .env del gateway.
export async function generateQrGatewayKeys(db: D1Database): Promise<QrGateway> {
  const current = await getQrGateway(db);
  const next: QrGateway = { url: current?.url ?? null, apiKey: randomHex(32), webhookSecret: randomHex(32), lastSeenAt: current?.lastSeenAt ?? null };
  await db
    .prepare(
      `INSERT INTO whatsapp_qr_gateway (id, url, api_key, webhook_secret, last_seen_at, updated_at) VALUES (1, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT (id) DO UPDATE SET api_key = excluded.api_key, webhook_secret = excluded.webhook_secret, updated_at = excluded.updated_at`,
    )
    .bind(next.url, next.apiKey, next.webhookSecret, next.lastSeenAt)
    .run();
  await rewriteBindings(db, next);
  return next;
}

export function envBlock(gateway: Pick<QrGateway, "apiKey" | "webhookSecret">, origin: string): string {
  return [`API_KEY=${gateway.apiKey}`, `WEBHOOK_SECRET=${gateway.webhookSecret}`, `WORKER_URL=${origin}`].join("\n");
}

export async function setQrGatewayUrl(db: D1Database, url: string): Promise<void> {
  const gateway = await getQrGateway(db);
  if (!gateway) return;
  await db.prepare("UPDATE whatsapp_qr_gateway SET url = ?, last_seen_at = datetime('now'), updated_at = datetime('now') WHERE id = 1").bind(url).run();
  if (gateway.url !== url) await rewriteBindings(db, { url, apiKey: gateway.apiKey });
}

export async function gatewayOnline(gateway: QrGateway | null): Promise<boolean> {
  if (!gateway?.url) return false;
  try {
    const res = await fetch(`${gateway.url}/health`, { signal: AbortSignal.timeout(4_000) });
    return res.ok;
  } catch {
    return false;
  }
}

// --- Emparejamiento desde /admin ------------------------------------------

export interface QrSessionState extends QrSessionView {
  qrSvg: string | null;
  connected: boolean;
}

function qrSvg(data: string | null): string | null {
  if (!data) return null;
  const qr = qrcode(0, "L");
  qr.addData(data);
  qr.make();
  return qr.createSvgTag({ scalable: true, margin: 4 });
}

async function readyGateway(db: D1Database): Promise<QrGateway & { url: string }> {
  const gateway = await getQrGateway(db);
  if (!gateway) throw new QrGatewayError("Primero genera las llaves del gateway en Plataforma", 409);
  if (!gateway.url) throw new QrGatewayError("El gateway todavía no se ha reportado. Enciéndelo con las llaves de Plataforma", 409);
  return gateway as QrGateway & { url: string };
}

function checkSessionId(tenantId: string): void {
  if (!SESSION_ID.test(tenantId)) throw new QrGatewayError("El id de este cliente tiene caracteres que el gateway no acepta", 400);
}

export async function startQrSession(db: D1Database, tenantId: string, origin: string): Promise<QrSessionState> {
  checkSessionId(tenantId);
  const gateway = await readyGateway(db);
  const view = await callGateway<QrSessionView>(gateway, "/sessions", {
    method: "POST",
    body: { sessionId: tenantId, webhookUrl: `${origin}${QR_WEBHOOK_PATH}`, webhookSecret: gateway.webhookSecret },
  });
  return { ...view, qrSvg: qrSvg(view.qr), connected: false };
}

async function bindQrLine(db: D1Database, tenantId: string, gateway: Pick<QrGateway, "url" | "apiKey">, phoneNumber: string | null): Promise<void> {
  const label = phoneLabelFromDigits(phoneNumber);
  const row = await db.prepare("SELECT label, last_error FROM channel_bindings WHERE tenant_id = ? AND channel = ?").bind(tenantId, QR_CHANNEL).first<{ label: string | null; last_error: string | null }>();
  if (row) {
    if (row.last_error !== null || row.label !== label) {
      await db.prepare("UPDATE channel_bindings SET last_error = NULL, label = COALESCE(?, label) WHERE tenant_id = ? AND channel = ?").bind(label, tenantId, QR_CHANNEL).run();
    }
    return;
  }
  await saveConnection(db, tenantId, QR_CHANNEL, { externalId: buildQrExternalId({ sessionId: tenantId, url: gateway.url ?? "", apiKey: gateway.apiKey }), routeKey: tenantId, label });
}

export async function readQrSession(db: D1Database, tenantId: string): Promise<QrSessionState | null> {
  checkSessionId(tenantId);
  const gateway = await readyGateway(db);
  let view: QrSessionView;
  try {
    view = await callGateway<QrSessionView>(gateway, `/sessions/${encodeURIComponent(tenantId)}`);
  } catch (err) {
    if (err instanceof QrGatewayError && err.status === 404) return null;
    throw err;
  }
  if (view.status === "connected") await bindQrLine(db, tenantId, gateway, view.phoneNumber);
  return { ...view, qrSvg: qrSvg(view.status === "qr" ? view.qr : null), connected: view.status === "connected" };
}

export async function stopQrSession(db: D1Database, tenantId: string): Promise<void> {
  checkSessionId(tenantId);
  if (await disconnect(db, tenantId, QR_CHANNEL)) return; // disconnect() ya le pide al gateway cerrar la sesión.
  const gateway = await readyGateway(db);
  await callGateway(gateway, `/sessions/${encodeURIComponent(tenantId)}`, { method: "DELETE" });
}

// --- Avisos del gateway ----------------------------------------------------

export async function verifyQrSignature(secret: string, body: string, header: string | undefined, nowS = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const match = header?.match(/^t=(\d+),v1=([0-9a-f]{64})$/);
  if (!match || !secret) return false;
  const timestamp = Number(match[1]);
  if (Math.abs(nowS - timestamp) > SIGNATURE_TOLERANCE_S) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const mac = new Uint8Array(match[2].match(/../g)!.map((h) => parseInt(h, 16)));
  return crypto.subtle.verify("HMAC", key, mac, new TextEncoder().encode(`${timestamp}.${body}`));
}

interface Env {
  DB: D1Database;
  AGENT: DurableObjectNamespace;
  OPENAI_API_KEY: string;
}

type QrEvent =
  | {
      event: "message.received";
      sessionId: string;
      data: {
        messageId: string;
        from: string;
        fromAlt: string | null;
        pushName: string | null;
        text: string;
        media?: { kind: "audio" | "image"; mimeType: string; dataBase64: string };
      };
    }
  | { event: "connection.status"; sessionId: string; data: { status: "connected" | "disconnected" | "logged_out"; phoneNumber: string | null } }
  | { event: "gateway.online"; sessionId: string; data: { url: string } };

const PROBLEMS = {
  disconnected: "La línea de WhatsApp por QR se desconectó. Si no vuelve sola en unos minutos, revisa la computadora del gateway",
  logged_out: "Se cerró la sesión de WhatsApp en el teléfono. Hay que volver a escanear el QR",
} as const;

// Lanza si algo falló y conviene que el gateway reintente.
export async function handleQrWebhook(env: Env, event: QrEvent): Promise<void> {
  if (event.event === "gateway.online") {
    const url = event.data?.url ?? "";
    if (/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(url)) await setQrGatewayUrl(env.DB, url);
    return;
  }
  if (!SESSION_ID.test(event.sessionId ?? "")) return;

  if (event.event === "connection.status") {
    const { status, phoneNumber } = event.data;
    if (status === "connected") {
      const gateway = await getQrGateway(env.DB);
      const tenant = await env.DB.prepare("SELECT 1 FROM tenants WHERE id = ?").bind(event.sessionId).first();
      if (gateway && tenant) await bindQrLine(env.DB, event.sessionId, gateway, phoneNumber);
      return;
    }
    const problem = PROBLEMS[status];
    if (!problem) return;
    await setConnectionProblem(env.DB, event.sessionId, QR_CHANNEL, problem);
    if (status === "logged_out") await sendAlertToOwner(env.DB, event.sessionId, `${problem}.`);
    return;
  }

  if (event.event !== "message.received") return;
  const m = event.data;
  if (!m?.messageId || !m.from) return;
  const claimId = `qr:${event.sessionId}:${m.messageId}`;
  const claimed = await env.DB.prepare("INSERT OR IGNORE INTO webhook_events (id) VALUES (?)").bind(claimId).run();
  if (claimed.meta.changes === 0) return; // duplicado
  try {
    let text = m.text ?? "";
    if (m.media) {
      const resolved = await resolveTenantByRouteKey(env.DB, QR_CHANNEL, event.sessionId);
      if (!resolved) return;
      const kind = m.media.kind === "audio" ? "voice" : "image";
      const bytes = Uint8Array.from(atob(m.media.dataBase64), (c) => c.charCodeAt(0));
      const read = await mediaToText(env, { tenantId: resolved.tenantId, channel: QR_CHANNEL }, kind, async () => ({ data: bytes.buffer, mimeType: m.media!.mimeType }));
      text = [read, text].filter(Boolean).join("\n");
    }
    if (!text) return;
    await handleMessage(env, QR_CHANNEL, {
      routeKey: event.sessionId,
      senderId: m.from,
      altId: m.fromAlt ?? undefined,
      text,
      profileName: m.pushName ?? undefined,
      messageId: m.messageId,
    });
  } catch (err) {
    await env.DB.prepare("DELETE FROM webhook_events WHERE id = ?").bind(claimId).run();
    throw err;
  }
}
