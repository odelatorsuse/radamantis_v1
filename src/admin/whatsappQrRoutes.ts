import { Hono, type MiddlewareHandler } from "hono";
import { ConnectionError } from "../channels/provider";
import { QrGatewayError } from "../channels/whatsappQr";
import { envBlock, gatewayOnline, generateQrGatewayKeys, getQrGateway, QR_WEBHOOK_PATH, readQrSession, startQrSession, stopQrSession } from "../whatsappQr";
import { logAdminAction } from "./repository";

// WhatsApp por QR (prueba, no oficial): llaves del gateway y emparejamiento
// por cliente. Montado dentro de /api/admin, detrás de su autenticación.

interface Env {
  DB: D1Database;
}
type Variables = { role: string; actor: string };

export const whatsappQrAdmin = new Hono<{ Bindings: Env; Variables: Variables }>();

const adminOnly: MiddlewareHandler<{ Bindings: Env; Variables: Variables }> = async (c, next) => {
  if (c.get("role") !== "admin") return c.json({ error: "Esta acción requiere rol admin" }, 403);
  await next();
};

whatsappQrAdmin.onError((err, c) => {
  if (err instanceof QrGatewayError) return c.json({ error: err.message }, err.status === 429 ? 429 : err.status === 409 || err.status === 400 ? (err.status as 400 | 409) : 502);
  if (err instanceof ConnectionError) return c.json({ error: err.message }, 400);
  console.error("WhatsApp por QR:", err);
  return c.json({ error: "Error interno" }, 500);
});

whatsappQrAdmin.get("/whatsapp-qr/gateway", adminOnly, async (c) => {
  const gateway = await getQrGateway(c.env.DB);
  return c.json({
    configured: gateway !== null,
    url: gateway?.url ?? null,
    lastSeenAt: gateway?.lastSeenAt ?? null,
    online: await gatewayOnline(gateway),
    webhookUrl: `${new URL(c.req.url).origin}${QR_WEBHOOK_PATH}`,
  });
});

whatsappQrAdmin.post("/whatsapp-qr/gateway/keys", adminOnly, async (c) => {
  const gateway = await generateQrGatewayKeys(c.env.DB);
  await logAdminAction(c.env.DB, { tenantId: null, actor: c.get("actor"), action: "whatsapp_qr_keys" });
  // Única vez que la llave sale del servidor.
  return c.json({ envBlock: envBlock(gateway, new URL(c.req.url).origin) });
});

whatsappQrAdmin.post("/tenants/:id/whatsapp-qr", adminOnly, async (c) => {
  const tenantId = c.req.param("id");
  const tenant = await c.env.DB.prepare("SELECT 1 FROM tenants WHERE id = ?").bind(tenantId).first();
  if (!tenant) return c.json({ error: "No existe ese cliente" }, 404);
  const state = await startQrSession(c.env.DB, tenantId, new URL(c.req.url).origin);
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "whatsapp_qr_start" });
  return c.json(state);
});

whatsappQrAdmin.get("/tenants/:id/whatsapp-qr", async (c) => {
  const state = await readQrSession(c.env.DB, c.req.param("id"));
  return c.json(state ?? { status: "none", qr: null, qrSvg: null, phoneNumber: null, connected: false });
});

whatsappQrAdmin.delete("/tenants/:id/whatsapp-qr", adminOnly, async (c) => {
  const tenantId = c.req.param("id");
  await stopQrSession(c.env.DB, tenantId);
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "whatsapp_qr_stop" });
  return c.json({ ok: true });
});
