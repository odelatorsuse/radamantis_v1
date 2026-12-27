import { Hono } from "hono";
import { buildGoogleAuthUrl } from "../calendar/oauth";
import { connectWhatsAppSignup, connectWithFields, disconnect, listChannelCards, registerWhatsAppNumber, setConnectionProblem } from "../channels/connections";
import { GRAPH_API_VERSION, GraphError } from "../channels/graph";
import { buildFacebookAuthUrl } from "../channels/metaOauth";
import { ConnectionError } from "../channels/provider";
import { getChannelProvider } from "../channels/registry";
import { createConnectLink } from "../connectLink";
import { getPlatformSettings, whatsappRoute } from "../platformSettings";
import { createOAuthState } from "../session";
import { getChannelExternalId } from "../tenants";

interface Env {
  DB: D1Database;
  GOOGLE_OAUTH_CLIENT_ID: string;
  ADMIN_SESSION_SECRET: string;
  TELEGRAM_WEBHOOK_SECRET: string;
}

// Montado en /api/client/channels, detrás de la sesión del negocio.
export const channelApp = new Hono<{ Bindings: Env; Variables: { tenantId: string } }>();

// Lo que el dueño puede corregir se le dice tal cual; lo inesperado se
// registra y se le contesta algo entendible.
channelApp.onError((err, c) => {
  if (err instanceof ConnectionError || err instanceof GraphError) return c.json({ error: err.message }, 400);
  console.error("Canales:", err);
  return c.json({ error: "No se pudo completar la conexión. Inténtalo de nuevo" }, 502);
});

channelApp.get("/", async (c) => {
  const [channels, platform] = await Promise.all([listChannelCards(c.env.DB, c.get("tenantId")), getPlatformSettings(c.env.DB)]);
  return c.json({
    channels,
    tenantId: c.get("tenantId"),
    whatsappVia: whatsappRoute(platform),
    // Públicos por diseño: el SDK de Meta los usa en el navegador.
    meta: { appId: platform.metaAppId, whatsappConfigId: platform.metaWhatsappConfigId, version: GRAPH_API_VERSION },
  });
});

channelApp.get("/facebook/connect-url", async (c) => {
  const { metaAppId, metaPagesConfigId } = await getPlatformSettings(c.env.DB);
  if (!metaAppId) return c.json({ error: "Falta configurar la App de Meta. Avísale a tu proveedor" }, 400);
  const redirectUri = `${new URL(c.req.url).origin}/oauth/facebook/callback`;
  const state = await createOAuthState(c.env.ADMIN_SESSION_SECRET, c.get("tenantId"));
  return c.json({ url: buildFacebookAuthUrl(metaAppId, redirectUri, state, metaPagesConfigId) });
});

channelApp.get("/google/connect-url", async (c) => {
  if (!c.env.GOOGLE_OAUTH_CLIENT_ID) return c.json({ error: "Falta activar Google Calendar. Avísale a tu proveedor" }, 400);
  const redirectUri = `${new URL(c.req.url).origin}/oauth/google/callback`;
  return c.json({ url: buildGoogleAuthUrl(c.env.GOOGLE_OAUTH_CLIENT_ID, redirectUri, await createOAuthState(c.env.ADMIN_SESSION_SECRET, c.get("tenantId"))) });
});

// Con Kapso, la consola abre la misma página que recibe el cliente por enlace.
channelApp.get("/whatsapp/connect-url", async (c) => c.json({ url: (await createConnectLink(c.env.ADMIN_SESSION_SECRET, c.get("tenantId"), new URL(c.req.url).origin)).url }));

channelApp.post("/whatsapp/signup", async (c) => {
  const body = await c.req.json<{ code?: string; wabaId?: string; phoneNumberId?: string; sharedWithApp?: boolean }>();
  if (!body.code) return c.json({ error: "Meta no devolvió la autorización. Inténtalo de nuevo" }, 400);
  return c.json(
    await connectWhatsAppSignup(
      c.env.DB,
      c.get("tenantId"),
      { code: body.code, wabaId: body.wabaId, phoneNumberId: body.phoneNumberId, sharedWithApp: body.sharedWithApp === true },
      new URL(c.req.url).origin,
    ),
  );
});

channelApp.post("/whatsapp/register", async (c) => {
  const { pin } = await c.req.json<{ pin?: string }>();
  return c.json(await registerWhatsAppNumber(c.env.DB, c.get("tenantId"), String(pin ?? "").trim()));
});

channelApp.post("/:channel", async (c) => {
  const { fields } = await c.req.json<{ fields?: Record<string, unknown> }>();
  const clean = Object.fromEntries(Object.entries(fields ?? {}).map(([k, v]) => [k, String(v ?? "").slice(0, 2000)]));
  return c.json(await connectWithFields(c.env.DB, c.get("tenantId"), c.req.param("channel"), clean, new URL(c.req.url).origin, c.env.TELEGRAM_WEBHOOK_SECRET), 201);
});

channelApp.post("/:channel/check", async (c) => {
  const tenantId = c.get("tenantId");
  const provider = getChannelProvider(c.req.param("channel"));
  const externalId = provider && (await getChannelExternalId(c.env.DB, tenantId, provider.channel));
  if (!provider || !externalId) return c.json({ error: "Ese canal no está conectado" }, 404);
  if (!provider.checkStatus) return c.json({ ok: true, details: [] });
  try {
    const status = await provider.checkStatus(externalId);
    await setConnectionProblem(c.env.DB, tenantId, provider.channel, status.problem ?? null);
    return c.json(status);
  } catch (err) {
    if (!(err instanceof GraphError)) throw err;
    await setConnectionProblem(c.env.DB, tenantId, provider.channel, err.message);
    return c.json({ ok: false, details: [], problem: err.message });
  }
});

channelApp.delete("/:channel", async (c) => {
  return (await disconnect(c.env.DB, c.get("tenantId"), c.req.param("channel"))) ? c.json({ ok: true }) : c.json({ error: "Ese canal no está conectado" }, 404);
});
