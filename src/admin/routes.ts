import { Hono, type MiddlewareHandler } from "hono";
import type { AdminRole } from "./session";
import { createOAuthState } from "../session";
import { verifyAdminSessionToken } from "./session";
import { buildGoogleLoginUrl, createLoginState } from "./googleLogin";
import { createAdminUser, deleteAdminUser, listAdminUsers } from "./team";
import { DEFAULT_BUSINESS_HOURS, type WeeklyBusinessHours } from "../calendar/businessHours";
import { buildGoogleAuthUrl } from "../calendar/oauth";
import { deleteCalendarConnection, getCalendarConnection } from "../calendar/repository";
import { disconnect } from "../channels/connections";
import { checkKapsoKey, usesKapso } from "../channels/kapso";
import { getChannelProvider, listSupportedChannels } from "../channels/registry";
import { buildFacebookAuthUrl } from "../channels/metaOauth";
import { buildWhatsAppExternalId } from "../channels/whatsapp";
import { getPlatformSettings, upsertPlatformSettings, whatsappRoute } from "../platformSettings";
import { fetchCloudflareUsageThisMonth } from "../cloudflareAnalytics";
import { estimateCloudflareCostUsd } from "../cloudflareCosts";
import { createTenantUser, deleteTenantUser, getTenantUserByEmail, listTenantUsers, setStaffMembers } from "../client/repository";
import { createImpersonationToken } from "../client/session";
import { createConnectLink } from "../connectLink";
import { whatsappQrAdmin } from "./whatsappQrRoutes";
import { runColdLeadSweep } from "../coldLeads";
import { runAutoResumeSweep } from "../handoffAutoResume";
import { runDailyReportSweep } from "../dailyReport";
import { hasRecentActivity } from "../messages";
import { runNoShowSweep } from "../noShowSweep";
import { runTournamentDeadlineSweep } from "../padelDeadlineSweep";
import { runPaymentReminderSweep } from "../padelPaymentReminderSweep";
import { upsertPadelSettings } from "../padelCategories";
import { createBacklogItem, deleteBacklogItem, listBacklogItems, updateBacklogItem, type BacklogStatus } from "../backlog";
import { MIN_RELEVANCE_SCORE } from "../prompts";
import { ingestKbDocs, listKbDocuments, type KbDocInput } from "../rag/kb";
import { getChannelExternalId, getTenantSettings, upsertTenantSettings } from "../tenants";
import { getToolCallCounts30d } from "../toolCalls";
import { FOCUS_VERTICALS, getVerticalTemplate, listVerticalTemplates } from "../verticals/registry";
import {
  addChannelBinding,
  createTenant,
  deleteTenant,
  getTenantDetail,
  getUsageSummary,
  getUsageSummaryThisMonth,
  listHandoffs,
  listTenants,
  logAdminAction,
  resolveHandoff,
  updateChannelBinding,
} from "./repository";

interface Env {
  DB: D1Database;
  VECTORIZE: VectorizeIndex;
  AGENT: DurableObjectNamespace;
  ADMIN_API_KEY: string;
  ADMIN_SESSION_SECRET: string;
  ADMIN_OWNER_EMAIL?: string;
  CLIENT_SESSION_SECRET: string;
  OPENAI_API_KEY: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  GOOGLE_OAUTH_CLIENT_ID: string;
  CLOUDFLARE_API_TOKEN: string;
  CLOUDFLARE_ACCOUNT_ID: string;
}

// Agencia (widgets de costo, parte Cloudflare): deben coincidir con
// database_id/index_name en wrangler.toml — no hay forma de leerlos desde
// los bindings de Worker en tiempo de ejecución, así que quedan fijos
// aquí, igual que otras constantes de infraestructura del proyecto (ej.
// TELEGRAM_BUFFER_SECONDS en index.ts).
const RADAMANTIS_SCRIPT_NAME = "radamantis";
const RADAMANTIS_D1_DATABASE_ID = "37fd29a1-ddc2-4aa4-ab16-4d44648d0abb";
const RADAMANTIS_VECTORIZE_INDEX_NAME = "radamantis-kb";

type Variables = { role: AdminRole; actor: string };

export const adminApp = new Hono<{ Bindings: Env; Variables: Variables }>();

// Las personas entran con Google (ver ./googleLogin.ts): este inicio es
// público, antes del middleware de auth de abajo. Google regresa a
// /oauth/google/callback (src/index.ts), que entrega la sesión al panel.
adminApp.get("/google/start", async (c) => {
  const redirectUri = `${new URL(c.req.url).origin}/oauth/google/callback`;
  return c.redirect(buildGoogleLoginUrl(c.env.GOOGLE_OAUTH_CLIENT_ID, redirectUri, await createLoginState(c.env.ADMIN_SESSION_SECRET, "admin")));
});

// D10: dos formas válidas de entrar — la llave maestra compartida
// (ADMIN_API_KEY, para automatización/el Skill de Claude, acceso total
// siempre) o una sesión de persona con rol (admin/operador), abierta con Google.
// Nunca Basic Auth.
adminApp.use("*", async (c, next) => {
  const auth = c.req.header("Authorization");
  const token = auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : null;
  if (!token) return c.json({ error: "Unauthorized" }, 401);

  if (c.env.ADMIN_API_KEY && token === c.env.ADMIN_API_KEY) {
    c.set("role", "admin");
    c.set("actor", "api-key");
    return next();
  }

  const session = await verifyAdminSessionToken(c.env.ADMIN_SESSION_SECRET, token);
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  c.set("role", session.role);
  c.set("actor", session.email);
  await next();
});

// Acciones sensibles (crear tenants, rotar tokens de canal, ver costos de
// uso, gestionar el equipo) — solo rol admin, nunca operador.
const requireAdmin: MiddlewareHandler<{ Bindings: Env; Variables: Variables }> = async (c, next) => {
  if (c.get("role") !== "admin") return c.json({ error: "Esta acción requiere rol admin" }, 403);
  await next();
};

// WhatsApp por QR (prueba, no oficial): ver ./whatsappQrRoutes.ts.
adminApp.route("/", whatsappQrAdmin);

adminApp.get("/tenants", async (c) => {
  const tenants = await listTenants(c.env.DB);
  return c.json({ tenants });
});

adminApp.post("/tenants", requireAdmin, async (c) => {
  const body = await c.req.json<{ id?: string; name?: string; verticalId?: string }>();
  if (!body.id || !body.name || !body.verticalId) {
    return c.json({ error: "id, name y verticalId son requeridos" }, 400);
  }
  await createTenant(c.env.DB, body.id, body.name, body.verticalId);
  await logAdminAction(c.env.DB, { tenantId: body.id, actor: c.get("actor"), action: "create_tenant", details: body });
  return c.json({ ok: true }, 201);
});

// Agencia ("Borrar cliente"): irreversible — borra TODO lo del tenant en
// D1/Vectorize (ver deleteTenant). Requiere confirmar el id EXACTO en el
// body, no solo el de la URL, para que un doble-click accidental en el
// botón nunca alcance a borrar algo sin que el operador haya tecleado el
// id a propósito. El registro de auditoría se guarda con tenantId NULL
// (details lleva el id borrado) para sobrevivir al borrado de admin_actions
// de ese mismo tenant que ocurre un instante antes.
adminApp.delete("/tenants/:id", requireAdmin, async (c) => {
  const tenantId = c.req.param("id");
  const body = await c.req.json<{ confirmId?: string }>().catch(() => ({}) as { confirmId?: string });
  if (body.confirmId !== tenantId) {
    return c.json({ error: "confirmId debe coincidir exactamente con el id del tenant" }, 400);
  }
  const tenant = await getTenantDetail(c.env.DB, tenantId);
  if (!tenant) return c.json({ error: "Tenant no encontrado" }, 404);

  // Un número que se queda en Kapso se sigue cobrando.
  if (tenant.channels.some((ch) => ch.channel === "whatsapp" && usesKapso(ch.external_id))) await disconnect(c.env.DB, tenantId, "whatsapp");
  await deleteTenant(c.env.DB, c.env.VECTORIZE, tenantId);
  await logAdminAction(c.env.DB, { tenantId: null, actor: c.get("actor"), action: "delete_tenant", details: { id: tenantId, name: tenant.name } });
  return c.json({ ok: true });
});

// Etapa 9 (D8): alta/edición de canal = INSERT + registrar el webhook en el
// mismo paso, sin curl manual. Etapa 10: pasa por ChannelProvider en vez de
// comparar channel === "telegram" — un canal sin adaptador (o cuyo
// adaptador no registra webhook) simplemente no intenta nada, no es un error.
async function registerChannelWebhook(origin: string, channel: string, externalId: string, telegramWebhookSecret: string) {
  const provider = getChannelProvider(channel);
  if (!provider?.registerWebhook) return { webhookRegistered: false, webhookError: undefined as string | undefined };
  const result = await provider.registerWebhook(origin, externalId, telegramWebhookSecret);
  return { webhookRegistered: result.ok, webhookError: result.error };
}

// Backlog de Agencia (WhatsApp): a diferencia de los demás canales
// (externalId es un solo valor pegado a mano), WhatsApp necesita 3 datos
// reales de Meta (phone_number_id, el System User token de Oscar, y el WABA
// ID) — el dashboard los pide como 3 campos separados (mismo criterio de
// claridad que Telegram pidiendo "bot token" en vez de un id genérico), y
// aquí se combinan en el externalId compuesto que espera
// whatsappChannelProvider (ver src/channels/whatsapp.ts) — el formato
// compuesto queda encapsulado en el backend, nunca expuesto en el dashboard.
function buildWhatsAppBindingFields(body: { phoneNumberId?: string; accessToken?: string; wabaId?: string }): { externalId: string; routeKey: string } | { error: string } {
  if (!body.phoneNumberId?.trim() || !body.accessToken?.trim() || !body.wabaId?.trim()) {
    return { error: "phoneNumberId, accessToken y wabaId son requeridos para WhatsApp" };
  }
  return {
    externalId: buildWhatsAppExternalId({ phoneNumberId: body.phoneNumberId.trim(), accessToken: body.accessToken.trim(), wabaId: body.wabaId.trim() }),
    routeKey: body.phoneNumberId.trim(),
  };
}

adminApp.post("/tenants/:id/channels", async (c) => {
  const tenantId = c.req.param("id");
  const body = await c.req.json<{ channel?: string; externalId?: string; routeKey?: string; phoneNumberId?: string; accessToken?: string; wabaId?: string }>();
  if (!body.channel) {
    return c.json({ error: "channel es requerido" }, 400);
  }
  if (body.channel === "whatsapp") {
    const built = buildWhatsAppBindingFields(body);
    if ("error" in built) return c.json({ error: built.error }, 400);
    body.externalId = built.externalId;
    body.routeKey = built.routeKey;
  }
  if (!body.externalId) {
    return c.json({ error: "channel y externalId son requeridos" }, 400);
  }
  await addChannelBinding(c.env.DB, tenantId, body.channel, body.externalId, body.routeKey);
  await logAdminAction(c.env.DB, {
    tenantId,
    actor: c.get("actor"),
    action: "add_channel_binding",
    details: { channel: body.channel },
  });

  const origin = new URL(c.req.url).origin;
  const { webhookRegistered, webhookError } = await registerChannelWebhook(origin, body.channel, body.externalId, c.env.TELEGRAM_WEBHOOK_SECRET);
  return c.json({ ok: true, webhookRegistered, ...(webhookError ? { webhookError } : {}) }, 201);
});

// Etapa 9: rotar el token de un canal ya vinculado (ej. un token revocado
// por accidente en BotFather) sin borrar y recrear el tenant.
adminApp.put("/tenants/:id/channels/:channel", requireAdmin, async (c) => {
  const tenantId = c.req.param("id");
  const channel = c.req.param("channel");
  const body = await c.req.json<{ externalId?: string; routeKey?: string; phoneNumberId?: string; accessToken?: string; wabaId?: string }>();
  if (channel === "whatsapp") {
    const built = buildWhatsAppBindingFields(body);
    if ("error" in built) return c.json({ error: built.error }, 400);
    body.externalId = built.externalId;
    body.routeKey = built.routeKey;
  }
  if (!body.externalId) {
    return c.json({ error: "externalId es requerido" }, 400);
  }
  await updateChannelBinding(c.env.DB, tenantId, channel, body.externalId, body.routeKey);
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "update_channel_binding", details: { channel } });

  const origin = new URL(c.req.url).origin;
  const { webhookRegistered, webhookError } = await registerChannelWebhook(origin, channel, body.externalId, c.env.TELEGRAM_WEBHOOK_SECRET);
  return c.json({ ok: true, webhookRegistered, ...(webhookError ? { webhookError } : {}) });
});

// «Mostrar» en el panel: solo admin y queda registrado quién lo vio.
adminApp.get("/tenants/:id/channels/:channel/secret", requireAdmin, async (c) => {
  const tenantId = c.req.param("id");
  const channel = c.req.param("channel");
  if (channel === "whatsapp_qr") return c.json({ error: "Esta línea no tiene token que mostrar" }, 400);
  const externalId = await getChannelExternalId(c.env.DB, tenantId, channel);
  if (!externalId) return c.json({ error: "Canal no encontrado" }, 404);
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "reveal_channel_token", details: { channel } });
  return c.json({ externalId });
});

adminApp.post("/tenants/:id/kb", async (c) => {
  const tenantId = c.req.param("id");
  const body = await c.req.json<{ docs?: KbDocInput[] }>();
  if (!body.docs || !Array.isArray(body.docs) || body.docs.length === 0) {
    return c.json({ error: "docs (array de {id, content}) es requerido" }, 400);
  }
  const count = await ingestKbDocs(c.env.DB, c.env.VECTORIZE, c.env.OPENAI_API_KEY, tenantId, body.docs);
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "ingest_kb", details: { count } });
  return c.json({ ok: true, count });
});

adminApp.get("/tenants/:id", async (c) => {
  const detail = await getTenantDetail(c.env.DB, c.req.param("id"));
  if (!detail) return c.json({ error: "Tenant no encontrado" }, 404);
  return c.json({ tenant: { ...detail, channels: detail.channels.map(maskChannelBinding) } });
});

// El token de un canal es secreto: el panel solo recibe el final para
// reconocerlo. El sitio web guarda un dominio, que sí se muestra.
export function maskChannelBinding<T extends { channel: string; external_id: string }>(ch: T): T & { external_id_masked: boolean } {
  if (ch.channel === "web") return { ...ch, external_id_masked: false };
  const tail = ch.external_id.length > 12 ? ch.external_id.slice(-4) : "";
  return { ...ch, external_id: tail ? `…${tail}` : "", external_id_masked: true };
}

// Agencia ("Flujo"): radiografía real del pipeline de ESTE tenant —
// nunca datos inventados. Cada campo sale de una fuente real: el
// Vertical Template (D6), la conexión de calendario real, el conteo real
// de documentos de KB, y los conteos reales de tool_calls de los últimos
// 30 días (0 significa "no se ha usado", no "no existe").
adminApp.get("/tenants/:id/flow", async (c) => {
  const tenantId = c.req.param("id");
  const detail = await getTenantDetail(c.env.DB, tenantId);
  if (!detail) return c.json({ error: "Tenant no encontrado" }, 404);

  const template = getVerticalTemplate(detail.vertical_id);
  const [calendarConnection, kbDocs, toolCallCounts30d, recentActivity] = await Promise.all([
    getCalendarConnection(c.env.DB, tenantId),
    template.toolsEnabled.includes("searchKb") ? listKbDocuments(c.env.DB, tenantId) : Promise.resolve([]),
    getToolCallCounts30d(c.env.DB, tenantId),
    hasRecentActivity(c.env.DB, tenantId),
  ]);

  return c.json({
    channels: detail.channels.map((ch) => ({ channel: ch.channel })),
    conversationCount: detail.metrics.conversations,
    recentActivity,
    agentStatus: detail.metrics.status,
    memory: { store: "D1", windowMessages: 20 },
    model: { provider: "OpenAI", name: "gpt-4o-mini" },
    rag: template.toolsEnabled.includes("searchKb")
      ? { enabled: true, minRelevanceScore: MIN_RELEVANCE_SCORE, documentCount: kbDocs.length }
      : { enabled: false, minRelevanceScore: null, documentCount: 0 },
    calendarConnected: calendarConnection !== null,
    toolsEnabled: template.toolsEnabled,
    toolCallCounts30d,
  });
});

adminApp.put("/tenants/:id/settings", async (c) => {
  const tenantId = c.req.param("id");
  const body = await c.req.json<{
    tone?: string;
    language?: string;
    currency?: string;
    promptOverride?: string | null;
    timezone?: string;
    businessHours?: WeeklyBusinessHours;
  }>();
  // alertChatId/alertActivationCode se preservan tal cual — se manejan
  // exclusivamente desde /console (Etapa 10, superpower "Vigilante"), nunca
  // desde este formulario, para que guardar tono/idioma/etc. no los borre.
  const current = await getTenantSettings(c.env.DB, tenantId);
  const settings = {
    tone: body.tone || "calido",
    language: body.language || "es",
    currency: body.currency || "MXN",
    promptOverride: body.promptOverride?.trim() ? body.promptOverride : null,
    timezone: body.timezone || "America/Mexico_City",
    businessHours: body.businessHours || DEFAULT_BUSINESS_HOURS,
    alertChatId: current.alertChatId,
    alertActivationCode: current.alertActivationCode,
    reviewLink: current.reviewLink,
    leadReengagementEnabled: current.leadReengagementEnabled,
    autoResumeHandoffEnabled: current.autoResumeHandoffEnabled,
    customHandoffKeywords: current.customHandoffKeywords,
    brandName: current.brandName,
    brandLogoUrl: current.brandLogoUrl,
    brandColor: current.brandColor,
    staffMembers: current.staffMembers,
  };
  await upsertTenantSettings(c.env.DB, tenantId, settings);
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "update_tenant_settings", details: settings });
  return c.json({ ok: true });
});

// Etapa 10 (Fase A, booking real): estado/conexión/desconexión del
// calendario de un tenant. El intercambio código→tokens vive en la ruta
// pública /oauth/google/callback (index.ts) — Google redirige el navegador
// ahí directo, sin nuestro Bearer token.
adminApp.get("/tenants/:id/calendar", async (c) => {
  const connection = await getCalendarConnection(c.env.DB, c.req.param("id"));
  if (!connection) return c.json({ connected: false });
  return c.json({
    connected: true,
    provider: connection.provider,
    calendarId: connection.calendarId,
    connectedAt: connection.connectedAt,
  });
});

adminApp.get("/tenants/:id/calendar/connect-url", async (c) => {
  const origin = new URL(c.req.url).origin;
  const redirectUri = `${origin}/oauth/google/callback`;
  const url = buildGoogleAuthUrl(c.env.GOOGLE_OAUTH_CLIENT_ID, redirectUri, await createOAuthState(c.env.ADMIN_SESSION_SECRET, c.req.param("id")));
  return c.json({ url });
});

adminApp.delete("/tenants/:id/calendar", async (c) => {
  const tenantId = c.req.param("id");
  await deleteCalendarConnection(c.env.DB, tenantId);
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "disconnect_calendar" });
  return c.json({ ok: true });
});

// Agencia (conectores Facebook/Instagram, autoservicio): mismo patrón que
// /calendar/connect-url — arma la URL de autorización de Meta, el dashboard
// la abre en una pestaña nueva. El callback público vive en index.ts
// (/oauth/facebook/callback), Meta redirige el navegador ahí directo.
// El App ID sale de platform_settings (D1), no de un secret de Worker —
// Oscar lo guarda desde la pestaña "Plataforma" del panel.
adminApp.get("/tenants/:id/channels/meta/connect-url", async (c) => {
  const settings = await getPlatformSettings(c.env.DB);
  if (!settings.metaAppId) {
    return c.json({ error: "Falta configurar el App ID de Meta — ve a la pestaña Plataforma" }, 400);
  }
  const origin = new URL(c.req.url).origin;
  const redirectUri = `${origin}/oauth/facebook/callback`;
  const url = buildFacebookAuthUrl(settings.metaAppId, redirectUri, await createOAuthState(c.env.ADMIN_SESSION_SECRET, c.req.param("id")), settings.metaPagesConfigId);
  return c.json({ url });
});

// Agencia (conectores, autoservicio real): App ID/Secret/Verify Token de
// Meta editables desde el panel — Oscar pidió explícitamente no depender
// de que Claude los configure vía wrangler cada vez. metaAppSecret se
// devuelve tal cual (mismo nivel de "sandbox" ya aceptado para bot
// tokens/Page Access Tokens en este proyecto — ver nota de seguridad en
// CLAUDE.md), consistente con que el resto del panel ya muestra tokens
// en texto plano.
adminApp.get("/platform-settings", requireAdmin, async (c) => {
  // La llave de Kapso da acceso a los WhatsApp de todos: se guarda, no se muestra.
  const { kapsoApiKey, kapsoWebhookSecret: _secret, ...settings } = await getPlatformSettings(c.env.DB);
  return c.json({ ...settings, kapsoReady: kapsoApiKey !== null });
});

adminApp.put("/platform-settings", requireAdmin, async (c) => {
  const body = await c.req.json<Partial<{ metaAppId: string; metaAppSecret: string; metaVerifyToken: string; metaWhatsappConfigId: string; metaPagesConfigId: string }>>();
  const { metaAppId, metaAppSecret, metaVerifyToken, metaWhatsappConfigId, metaPagesConfigId } = body;
  const patch = { metaAppId, metaAppSecret, metaVerifyToken, metaWhatsappConfigId, metaPagesConfigId };
  await upsertPlatformSettings(c.env.DB, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)));
  await logAdminAction(c.env.DB, { tenantId: null, actor: c.get("actor"), action: "update_platform_settings" });
  return c.json({ ok: true });
});

adminApp.put("/platform-settings/kapso", requireAdmin, async (c) => {
  const apiKey = String((await c.req.json<{ apiKey?: string }>()).apiKey ?? "").trim();
  if (!apiKey || /[\s|]/.test(apiKey)) return c.json({ error: "Pega la llave completa, sin espacios" }, 400);
  try {
    await checkKapsoKey(apiKey);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
  // El secreto no cambia con la llave: los números ya conectados firman con él.
  const { kapsoWebhookSecret } = await getPlatformSettings(c.env.DB);
  await upsertPlatformSettings(c.env.DB, { kapsoApiKey: apiKey, kapsoWebhookSecret: kapsoWebhookSecret ?? `${crypto.randomUUID()}${crypto.randomUUID()}` });
  await logAdminAction(c.env.DB, { tenantId: null, actor: c.get("actor"), action: "update_kapso_key" });
  return c.json({ ok: true });
});

// Backlog de Agencia: tablero Kanban de modificaciones pendientes a
// Radamantis MISMO (no de un tenant) — Oscar anota tareas aquí en vez de
// tener que recordarlas o volver a pedirlas cada vez. Solo admin — es
// planeación interna del proyecto, no algo que un operador deba tocar.
// `status` (confirmado con Oscar, quién mueve cada una):
//   'pendiente'    — la pelota está en la cancha de Oscar: recién
//                    anotada, o regresó aquí porque necesita que apruebe,
//                    aclare algo, o resuelva una duda que surgió trabajándola.
//   'aprobado'     — Oscar la movió aquí A PROPÓSITO — es la señal real
//                    de "empieza a trabajar en esto", no basta con
//                    crearla en 'pendiente'.
//   'en_espera'    — pausada a propósito (no urgente ahora), cualquiera
//                    la puede mover aquí/sacar de aquí.
//   'en_progreso'  — una sesión la está implementando activamente.
//   'test'         — código hecho y probado de este lado, esperando que
//                    Oscar la pruebe/apruebe el deploy — confirmó
//                    explícitamente que no quiere deploys automáticos.
//   'terminada'    — ya desplegada y confirmada en producción.
adminApp.get("/backlog", requireAdmin, async (c) => {
  const items = await listBacklogItems(c.env.DB);
  return c.json({ items });
});

adminApp.post("/backlog", requireAdmin, async (c) => {
  const body = await c.req.json<{ title?: string; description?: string | null }>();
  if (!body.title?.trim()) return c.json({ error: "title es requerido" }, 400);
  const id = await createBacklogItem(c.env.DB, { title: body.title.trim(), description: body.description?.trim() || null, createdBy: c.get("actor") });
  await logAdminAction(c.env.DB, { tenantId: null, actor: c.get("actor"), action: "create_backlog_item", details: { id, title: body.title } });
  return c.json({ ok: true, id }, 201);
});

adminApp.put("/backlog/:id", requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{ title?: string; description?: string | null; status?: string; resultNotes?: string | null }>();
  const VALID_STATUSES = ["pendiente", "aprobado", "en_espera", "en_progreso", "test", "terminada"];
  if (body.status && !VALID_STATUSES.includes(body.status)) {
    return c.json({ error: "status debe ser uno de: " + VALID_STATUSES.join(", ") }, 400);
  }
  const update: Parameters<typeof updateBacklogItem>[2] = { status: body.status as BacklogStatus | undefined };
  if (body.title !== undefined) update.title = body.title;
  if ("description" in body) update.description = body.description ?? null;
  if ("resultNotes" in body) update.resultNotes = body.resultNotes ?? null;
  await updateBacklogItem(c.env.DB, id, update);
  await logAdminAction(c.env.DB, { tenantId: null, actor: c.get("actor"), action: "update_backlog_item", details: { id, ...body } });
  return c.json({ ok: true });
});

adminApp.delete("/backlog/:id", requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  await deleteBacklogItem(c.env.DB, id);
  await logAdminAction(c.env.DB, { tenantId: null, actor: c.get("actor"), action: "delete_backlog_item", details: { id } });
  return c.json({ ok: true });
});

adminApp.get("/verticals", (c) => {
  const verticals = listVerticalTemplates().map((v) => ({
    verticalId: v.verticalId,
    displayName: v.displayName,
    toolsEnabled: v.toolsEnabled,
    kbSchema: v.kbSchema,
    focus: FOCUS_VERTICALS.includes(v.verticalId),
  }));
  const rank = (id: string) => (FOCUS_VERTICALS.includes(id) ? FOCUS_VERTICALS.indexOf(id) : FOCUS_VERTICALS.length);
  verticals.sort((a, b) => rank(a.verticalId) - rank(b.verticalId));
  return c.json({ verticals });
});

// Etapa 10: data-driven en vez de hardcodear opciones en el HTML del
// dashboard — agregar un canal nuevo (src/channels/) lo hace aparecer aquí
// solo, sin tocar dashboardHtml.ts.
adminApp.get("/channels/supported", (c) => {
  const channels = listSupportedChannels().map((p) => ({ channel: p.channel, displayName: p.displayName }));
  return c.json({ channels });
});

adminApp.get("/handoffs", async (c) => {
  const onlyOpen = c.req.query("open") !== "false";
  const handoffs = await listHandoffs(c.env.DB, onlyOpen);
  return c.json({ handoffs });
});

adminApp.post("/handoffs/:id/resolve", async (c) => {
  const id = Number(c.req.param("id"));
  await resolveHandoff(c.env.DB, id);
  await logAdminAction(c.env.DB, { tenantId: null, actor: c.get("actor"), action: "resolve_handoff", details: { id } });
  return c.json({ ok: true });
});

adminApp.get("/usage", requireAdmin, async (c) => {
  const [usage, usageThisMonth] = await Promise.all([getUsageSummary(c.env.DB), getUsageSummaryThisMonth(c.env.DB)]);
  const totalEstimatedCostUsd = usage.reduce((sum, u) => sum + u.estimatedCostUsd, 0);
  const totalEstimatedCostUsdThisMonth = usageThisMonth.reduce((sum, u) => sum + u.estimatedCostUsd, 0);
  return c.json({ usage, usageThisMonth, totalEstimatedCostUsd, totalEstimatedCostUsdThisMonth });
});

// Agencia ("widgets de costo real en /admin", parte Cloudflare): mes en
// curso solamente — la GraphQL Analytics API de Cloudflare no retiene
// histórico completo desde el inicio del proyecto como sí lo hace
// usage_log para OpenAI. Nunca falla con 500 genérico: si Cloudflare
// Analytics no responde (token no configurado, error de red), se
// devuelve un error explícito para que la UI lo distinga de "$0 real".
adminApp.get("/cloudflare-usage", requireAdmin, async (c) => {
  if (!c.env.CLOUDFLARE_API_TOKEN || !c.env.CLOUDFLARE_ACCOUNT_ID) {
    return c.json({ error: "Cloudflare Analytics no está configurado (falta CLOUDFLARE_API_TOKEN)" }, 501);
  }
  try {
    const metrics = await fetchCloudflareUsageThisMonth({
      apiToken: c.env.CLOUDFLARE_API_TOKEN,
      accountId: c.env.CLOUDFLARE_ACCOUNT_ID,
      scriptName: RADAMANTIS_SCRIPT_NAME,
      d1DatabaseId: RADAMANTIS_D1_DATABASE_ID,
      vectorizeIndexName: RADAMANTIS_VECTORIZE_INDEX_NAME,
    });
    const cost = estimateCloudflareCostUsd(metrics);
    return c.json({ metrics, totalEstimatedCostUsd: cost.totalUsd, lines: cost.lines });
  } catch (err) {
    return c.json({ error: "No se pudo consultar Cloudflare Analytics", detail: String(err) }, 502);
  }
});

// Herramienta de prueba: habla directo con el ConversationAgent real de un
// tenant (mismo LLM, mismo GoogleCalendarProvider, mismas reglas de horario)
// sin pasar por Telegram — para poder reproducir y depurar conversaciones
// (ej. booking) sin necesitar el bot en producción. channel fijo "debug" para
// no mezclar nunca con historial real de un canal de verdad; usa el mismo
// chatId para mantener memoria entre turnos de una misma prueba.
adminApp.post("/tenants/:id/test-message", async (c) => {
  const tenantId = c.req.param("id");
  const body = await c.req.json<{ chatId?: string; text?: string }>();
  if (!body.chatId || !body.text) {
    return c.json({ error: "chatId y text son requeridos" }, 400);
  }

  const tenant = await getTenantDetail(c.env.DB, tenantId);
  if (!tenant) return c.json({ error: "Tenant no encontrado" }, 404);

  const conversationKey = `${tenantId}:debug:${body.chatId}`;
  const stub = c.env.AGENT.get(c.env.AGENT.idFromName(conversationKey));
  const agentRes = await stub.fetch("https://agent/reply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tenantId,
      channel: "debug",
      chatId: body.chatId,
      userText: body.text,
      verticalId: tenant.vertical_id,
    }),
  });
  const result = await agentRes.json<{ replyText: string | null }>();
  return c.json(result);
});

// Etapa 10 (superpower "Recupera no-shows"): mismo barrido que corre el
// Cron Trigger de wrangler.toml, disponible aquí para probarlo bajo demanda
// (o para forzarlo manualmente si el cron falló) sin esperar a la siguiente
// corrida programada.
adminApp.post("/no-show-sweep", async (c) => {
  const result = await runNoShowSweep(c.env.DB);
  return c.json(result);
});

// Etapa 10 (superpower "Reporte diario"): mismo patrón que /no-show-sweep —
// probarlo bajo demanda sin esperar a que sea la hora local de algún tenant.
adminApp.post("/daily-report-sweep", async (c) => {
  const result = await runDailyReportSweep(c.env.DB);
  return c.json(result);
});

// Etapa 10 (superpower "Reenganche de leads fríos"): mismo patrón que los
// otros barridos — probarlo bajo demanda sin esperar 5 horas.
adminApp.post("/cold-lead-sweep", async (c) => {
  const result = await runColdLeadSweep(c.env.DB);
  return c.json(result);
});

// Agencia ("auto-reanudar tras pausa por handoff"): mismo patrón — probarlo
// bajo demanda sin esperar 3 horas.
adminApp.post("/auto-resume-sweep", async (c) => {
  const result = await runAutoResumeSweep(c.env.DB);
  return c.json(result);
});

// Backlog de Agencia (padel, Fase 1): mismo patrón que los otros barridos —
// probarlo bajo demanda sin esperar a que venza la hora límite real.
adminApp.post("/tournament-deadline-sweep", async (c) => {
  const result = await runTournamentDeadlineSweep(c.env.DB);
  return c.json(result);
});

// Backlog de Agencia (ronda de reestructura): mismo patrón — aviso de
// pago pendiente 30 min antes de la jornada, probarlo bajo demanda.
adminApp.post("/payment-reminder-sweep", async (c) => {
  const result = await runPaymentReminderSweep(c.env.DB);
  return c.json(result);
});

// Agencia (UI de "Acceso a consola"): lista los logins de /console que ya
// existen para este tenant, para mostrarlos en el dashboard sin tener que
// operar la API por curl.
adminApp.get("/tenants/:id/users", async (c) => {
  const users = await listTenantUsers(c.env.DB, c.req.param("id"));
  return c.json({ users });
});

// Acceso a /console: el equipo agrega el correo del cliente y ese cliente
// entra con la cuenta de Google de ese correo (ver ./googleLogin.ts). Sin
// contraseñas: password_hash queda vacío y nada lo usa.
adminApp.post("/tenants/:id/users", async (c) => {
  const tenantId = c.req.param("id");
  const body = await c.req.json<{ email?: string }>();
  const email = body.email?.trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return c.json({ error: "Escribe un correo válido" }, 400);
  }
  const tenant = await getTenantDetail(c.env.DB, tenantId);
  if (!tenant) return c.json({ error: "Tenant no encontrado" }, 404);
  if (await getTenantUserByEmail(c.env.DB, email)) {
    return c.json({ error: "Ese correo ya tiene acceso a una consola" }, 409);
  }
  await createTenantUser(c.env.DB, tenantId, email, "");
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "create_client_user", details: { email } });
  return c.json({ ok: true }, 201);
});

adminApp.delete("/tenants/:id/users/:userId", async (c) => {
  const tenantId = c.req.param("id");
  const userId = Number(c.req.param("userId"));
  const removed = await deleteTenantUser(c.env.DB, tenantId, userId);
  if (!removed) return c.json({ error: "Usuario no encontrado para este tenant" }, 404);
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "delete_client_user", details: { userId } });
  return c.json({ ok: true });
});

// Agencia (preguntas mínimas de alta): setStaffMembers ya existía para
// /console (el propio negocio lo edita después) — este endpoint es el
// mismo dato, escrito desde /admin durante el onboarding cuando el giro
// agenda citas y el operador ya sabe que hay más de una persona.
adminApp.put("/tenants/:id/staff-members", async (c) => {
  const tenantId = c.req.param("id");
  const body = await c.req.json<{ staffMembers?: string[] }>();
  await setStaffMembers(c.env.DB, tenantId, body.staffMembers || []);
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "update_staff_members", details: { staffMembers: body.staffMembers || [] } });
  return c.json({ ok: true });
});

// Agencia (ronda de canchas + parejas): mismo dato que la pestaña "Reglas"
// de /console (el club lo edita después) — este endpoint es el
// equivalente de "staff-members" arriba, escrito desde /admin durante el
// onboarding cuando Oscar ya sabe si el club juega retas americanas o
// torneos de pareja fija. Solo precarga el formulario de "Nueva
// convocatoria" en /console — la modalidad real se elige por convocatoria.
adminApp.put("/tenants/:id/padel-settings", async (c) => {
  const tenantId = c.req.param("id");
  const body = await c.req.json<{ rounds?: number; courtCount?: number; defaultRegistrationMode?: string }>();
  await upsertPadelSettings(c.env.DB, tenantId, {
    rounds: Number.isInteger(body.rounds) && (body.rounds as number) > 0 ? (body.rounds as number) : 5,
    courtCount: Number.isInteger(body.courtCount) && (body.courtCount as number) > 0 ? (body.courtCount as number) : 5,
    defaultRegistrationMode: body.defaultRegistrationMode === "pareja" ? "pareja" : "individual",
  });
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "update_padel_settings", details: { defaultRegistrationMode: body.defaultRegistrationMode } });
  return c.json({ ok: true });
});

// Agencia ("ver consola sin cambiar de ventana"): un admin puede abrir la
// consola de cualquier tenant embebida en /admin, sin pedirle su
// contraseña. Solo rol admin (mismo nivel que crear tenant/ver uso) y
// SIEMPRE auditado — el token da el mismo alcance que un login real de
// ese tenant, aunque dura solo 15 minutos (createImpersonationToken).
adminApp.post("/tenants/:id/console-preview-token", requireAdmin, async (c) => {
  const tenantId = c.req.param("id");
  const tenant = await getTenantDetail(c.env.DB, tenantId);
  if (!tenant) return c.json({ error: "Tenant no encontrado" }, 404);

  const token = await createImpersonationToken(c.env.CLIENT_SESSION_SECRET, tenantId);
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "view_client_console" });
  return c.json({ token, tenantId });
});

// Enlace y QR para que el dueño conecte su propio WhatsApp. ready = false:
// falta configurar la App de Meta en Plataforma y el enlace aún no serviría.
adminApp.post("/tenants/:id/connect-link", async (c) => {
  const tenantId = c.req.param("id");
  if (!(await getTenantDetail(c.env.DB, tenantId))) return c.json({ error: "Tenant no encontrado" }, 404);
  const [link, platform] = await Promise.all([createConnectLink(c.env.ADMIN_SESSION_SECRET, tenantId, new URL(c.req.url).origin), getPlatformSettings(c.env.DB)]);
  await logAdminAction(c.env.DB, { tenantId, actor: c.get("actor"), action: "create_connect_link" });
  return c.json({ ...link, ready: whatsappRoute(platform) !== null });
});

// Etapa Agencia (Equipo/roles): gestión del equipo interno que usa el
// panel admin (distinto de /tenants/:id/users, que son logins de /console
// para el DUEÑO DEL NEGOCIO, no para el equipo de Radamantis). Solo rol
// admin puede crear/editar/borrar miembros — un operador jamás debe poder
// otorgarse a sí mismo (u a otros) más acceso del que tiene.
// Cada miembro entra con la cuenta de Google de ese correo: ya no hay
// contraseñas de panel (password_hash queda vacío y nada lo usa).
adminApp.post("/admin-users", requireAdmin, async (c) => {
  const body = await c.req.json<{ email?: string; role?: string }>();
  const email = body.email?.trim().toLowerCase();
  if (!email || !body.role) {
    return c.json({ error: "email y role son requeridos" }, 400);
  }
  if (body.role !== "admin" && body.role !== "operador") {
    return c.json({ error: "role debe ser 'admin' u 'operador'" }, 400);
  }
  try {
    await createAdminUser(c.env.DB, email, "", body.role);
  } catch (err) {
    return c.json({ error: `No se pudo crear el usuario (¿email ya usado?): ${(err as Error).message}` }, 409);
  }
  await logAdminAction(c.env.DB, { tenantId: null, actor: c.get("actor"), action: "create_admin_user", details: { email, role: body.role } });
  return c.json({ ok: true }, 201);
});

adminApp.get("/admin-users", requireAdmin, async (c) => {
  const users = await listAdminUsers(c.env.DB);
  return c.json({ users });
});

adminApp.delete("/admin-users/:id", requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  await deleteAdminUser(c.env.DB, id);
  await logAdminAction(c.env.DB, { tenantId: null, actor: c.get("actor"), action: "delete_admin_user", details: { id } });
  return c.json({ ok: true });
});
