import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { adminApp } from "../src/admin/routes";
import { listChannelCards } from "../src/channels/connections";
import { getChannelProvider } from "../src/channels/registry";
import { buildQrExternalId, parseQrExternalId } from "../src/channels/whatsappQr";
import { isWindowOpen } from "../src/crm/outbound";
import { generateQrGatewayKeys, getQrGateway, handleQrWebhook, setQrGatewayUrl, verifyQrSignature } from "../src/whatsappQr";
import { createRealD1, seedTenant } from "./realD1";

let db: D1Database;
let dispose: () => Promise<void>;
let n = 0;
let tenant: string;
let calls: { url: string; method: string; body: any }[];
let gatewayReply: (url: string, method: string) => Response;

beforeAll(async () => {
  ({ db, dispose } = await createRealD1());
}, 60_000);
afterAll(() => dispose());
beforeEach(async () => {
  tenant = `qr${++n}`;
  await seedTenant(db, tenant, "veterinaria", "Vet QR");
  calls = [];
  gatewayReply = () => Response.json({ ok: true, providerMessageId: "WA1" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
      return gatewayReply(url, method);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const env = () => ({ DB: db, ADMIN_SESSION_SECRET: "s", ADMIN_API_KEY: "llave" }) as any;
const admin = (path: string, method = "GET") => adminApp.request(`https://app.mx${path}`, { method, headers: { Authorization: "Bearer llave" } }, env());

async function hmac(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
  return [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("WhatsApp por QR (prueba)", () => {
  it("genera llaves una vez y da el bloque .env; el gateway avisa su dirección", async () => {
    const res = await admin("/whatsapp-qr/gateway/keys", "POST");
    const { envBlock } = (await res.json()) as { envBlock: string };
    expect(envBlock).toMatch(/^API_KEY=[0-9a-f]{64}\nWEBHOOK_SECRET=[0-9a-f]{64}\nWORKER_URL=https:\/\/app\.mx$/);
    await setQrGatewayUrl(db, "https://abc.trycloudflare.com");
    gatewayReply = (url) => (url.endsWith("/health") ? Response.json({ ok: true }) : Response.json({}));
    const status = (await (await admin("/whatsapp-qr/gateway")).json()) as any;
    expect(status).toMatchObject({ configured: true, url: "https://abc.trycloudflare.com", online: true, webhookUrl: "https://app.mx/webhook/whatsapp-qr" });
  });

  it("verifica la firma, y rechaza firmas viejas o ajenas", async () => {
    const body = '{"event":"gateway.online"}';
    const now = 1_800_000_000;
    const good = `t=${now},v1=${await hmac("secreto", `${now}.${body}`)}`;
    expect(await verifyQrSignature("secreto", body, good, now)).toBe(true);
    expect(await verifyQrSignature("otro", body, good, now)).toBe(false);
    expect(await verifyQrSignature("secreto", body + " ", good, now)).toBe(false);
    expect(await verifyQrSignature("secreto", body, good, now + 600)).toBe(false);
    expect(await verifyQrSignature("secreto", body, undefined, now)).toBe(false);
  });

  it("empareja desde /admin: pide la sesión al gateway, muestra el QR y guarda la línea al conectar", async () => {
    await generateQrGatewayKeys(db);
    await setQrGatewayUrl(db, "https://gw.example.com");
    const gw = (await getQrGateway(db))!;

    gatewayReply = () => Response.json({ status: "qr", qr: "2@abcdef", phoneNumber: null });
    const started = (await (await admin(`/tenants/${tenant}/whatsapp-qr`, "POST")).json()) as any;
    expect(started).toMatchObject({ status: "qr", connected: false, qrSvg: expect.stringMatching(/^<svg/) });
    expect(calls[0]).toMatchObject({
      url: "https://gw.example.com/sessions",
      method: "POST",
      body: { sessionId: tenant, webhookUrl: "https://app.mx/webhook/whatsapp-qr", webhookSecret: gw.webhookSecret },
    });

    gatewayReply = () => Response.json({ status: "connected", qr: null, phoneNumber: "5215511112222" });
    const read = (await (await admin(`/tenants/${tenant}/whatsapp-qr`)).json()) as any;
    expect(read).toMatchObject({ status: "connected", connected: true, qrSvg: null });
    const row = await db.prepare("SELECT external_id, route_key, label FROM channel_bindings WHERE tenant_id = ? AND channel = 'whatsapp_qr'").bind(tenant).first<any>();
    expect(row).toEqual({ external_id: buildQrExternalId({ sessionId: tenant, url: "https://gw.example.com", apiKey: gw.apiKey }), route_key: tenant, label: "+5215511112222" });

    // Si el túnel cambia de dirección, las líneas se actualizan solas.
    await handleQrWebhook(env(), { event: "gateway.online", sessionId: "", data: { url: "https://nuevo.trycloudflare.com" } });
    const moved = await db.prepare("SELECT external_id FROM channel_bindings WHERE tenant_id = ? AND channel = 'whatsapp_qr'").bind(tenant).first<{ external_id: string }>();
    expect(parseQrExternalId(moved!.external_id)).toEqual({ sessionId: tenant, url: "https://nuevo.trycloudflare.com", apiKey: gw.apiKey });

    // La consola del cliente solo la muestra ya conectada, y sin botón de conectar.
    const card = (await listChannelCards(db, tenant)).find((c) => c.channel === "whatsapp_qr");
    expect(card).toMatchObject({ connected: true, available: false, kind: "qr" });
  });

  it("la consola no ofrece el QR a quien no lo tiene conectado", async () => {
    expect((await listChannelCards(db, tenant)).some((c) => c.channel === "whatsapp_qr")).toBe(false);
  });

  it("sin sesión del panel no se puede emparejar", async () => {
    expect((await adminApp.request(`/tenants/${tenant}/whatsapp-qr`, { method: "POST" }, env())).status).toBe(401);
  });

  it("un mensaje recibido llega al asistente, la respuesta sale por el gateway y un duplicado se ignora", async () => {
    await generateQrGatewayKeys(db);
    await setQrGatewayUrl(db, "https://gw.example.com");
    await handleQrWebhook(env(), { event: "connection.status", sessionId: tenant, data: { status: "connected", phoneNumber: "5215511112222" } });
    const agentCalls: any[] = [];
    const stub = { fetch: async (_u: string, init: RequestInit) => (agentCalls.push(JSON.parse(String(init.body))), Response.json({ replyText: "¡Hola! ¿En qué te ayudo?" })) };
    const e = { DB: db, OPENAI_API_KEY: "k", AGENT: { idFromName: (s: string) => s, get: () => stub } } as any;
    const event = {
      event: "message.received" as const,
      sessionId: tenant,
      data: { messageId: "M1", from: "5215599998888", fromAlt: "123@lid", pushName: "Ana", text: "hola" },
    };
    await handleQrWebhook(e, event);
    await handleQrWebhook(e, event);
    expect(agentCalls).toHaveLength(1);
    expect(agentCalls[0]).toMatchObject({ tenantId: tenant, channel: "whatsapp_qr", userText: "hola", profileName: "Ana" });
    const sends = calls.filter((c) => c.url.endsWith("/messages"));
    expect(sends).toHaveLength(1);
    expect(sends[0]).toMatchObject({ url: `https://gw.example.com/sessions/${tenant}/messages`, body: { to: agentCalls[0].chatId, text: "¡Hola! ¿En qué te ayudo?" } });
  });

  it("si cierran la sesión en el teléfono, la línea queda con problema", async () => {
    await generateQrGatewayKeys(db);
    await setQrGatewayUrl(db, "https://gw.example.com");
    await handleQrWebhook(env(), { event: "connection.status", sessionId: tenant, data: { status: "connected", phoneNumber: "1" } });
    await handleQrWebhook(env(), { event: "connection.status", sessionId: tenant, data: { status: "logged_out", phoneNumber: "1" } });
    const row = await db.prepare("SELECT last_error FROM channel_bindings WHERE tenant_id = ? AND channel = 'whatsapp_qr'").bind(tenant).first<{ last_error: string }>();
    expect(row?.last_error).toMatch(/volver a escanear/);
    // Al reconectar se limpia.
    await handleQrWebhook(env(), { event: "connection.status", sessionId: tenant, data: { status: "connected", phoneNumber: "1" } });
    expect((await db.prepare("SELECT last_error FROM channel_bindings WHERE tenant_id = ? AND channel = 'whatsapp_qr'").bind(tenant).first<any>())?.last_error).toBeNull();
  });

  it("desconectar desde /admin borra la línea y la sesión del gateway", async () => {
    await generateQrGatewayKeys(db);
    await setQrGatewayUrl(db, "https://gw.example.com");
    await handleQrWebhook(env(), { event: "connection.status", sessionId: tenant, data: { status: "connected", phoneNumber: "1" } });
    expect((await admin(`/tenants/${tenant}/whatsapp-qr`, "DELETE")).status).toBe(200);
    expect(calls.at(-1)).toMatchObject({ url: `https://gw.example.com/sessions/${tenant}`, method: "DELETE" });
    expect(await db.prepare("SELECT 1 FROM channel_bindings WHERE tenant_id = ? AND channel = 'whatsapp_qr'").bind(tenant).first()).toBeNull();
  });

  it("tiene las reglas de la API oficial: sin plantillas, nunca escribe en frío", () => {
    const provider = getChannelProvider("whatsapp_qr")!;
    expect(provider.sendTemplate).toBeUndefined();
    expect(provider.policy).toEqual({ windowHours: 24, marketingOptIn: true });
    const contact = { channel: "whatsapp_qr", lastInboundAt: null } as any;
    expect(isWindowOpen(contact)).toBe(false);
  });

  it("el gateway apagado da un error claro", async () => {
    await generateQrGatewayKeys(db);
    await setQrGatewayUrl(db, "https://gw.example.com");
    gatewayReply = () => {
      throw new TypeError("fetch failed");
    };
    const res = await admin(`/tenants/${tenant}/whatsapp-qr`, "POST");
    expect(res.status).toBe(502);
    expect(((await res.json()) as any).error).toMatch(/encendida/);
  });
});
