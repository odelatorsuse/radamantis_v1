import { Hono } from "hono";
import { adminApp } from "./admin/routes";
import { DASHBOARD_HTML } from "./admin/dashboardHtml";
import { exchangeCodeForTokens } from "./calendar/oauth";
import { saveCalendarConnection } from "./calendar/repository";
import { connectPage, savePendingPages, takePendingPage } from "./channels/connections";
import { verifyKapsoSignature } from "./channels/kapso";
import { verifyMetaSignature } from "./channels/meta";
import { exchangeCodeForUserToken, exchangeForLongLivedUserToken, listManagedPages } from "./channels/metaOauth";
import { getPlatformSettings } from "./platformSettings";
import { CONSOLE_HTML } from "./client/consoleHtml";
import { setAlertChatId } from "./client/repository";
import { clientApp } from "./client/routes";
import { serveChatImage } from "./chatMedia";
import { runColdLeadSweep } from "./coldLeads";
import { crmTick } from "./crm/tick";
import { enqueueDateFlows } from "./crm/triggers";
import { runDailyReportSweep } from "./dailyReport";
import { runAutoResumeSweep } from "./handoffAutoResume";
import { mediaToText, UNREADABLE_REPLY } from "./mediaText";
import { cleanWebhookEvents, handleMetaWebhook } from "./metaWebhook";
import { runNoShowSweep } from "./noShowSweep";
import { runTournamentDeadlineSweep } from "./padelDeadlineSweep";
import { runPaymentReminderSweep } from "./padelPaymentReminderSweep";
import { padelScreenApp } from "./padelScreen";
import { PADEL_POSTER_HTML } from "./padelPosterHtml";
import { PADEL_SCREEN_HTML } from "./padelScreenHtml";
import { PADEL_VICTORIAS_HTML } from "./padelVictoriesHtml";
import { answerTelegramCallback, downloadTelegramFile, extractIncomingMessage, sendTelegramMessage } from "./telegram";
import { getTenantSettings, resolveTenant } from "./tenants";
import { connectApp } from "./connectLink";
import { verifyOAuthState } from "./session";
import { cancelledLoginLocation, completeGoogleLogin, readLoginState } from "./admin/googleLogin";
import { WIDGET_JS, widgetApp } from "./widget";
import { getQrGateway, handleQrWebhook, QR_WEBHOOK_PATH, SIGNATURE_HEADER, verifyQrSignature } from "./whatsappQr";

interface Env {
  DB: D1Database;
  AGENT: DurableObjectNamespace;
  VECTORIZE: VectorizeIndex;
  TELEGRAM_WEBHOOK_SECRET: string;
  OPENAI_API_KEY: string;
  ADMIN_API_KEY: string;
  GOOGLE_OAUTH_CLIENT_ID: string;
  GOOGLE_OAUTH_CLIENT_SECRET: string;
  CLIENT_SESSION_SECRET: string;
  ADMIN_SESSION_SECRET: string;
  ADMIN_OWNER_EMAIL?: string;
}

const app = new Hono<{ Bindings: Env }>();

// Agencia ("velocidad de respuesta"): valor fijo por ahora, no configurable
// por tenant todavía — si se necesita distinto por tenant, es un solo
// cambio (leer de tenantSettings en vez de esta constante), sin tocar
// nada del mecanismo de buffer en sí (src/agent.ts).
const TELEGRAM_BUFFER_SECONDS = 12;

app.get("/health", (c) => c.json({ status: "ok", stage: "etapa-10" }));

// Etapa 8 (D9): toda gestión de tenants/verticales vive primero como API;
// el dashboard (y el futuro Skill) son clientes de esta misma API, nunca
// lógica duplicada.
app.route("/api/admin", adminApp);
app.get("/admin", (c) => c.html(DASHBOARD_HTML));

// Etapa 10 (consola del cliente, D10): superficie separada del panel de
// super-admin — auth propia por tenant (usuario/contraseña), nunca el
// ADMIN_API_KEY compartido.
app.route("/api/client", clientApp);
app.get("/console", (c) => c.html(CONSOLE_HTML));
// Página de un solo botón (public/conectar/) para que el dueño conecte su
// WhatsApp con un enlace firmado, sin entrar a la consola.
app.route("/api/conectar", connectApp);

// Público a propósito: Telegram y Meta descargan de aquí las imágenes que el
// negocio adjunta en la Bandeja (ver src/chatMedia.ts).
app.get("/media/:id", (c) => serveChatImage(c.env.DB, c.req.param("id")));

// Agencia (widget de sitio web, v1): público a propósito — lo llama la
// página del NEGOCIO, nunca nuestro panel. La protección real está en
// src/widget.ts (chequeo de Origin contra el dominio configurado al
// vincular el canal), no en estas rutas.
app.route("/api/widget", widgetApp);
app.get("/widget.js", (c) => c.body(WIDGET_JS, 200, { "Content-Type": "application/javascript; charset=utf-8" }));

// Backlog de Agencia (padel, Fase 5: "Broadcast Visual") — pantalla pública
// de un torneo (pensada para una TV/monitor del club), sin autenticación a
// propósito (ver src/padelScreen.ts). URL explícita con tenantId+
// tournamentId, mismo criterio que el snippet del widget: nadie tiene que
// adivinar qué torneo mostrar.
app.route("/api/pantalla", padelScreenApp);
// Ranking acumulado de "más victorias" (vista nueva y separada, confirmada
// con Oscar — ver src/padelVictories.ts). Registrada ANTES de la ruta de
// 2 segmentos de abajo para que "victorias" nunca se interprete como un
// tournamentId numérico (mismo número de segmentos, sí colisionarían).
app.get("/pantalla/:tenantId/victorias", (c) => c.html(PADEL_VICTORIAS_HTML));
app.get("/pantalla/:tenantId/:tournamentId", (c) => c.html(PADEL_SCREEN_HTML));
// Backlog de Agencia (padel, ronda de categorías): vista de club completo
// — una sección por cada una de las 6 categorías reales (Oscar: "las
// llaves deben aplicar para todo el torneo o retas"). Registrada DESPUÉS
// de la ruta de 2 segmentos — Hono no las confunde (distinto número de
// segmentos de path), pero el orden de lectura ayuda a ver cuál es la
// "general" y cuál la específica.
app.get("/pantalla/:tenantId", (c) => c.html(PADEL_POSTER_HTML));

// Páginas mínimas de la ventana de conexión. Al terminar avisa a la consola
// que la abrió, para que se actualice sola.
const connectPageHtml = (title: string, bodyHtml: string, done = false): string =>
  `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>` +
  "<style>body{font:16px/1.5 system-ui;max-width:32rem;margin:15vh auto;padding:0 1.25rem;color-scheme:light dark}li{margin:.75rem 0}</style>" +
  `<h1>${title}</h1>${bodyHtml}` +
  (done ? "<p>Ya puedes cerrar esta ventana.</p><script>window.opener?.postMessage('canal-conectado', location.origin)</script>" : "") +
  "</html>";

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

// Etapa 10 (Fase A): callback público de OAuth de Google — Google redirige
// el navegador aquí directo (sin nuestro Bearer token), con el state firmado.
app.get("/oauth/google/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const error = c.req.query("error");

  // Mismo regreso para entrar con Google a /admin o /console: lo distingue el state.
  const loginTarget = state ? await readLoginState(c.env.ADMIN_SESSION_SECRET, state) : null;
  if (loginTarget) {
    if (error || !code) return c.redirect(cancelledLoginLocation(loginTarget));
    return c.redirect(await completeGoogleLogin(c.env, loginTarget, new URL(c.req.url).origin, code));
  }

  if (error) {
    return c.html(`<p>Autorización cancelada o rechazada: ${escapeHtml(error)}. Puedes cerrar esta pestaña.</p>`);
  }
  if (!code || !state) {
    return c.text("Faltan parámetros code/state en el callback de Google", 400);
  }
  const tenantId = await verifyOAuthState(c.env.ADMIN_SESSION_SECRET, state);
  if (!tenantId) return c.text("El enlace de conexión venció. Vuelve al panel y presiona Conectar otra vez.", 400);

  const origin = new URL(c.req.url).origin;
  const redirectUri = `${origin}/oauth/google/callback`;
  try {
    const tokens = await exchangeCodeForTokens(
      c.env.GOOGLE_OAUTH_CLIENT_ID,
      c.env.GOOGLE_OAUTH_CLIENT_SECRET,
      redirectUri,
      code,
    );
    await saveCalendarConnection(c.env.DB, {
      tenantId,
      provider: "google",
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      calendarId: "primary",
    });
    return c.html(connectPageHtml("Listo", "<p>Tu calendario quedó conectado.</p>", true));
  } catch (err) {
    return c.html(`<p>Error al conectar el calendario: ${escapeHtml((err as Error).message)}</p>`, 500);
  }
});

// Agencia (conectores Facebook/Instagram, autoservicio real): callback
// público del "Conectar con Facebook" — Meta redirige el navegador aquí
// directo (sin nuestro Bearer token), con el state firmado, igual que el
// callback de Google Calendar arriba. Si administra varias Páginas le
// pregunta cuál; detecta sola su Instagram vinculado, sin que el
// dueño del negocio tenga que buscar ningún ID a mano.
app.get("/oauth/facebook/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const error = c.req.query("error");

  if (error) {
    return c.html(`<p>Autorización cancelada o rechazada: ${escapeHtml(error)}. Puedes cerrar esta pestaña.</p>`);
  }
  if (!code || !state) {
    return c.text("Faltan parámetros code/state en el callback de Facebook", 400);
  }
  const tenantId = await verifyOAuthState(c.env.ADMIN_SESSION_SECRET, state);
  if (!tenantId) return c.text("El enlace de conexión venció. Vuelve al panel y presiona Conectar otra vez.", 400);

  const origin = new URL(c.req.url).origin;
  const redirectUri = `${origin}/oauth/facebook/callback`;
  try {
    const platformSettings = await getPlatformSettings(c.env.DB);
    if (!platformSettings.metaAppId || !platformSettings.metaAppSecret) {
      return c.html("<p>Falta configurar el App ID/App Secret de Meta en la pestaña Plataforma antes de conectar.</p>", 400);
    }
    const shortLivedToken = await exchangeCodeForUserToken(platformSettings.metaAppId, platformSettings.metaAppSecret, redirectUri, code);
    const longLivedToken = await exchangeForLongLivedUserToken(platformSettings.metaAppId, platformSettings.metaAppSecret, shortLivedToken);
    const pages = await listManagedPages(longLivedToken);

    if (pages.length === 0) {
      return c.html("<p>No encontramos ninguna Página de Facebook que administres con este usuario. Verifica que aceptaste todos los permisos.</p>");
    }

    if (pages.length > 1) {
      const id = await savePendingPages(c.env.DB, tenantId, pages);
      const links = pages.map((p) => `<li><a href="/oauth/facebook/select?id=${id}&page=${encodeURIComponent(p.pageId)}">${escapeHtml(p.pageName)}</a></li>`);
      return c.html(connectPageHtml("¿Qué Página quieres conectar?", `<ul>${links.join("")}</ul>`));
    }
    return c.html(connectPageHtml("Listo", `<p>${escapeHtml(await connectPage(c.env.DB, tenantId, pages[0], origin))}</p>`, true));
  } catch (err) {
    return c.html(connectPageHtml("No se pudo conectar", `<p>${escapeHtml((err as Error).message)}</p>`), 500);
  }
});

app.get("/oauth/facebook/select", async (c) => {
  const choice = await takePendingPage(c.env.DB, c.req.query("id") ?? "", c.req.query("page") ?? "");
  if (!choice) return c.html(connectPageHtml("El enlace venció", "<p>Vuelve a la consola y presiona Conectar otra vez.</p>"), 400);
  try {
    const summary = await connectPage(c.env.DB, choice.tenantId, choice.page, new URL(c.req.url).origin);
    return c.html(connectPageHtml("Listo", `<p>${escapeHtml(summary)}</p>`, true));
  } catch (err) {
    return c.html(connectPageHtml("No se pudo conectar", `<p>${escapeHtml((err as Error).message)}</p>`), 500);
  }
});

// D2: el bot_token en la URL identifica el canal (patrón recomendado por
// Telegram) y a la vez resuelve tenant + vertical vía channel_bindings/tenants,
// sin hardcodear ningún tenant ni vertical en el core.
app.post("/webhook/telegram/:botToken", async (c) => {
  const secretHeader = c.req.header("X-Telegram-Bot-Api-Secret-Token");
  if (secretHeader !== c.env.TELEGRAM_WEBHOOK_SECRET) {
    return c.text("Unauthorized", 401);
  }

  const botToken = c.req.param("botToken");
  const resolved = await resolveTenant(c.env.DB, "telegram", botToken);
  if (!resolved) {
    return c.text("Unknown channel", 404);
  }
  const { tenantId, verticalId } = resolved;

  const update = await c.req.json();
  const incoming = extractIncomingMessage(update);
  if (!incoming) {
    // Telegram reintenta si no responde 200, aunque el update no traiga texto.
    return c.text("ok");
  }

  if (incoming.callbackId) await answerTelegramCallback(botToken, incoming.callbackId);

  // Etapa 10 (superpower "Oído y vista"): voz e imágenes se convierten a
  // texto ANTES de todo lo demás (incluida la detección del código de
  // activación) — así el resto del flujo nunca necesita saber que el
  // mensaje original no era texto plano.
  let userText = incoming.text ?? "";
  const media = incoming.voice ?? incoming.photo;
  if (!userText && media) {
    const kind = incoming.voice ? "voice" : "image";
    const read = await mediaToText(c.env, { tenantId, channel: "telegram" }, kind, async () => ({
      data: await downloadTelegramFile(botToken, media.fileId),
      mimeType: incoming.voice?.mimeType ?? "image/jpeg",
    }));
    if (!read) {
      await sendTelegramMessage(botToken, incoming.chatId, UNREADABLE_REPLY[kind]);
      return c.text("ok");
    }
    userText = read;
  }
  if (!userText) return c.text("ok");

  // Backlog de Agencia (padel, Fase 1): en un GRUPO de Telegram compartido
  // (ej. la convocatoria de un torneo), varias personas escriben en el
  // mismo chat — sin esto el modelo no tiene forma de saber quién dijo qué.
  // Mismo patrón ya usado para enmarcar imágenes ("[El cliente envió una
  // imagen] ..."), solo que aquí es el remitente, no el tipo de contenido.
  if (incoming.chatType === "group" || incoming.chatType === "supergroup") {
    userText = `${incoming.senderName}: ${userText}`;
  }

  // Etapa 10 (superpower "Vigilante"): el código de activación de alertas
  // se detecta ANTES de entrar al agente normal — es un mensaje de
  // configuración, no una conversación con el bot. Solo funciona si
  // coincide EXACTO con el código de ESE tenant (generado desde /console),
  // así que un cliente cualquiera escribiendo texto al azar nunca lo activa.
  const settings = await getTenantSettings(c.env.DB, tenantId);
  if (settings.alertActivationCode && userText.trim() === settings.alertActivationCode) {
    await setAlertChatId(c.env.DB, tenantId, String(incoming.chatId));
    await sendTelegramMessage(botToken, incoming.chatId, "Listo — a partir de ahora te voy a avisar por aquí cuando un cliente necesite atención.");
    return c.text("ok");
  }

  const chatId = String(incoming.chatId);
  const conversationKey = `${tenantId}:telegram:${chatId}`;
  const stub = c.env.AGENT.get(c.env.AGENT.idFromName(conversationKey));

  const agentRes = await stub.fetch("https://agent/reply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // Agencia ("velocidad de respuesta"): Telegram sí puede recibir la
    // respuesta después por su cuenta (push, sendTelegramMessage), así que
    // agrupa mensajes seguidos del mismo cliente en vez de contestar cada
    // uno por separado — a diferencia del widget de sitio web, que necesita
    // la respuesta en la misma petición y nunca manda este campo.
    body: JSON.stringify({
      tenantId,
      channel: "telegram",
      chatId,
      userText,
      verticalId,
      bufferSeconds: TELEGRAM_BUFFER_SECONDS,
      senderId: String(incoming.senderId),
      payload: incoming.payload,
      profileName: incoming.profileName,
    }),
  });
  const { replyText } = await agentRes.json<{ replyText: string | null }>();

  // Etapa 6: replyText es null mientras la conversación está en handoff, o
  // mientras el mensaje quedó encolado esperando el resto del lote — en
  // ambos casos el bot se calla a propósito.
  if (replyText) {
    // Bug real encontrado probando WhatsApp (ronda de conectores): un envío
    // fallido (token revocado, Telegram/Meta caído) tumbaba TODA la
    // respuesta del webhook con 500 — el mensaje del bot ya quedó guardado
    // en appendMessage() dentro del Durable Object antes de este punto, así
    // que un push fallido nunca debe perder eso ni la conversación en sí.
    // Mismo criterio "best-effort" ya usado en el resto del proyecto
    // (Vigilante, recupera no-shows, etc.).
    try {
      await sendTelegramMessage(botToken, incoming.chatId, replyText);
    } catch (err) {
      console.error("No se pudo enviar la respuesta a Telegram:", err);
    }
  }

  return c.text("ok");
});

// Agencia (conectores Facebook/Instagram): a diferencia de Telegram (un
// webhook por bot, el token va en la URL), Meta usa UN webhook COMPARTIDO
// para todos los tenants y ambos canales — el App Dashboard de Meta solo
// admite registrar una URL. La verificación inicial (GET) confirma la
// propiedad del endpoint ante Meta; el Verify Token/App Secret salen de
// platform_settings (D1), editables desde la pestaña Plataforma del panel
// — no un secret de Worker, a pedido explícito de Oscar.
app.get("/webhook/meta", async (c) => {
  const mode = c.req.query("hub.mode");
  const token = c.req.query("hub.verify_token");
  const challenge = c.req.query("hub.challenge");
  const settings = await getPlatformSettings(c.env.DB);
  if (mode === "subscribe" && token && settings.metaVerifyToken && token === settings.metaVerifyToken && challenge) {
    return c.text(challenge);
  }
  return c.text("Forbidden", 403);
});

app.post("/webhook/meta", async (c) => {
  const rawBody = await c.req.text();
  const settings = await getPlatformSettings(c.env.DB);
  const valid = await verifyMetaSignature(settings.metaAppSecret ?? "", rawBody, c.req.header("X-Hub-Signature-256"));
  if (!valid) return c.text("Unauthorized", 401);

  await handleMetaWebhook(c.env, JSON.parse(rawBody) as { object?: string });
  return c.text("ok");
});

// WhatsApp conectado por Kapso: mismo contenido que manda Meta, firmado con
// nuestro secreto. Kapso espera 10 s y reintenta; si el asistente tarda más,
// se le contesta y el mensaje se termina de atender aparte.
app.post("/webhook/kapso", async (c) => {
  const rawBody = await c.req.text();
  const { kapsoWebhookSecret } = await getPlatformSettings(c.env.DB);
  if (!(await verifyKapsoSignature(kapsoWebhookSecret ?? "", rawBody, c.req.header("X-Webhook-Signature")))) return c.text("Unauthorized", 401);
  const body = JSON.parse(rawBody) as { object?: string };
  if (body.object !== "whatsapp_business_account") return c.text("ok");

  const job = handleMetaWebhook(c.env, body);
  c.executionCtx.waitUntil(job.catch((err) => console.error("Aviso de Kapso:", err)));
  await Promise.race([job, new Promise((resolve) => setTimeout(resolve, 8_000))]);
  return c.text("ok");
});

// WhatsApp por QR (prueba, no oficial): avisos firmados del gateway propio
// (carpeta gateway/). 5xx hace que el gateway reintente.
app.post(QR_WEBHOOK_PATH, async (c) => {
  const rawBody = await c.req.text();
  const gateway = await getQrGateway(c.env.DB);
  if (!gateway || !(await verifyQrSignature(gateway.webhookSecret, rawBody, c.req.header(SIGNATURE_HEADER)))) return c.text("Unauthorized", 401);
  try {
    await handleQrWebhook(c.env, JSON.parse(rawBody));
  } catch (err) {
    console.error("Aviso de WhatsApp por QR:", err);
    return c.text("retry", 503);
  }
  return c.text("ok");
});

export { ConversationAgent } from "./agent";

export default {
  fetch: app.fetch,
  // Etapa 10 (superpowers "Recupera no-shows", "Reporte diario" y
  // "Reenganche de leads fríos"): mismo Cron Trigger (wrangler.toml) corre
  // los tres barridos — cada uno hace su propio chequeo de "¿me toca hacer
  // algo ahora?" y es barato si no.
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    // Cada minuto: flujos en espera, recordatorios de cita y difusiones.
    if (event.cron === "* * * * *") {
      ctx.waitUntil(crmTick(env.DB));
      return;
    }
    ctx.waitUntil(cleanWebhookEvents(env.DB));
    ctx.waitUntil(enqueueDateFlows(env.DB));
    ctx.waitUntil(runNoShowSweep(env.DB));
    ctx.waitUntil(runDailyReportSweep(env.DB));
    ctx.waitUntil(runColdLeadSweep(env.DB));
    ctx.waitUntil(runAutoResumeSweep(env.DB));
    ctx.waitUntil(runTournamentDeadlineSweep(env.DB));
    ctx.waitUntil(runPaymentReminderSweep(env.DB));
  },
};
