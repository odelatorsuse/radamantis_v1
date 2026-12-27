import { Hono } from "hono";
import qrcode from "qrcode-generator";
import { connectWhatsAppSignup, finishKapsoConnection, startKapsoConnection } from "./channels/connections";
import { GRAPH_API_VERSION, GraphError } from "./channels/graph";
import { ConnectionError } from "./channels/provider";
import { getPlatformSettings, whatsappRoute } from "./platformSettings";
import { createSignedToken, verifySignedToken } from "./session";
import { getTenantSettings } from "./tenants";

// Enlace que el operador le manda al dueño del negocio para que conecte su
// WhatsApp sin cuenta ni contraseña. El token solo sirve para eso y va en el
// fragmento de la URL (#), que el navegador nunca manda al servidor.

// 30 días: quien viene de WhatsApp normal debe usar la app Business una semana antes.
const LINK_TTL_MS = 30 * 24 * 60 * 60_000;
const linkSecret = (secret: string) => `${secret}:connect-link`;

export interface ConnectLink {
  url: string;
  expiresAt: string;
  qrSvg: string;
}

export async function createConnectLink(secret: string, tenantId: string, origin: string): Promise<ConnectLink> {
  const exp = Date.now() + LINK_TTL_MS;
  const url = `${origin}/conectar/#${await createSignedToken(linkSecret(secret), { tenantId, exp })}`;
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  return { url, expiresAt: new Date(exp).toISOString(), qrSvg: qr.createSvgTag({ scalable: true, margin: 4 }) };
}

async function readLink(secret: string, header: string | undefined): Promise<{ tenantId: string; exp: number } | null> {
  if (!header?.startsWith("Bearer ")) return null;
  try {
    return await verifySignedToken<{ tenantId: string; exp: number }>(linkSecret(secret), header.slice(7));
  } catch {
    return null; // base64 inválido
  }
}

interface Env {
  DB: D1Database;
  ADMIN_SESSION_SECRET: string;
}

const connection = (db: D1Database, tenantId: string) =>
  db.prepare("SELECT label, last_error FROM channel_bindings WHERE tenant_id = ? AND channel = 'whatsapp'").bind(tenantId).first<{ label: string | null; last_error: string | null }>();

// Montado en /api/conectar.
export const connectApp = new Hono<{ Bindings: Env; Variables: { tenantId: string; tenantName: string; expiresAt: string } }>();

connectApp.onError((err, c) => {
  if (err instanceof ConnectionError || err instanceof GraphError) return c.json({ error: err.message }, 400);
  console.error("Enlace de conexión:", err);
  return c.json({ error: "No se pudo completar la conexión. Inténtalo de nuevo" }, 502);
});

connectApp.use("*", async (c, next) => {
  const link = await readLink(c.env.ADMIN_SESSION_SECRET, c.req.header("Authorization"));
  const tenant = link && (await c.env.DB.prepare("SELECT name FROM tenants WHERE id = ?").bind(link.tenantId).first<{ name: string }>());
  if (!link || !tenant) return c.json({ error: "Este enlace ya venció. Pide uno nuevo a quien te lo mandó" }, 401);
  c.set("tenantId", link.tenantId);
  c.set("expiresAt", new Date(link.exp).toISOString());
  c.set("tenantName", tenant.name);
  await next();
});

connectApp.get("/", async (c) => {
  const tenantId = c.get("tenantId");
  const [platform, settings, current] = await Promise.all([getPlatformSettings(c.env.DB), getTenantSettings(c.env.DB, tenantId), connection(c.env.DB, tenantId)]);
  return c.json({
    name: settings.brandName ?? c.get("tenantName"),
    expiresAt: c.get("expiresAt"),
    connected: current !== null,
    label: current?.label ?? null,
    problem: current?.last_error ?? null,
    available: whatsappRoute(platform) !== null,
    via: whatsappRoute(platform),
    // Públicos por diseño: el SDK de Meta los usa en el navegador.
    meta: { appId: platform.metaAppId, whatsappConfigId: platform.metaWhatsappConfigId, version: GRAPH_API_VERSION },
  });
});

// Un enlace reenviado no debe poder cambiar un número que ya funciona.
connectApp.on("POST", ["/whatsapp", "/kapso", "/kapso/finish"], async (c, next) => {
  const current = await connection(c.env.DB, c.get("tenantId"));
  if (current && !current.last_error) return c.json({ error: "Este negocio ya tiene su WhatsApp conectado" }, 409);
  await next();
});

connectApp.post("/kapso", async (c) =>
  c.json({ url: await startKapsoConnection(c.env.DB, { id: c.get("tenantId"), name: c.get("tenantName") }, `${new URL(c.req.url).origin}/conectar/`) }),
);

connectApp.post("/kapso/finish", async (c) => c.json((await finishKapsoConnection(c.env.DB, c.get("tenantId"), new URL(c.req.url).origin)) ?? { pending: true }));

connectApp.post("/whatsapp", async (c) => {
  const tenantId = c.get("tenantId");
  const body = await c.req.json<{ code?: string; wabaId?: string; phoneNumberId?: string; sharedWithApp?: boolean }>();
  if (!body.code) return c.json({ error: "Meta no devolvió la autorización. Inténtalo de nuevo" }, 400);
  return c.json(
    await connectWhatsAppSignup(
      c.env.DB,
      tenantId,
      { code: body.code, wabaId: body.wabaId, phoneNumberId: body.phoneNumberId, sharedWithApp: body.sharedWithApp === true },
      new URL(c.req.url).origin,
    ),
  );
});
