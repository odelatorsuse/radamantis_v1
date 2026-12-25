import { Hono } from "hono";
import { adminApp } from "./admin/routes";
import { DASHBOARD_HTML } from "./admin/dashboardHtml";
import { exchangeCodeForTokens } from "./calendar/oauth";
import { saveCalendarConnection } from "./calendar/repository";
import { getChannelProvider } from "./channels/registry";
import { parseMetaWebhookMessages, parseWhatsAppWebhookMessages, verifyMetaSignature } from "./channels/meta";
import { exchangeCodeForUserToken, exchangeForLongLivedUserToken, listManagedPages } from "./channels/metaOauth";
import { updateChannelBinding } from "./admin/repository";
import { getPlatformSettings } from "./platformSettings";
import { CONSOLE_HTML } from "./client/consoleHtml";
import { setAlertChatId } from "./client/repository";
import { clientApp } from "./client/routes";
import { runColdLeadSweep } from "./coldLeads";
import { crmTick } from "./crm/tick";
import { enqueueDateFlows } from "./crm/triggers";
import { runDailyReportSweep } from "./dailyReport";
import { runAutoResumeSweep } from "./handoffAutoResume";
import { describeImage, transcribeVoice } from "./media";
import { runNoShowSweep } from "./noShowSweep";
import { runTournamentDeadlineSweep } from "./padelDeadlineSweep";
import { runPaymentReminderSweep } from "./padelPaymentReminderSweep";
import { padelScreenApp } from "./padelScreen";
import { PADEL_POSTER_HTML } from "./padelPosterHtml";
import { PADEL_SCREEN_HTML } from "./padelScreenHtml";
import { PADEL_VICTORIAS_HTML } from "./padelVictoriesHtml";
import { answerTelegramCallback, downloadTelegramFile, extractIncomingMessage, sendTelegramMessage } from "./telegram";
import { getChannelExternalId, getTenantSettings, resolveTenant, resolveTenantByRouteKey } from "./tenants";
import { logUsage } from "./usage";
import { verifyOAuthState } from "./session";
import { WIDGET_JS, widgetApp } from "./widget";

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

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

// Etapa 10 (Fase A): callback público de OAuth de Google — Google redirige
// el navegador aquí directo (sin nuestro Bearer token), con el state firmado.
app.get("/oauth/google/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const error = c.req.query("error");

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
    return c.html("<p>Calendario conectado correctamente. Puedes cerrar esta pestaña y volver al panel.</p>");
  } catch (err) {
    return c.html(`<p>Error al conectar el calendario: ${escapeHtml((err as Error).message)}</p>`, 500);
  }
});

// Agencia (conectores Facebook/Instagram, autoservicio real): callback
// público del "Conectar con Facebook" — Meta redirige el navegador aquí
// directo (sin nuestro Bearer token), con el state firmado, igual que el
// callback de Google Calendar arriba. Detecta automáticamente la Página
// (la primera, si administra varias) y su Instagram vinculado, sin que el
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

    // v1: el caso común es un negocio con una sola Página — se conecta esa
    // automáticamente en vez de pedir que elija, para que sea un solo paso.
    const page = pages[0];
    await updateChannelBinding(c.env.DB, tenantId, "facebook", page.pageAccessToken, page.pageId);
    await getChannelProvider("facebook")?.registerWebhook?.(origin, page.pageAccessToken, "");

    let summary = `Página "${page.pageName}" conectada a Facebook Messenger.`;
    if (page.instagramBusinessAccountId) {
      await updateChannelBinding(c.env.DB, tenantId, "instagram", page.pageAccessToken, page.instagramBusinessAccountId);
      await getChannelProvider("instagram")?.registerWebhook?.(origin, page.pageAccessToken, "");
      summary += " Tu Instagram vinculado también quedó conectado.";
    }
    if (pages.length > 1) {
      summary += ` (Administras ${pages.length} Páginas — se conectó "${page.pageName}" por ser la primera; avísale a Oscar si necesitas otra.)`;
    }

    return c.html(`<p>${escapeHtml(summary)} Puedes cerrar esta pestaña y volver al panel.</p>`);
  } catch (err) {
    return c.html(`<p>Error al conectar Facebook/Instagram: ${escapeHtml((err as Error).message)}</p>`, 500);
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
  let userText: string;
  if (incoming.text) {
    userText = incoming.text;
  } else if (incoming.voice) {
    try {
      const audio = await downloadTelegramFile(botToken, incoming.voice.fileId);
      const transcription = await transcribeVoice(c.env.OPENAI_API_KEY, audio, incoming.voice.mimeType);
      userText = transcription.text;
      await logUsage(c.env.DB, {
        tenantId,
        channel: "telegram",
        model: "whisper-1",
        usage: { promptTokens: 0, completionTokens: 0 },
        audioSeconds: transcription.durationSeconds,
      });
    } catch {
      await sendTelegramMessage(botToken, incoming.chatId, "No pude escuchar tu nota de voz, ¿me la puedes escribir?");
      return c.text("ok");
    }
  } else if (incoming.photo) {
    try {
      const image = await downloadTelegramFile(botToken, incoming.photo.fileId);
      const vision = await describeImage(c.env.OPENAI_API_KEY, image, "image/jpeg");
      await logUsage(c.env.DB, {
        tenantId,
        channel: "telegram",
        model: "gpt-4o-mini",
        usage: { promptTokens: vision.promptTokens, completionTokens: vision.completionTokens },
      });
      // Sin este encabezado, el modelo ve la descripción como si el cliente
      // la hubiera escrito literalmente — en el siguiente turno se confunde
      // y cree que le están "describiendo una imagen" en vez de que envió una foto.
      userText = `[El cliente envió una imagen] ${vision.description}`;
    } catch {
      await sendTelegramMessage(botToken, incoming.chatId, "No pude ver tu imagen, ¿me puedes contar qué es?");
      return c.text("ok");
    }
  } else {
    return c.text("ok");
  }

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

  const body = JSON.parse(rawBody) as { object?: string };
  // Backlog de Agencia (WhatsApp): mismo webhook compartido que Facebook/
  // Instagram (misma firma, mismo App de Meta) — solo cambia la forma del
  // payload según el "object" que Meta manda (confirmado contra la
  // documentación real: "whatsapp_business_account" vs "page"/"instagram").
  let channel: string | null = null;
  let messages: { routeKeyValue: string; senderId: string; text: string; payload?: string; profileName?: string }[] = [];
  if (body.object === "instagram" || body.object === "page") {
    channel = body.object === "instagram" ? "instagram" : "facebook";
    messages = parseMetaWebhookMessages(body, body.object).map((m) => ({ routeKeyValue: m.pageId, senderId: m.senderId, text: m.text, payload: m.payload }));
  } else if (body.object === "whatsapp_business_account") {
    channel = "whatsapp";
    messages = parseWhatsAppWebhookMessages(body).map((m) => ({
      routeKeyValue: m.phoneNumberId,
      senderId: m.senderId,
      text: m.text,
      payload: m.payload,
      profileName: m.profileName,
    }));
  }
  if (!channel) return c.text("ok");

  for (const msg of messages) {
    const resolved = await resolveTenantByRouteKey(c.env.DB, channel, msg.routeKeyValue);
    if (!resolved) continue; // Page/cuenta no vinculada a ningún tenant — se ignora en silencio.
    const { tenantId, verticalId } = resolved;
    const externalId = await getChannelExternalId(c.env.DB, tenantId, channel);
    if (!externalId) continue;

    const chatId = msg.senderId;
    const conversationKey = `${tenantId}:${channel}:${chatId}`;
    const stub = c.env.AGENT.get(c.env.AGENT.idFromName(conversationKey));
    const agentRes = await stub.fetch("https://agent/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tenantId, channel, chatId, userText: msg.text, verticalId, payload: msg.payload, profileName: msg.profileName }),
    });
    const { replyText } = await agentRes.json<{ replyText: string | null }>();
    if (replyText) {
      // Mismo criterio best-effort que el webhook de Telegram (ver arriba)
      // — bug real encontrado probando WhatsApp con un token inválido: sin
      // este try/catch, un envío rechazado por Meta tumbaba TODO el
      // webhook con 500 (y potencialmente los demás mensajes del batch).
      try {
        await getChannelProvider(channel)?.sendMessage(externalId, chatId, replyText);
      } catch (err) {
        console.error(`No se pudo enviar la respuesta por ${channel}:`, err);
      }
    }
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
    ctx.waitUntil(enqueueDateFlows(env.DB));
    ctx.waitUntil(runNoShowSweep(env.DB));
    ctx.waitUntil(runDailyReportSweep(env.DB));
    ctx.waitUntil(runColdLeadSweep(env.DB));
    ctx.waitUntil(runAutoResumeSweep(env.DB));
    ctx.waitUntil(runTournamentDeadlineSweep(env.DB));
    ctx.waitUntil(runPaymentReminderSweep(env.DB));
  },
};
