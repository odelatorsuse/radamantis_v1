import { setConnectionProblem } from "./channels/connections";
import { ACCOUNT_ERRORS, OPTED_OUT_ERROR } from "./channels/graph";
import { parseMetaWebhookMessages, type IncomingMedia } from "./channels/meta";
import { getChannelProvider } from "./channels/registry";
import { parseWhatsAppWebhook, type WhatsAppPreference, type WhatsAppReceipt, type WhatsAppWebhook } from "./channels/whatsappApi";
import { getContactByRef, linkAltId, resolveChatId, updateContact } from "./crm/contacts";
import { applyTemplateUpdate } from "./crm/templates";
import { createHandoff, isPaused } from "./handoff";
import { mediaToText, UNREADABLE_REPLY } from "./mediaText";
import { appendMessage } from "./messages";
import { getChannelExternalId, resolveTenantByRouteKey } from "./tenants";
import { sendAlertToOwner } from "./vigilante";

interface Env {
  DB: D1Database;
  AGENT: DurableObjectNamespace;
  OPENAI_API_KEY: string;
}

interface Incoming {
  routeKey: string;
  senderId: string;
  altId?: string;
  text: string;
  payload?: string;
  profileName?: string;
  messageId?: string;
  media?: IncomingMedia;
}

// Avisos de Meta (Messenger, Instagram y WhatsApp) con la firma ya
// verificada. Cada aviso se atiende por separado; si alguno falla se lanza al
// final, para que Meta reintente solo lo que quedó pendiente.
export async function handleMetaWebhook(env: Env, body: { object?: string }): Promise<void> {
  const jobs: { id?: string; run: () => Promise<unknown> }[] = [];
  if (body.object === "page" || body.object === "instagram") {
    const channel = body.object === "page" ? "facebook" : "instagram";
    for (const m of parseMetaWebhookMessages(body, body.object)) {
      jobs.push({ id: m.messageId, run: () => handleMessage(env, channel, { ...m, routeKey: m.pageId }) });
    }
  } else if (body.object === "whatsapp_business_account") {
    const parsed = parseWhatsAppWebhook(body);
    for (const m of parsed.messages) jobs.push({ id: m.messageId, run: () => handleMessage(env, "whatsapp", { ...m, routeKey: m.phoneNumberId }) });
    for (const e of parsed.echoes) jobs.push({ id: e.messageId, run: () => handleEcho(env.DB, e) });
    for (const r of parsed.receipts) jobs.push({ run: () => handleReceipt(env.DB, r) });
    for (const p of parsed.preferences) jobs.push({ run: () => handlePreference(env.DB, p) });
    for (const t of parsed.templates) jobs.push({ run: () => applyTemplateUpdate(env.DB, t) });
    for (const a of parsed.accounts) jobs.push({ run: () => handleAccountEvent(env.DB, a) });
  }

  let failure: unknown;
  for (const job of jobs) {
    if (job.id && !(await claim(env.DB, job.id))) continue;
    try {
      await job.run();
    } catch (err) {
      failure = err;
      if (job.id) await env.DB.prepare("DELETE FROM webhook_events WHERE id = ?").bind(job.id).run();
    }
  }
  if (failure) throw failure;
}

async function claim(db: D1Database, id: string): Promise<boolean> {
  const res = await db.prepare("INSERT OR IGNORE INTO webhook_events (id) VALUES (?)").bind(id).run();
  return res.meta.changes > 0;
}

export async function cleanWebhookEvents(db: D1Database): Promise<void> {
  await db.prepare("DELETE FROM webhook_events WHERE created_at < datetime('now', '-3 days')").run();
}

// También la usa WhatsApp por QR (src/whatsappQr.ts).
export async function handleMessage(env: Env, channel: string, msg: Incoming): Promise<void> {
  const resolved = await resolveTenantByRouteKey(env.DB, channel, msg.routeKey);
  if (!resolved) return; // Cuenta no vinculada a ningún negocio.
  const { tenantId, verticalId } = resolved;
  const provider = getChannelProvider(channel);
  const externalId = await getChannelExternalId(env.DB, tenantId, channel);
  if (!provider || !externalId) return;

  const chatId = await resolveChatId(env.DB, tenantId, channel, msg.senderId, msg.altId);
  // La respuesta ya quedó guardada; si no sale, no se pierde la conversación.
  const reply = async (text: string) => {
    try {
      await provider.sendMessage(externalId, chatId, text);
    } catch (err) {
      console.error(`No se pudo enviar la respuesta por ${channel}:`, err);
    }
  };

  let userText = msg.text;
  const { media } = msg;
  if (media && provider.fetchMedia) {
    const read = await mediaToText(env, { tenantId, channel }, media.kind, () => provider.fetchMedia!(externalId, media.ref));
    if (!read && !userText) return reply(UNREADABLE_REPLY[media.kind]);
    userText = [read, userText].filter(Boolean).join("\n");
  }
  if (!userText) return;

  const stub = env.AGENT.get(env.AGENT.idFromName(`${tenantId}:${channel}:${chatId}`));
  const res = await stub.fetch("https://agent/reply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tenantId, channel, chatId, userText, verticalId, payload: msg.payload, profileName: msg.profileName }),
  });
  const { replyText } = await res.json<{ replyText: string | null }>();
  // Se guarda la segunda llave cuando la ficha ya existe.
  if (msg.altId && msg.altId !== chatId) await linkAltId(env.DB, tenantId, channel, chatId, msg.altId);
  if (replyText) await reply(replyText);
}

// Alguien del negocio contestó desde su teléfono: se guarda en la bandeja y
// el asistente se calla, igual que al contestar desde la consola.
async function handleEcho(db: D1Database, echo: WhatsAppWebhook["echoes"][number]): Promise<void> {
  const resolved = await resolveTenantByRouteKey(db, "whatsapp", echo.phoneNumberId);
  if (!resolved) return;
  const { tenantId } = resolved;
  const ref = { tenantId, channel: "whatsapp", chatId: await resolveChatId(db, tenantId, "whatsapp", echo.chatId) };
  await appendMessage(db, ref, { role: "assistant", content: echo.text, sentBy: "human" });
  if (!(await isPaused(db, ref))) await createHandoff(db, ref, "Contestaste desde tu teléfono");
}

// WhatsApp acepta el envío y avisa después si llegó, se leyó o falló.
async function handleReceipt(db: D1Database, r: WhatsAppReceipt): Promise<void> {
  const resolved = await resolveTenantByRouteKey(db, "whatsapp", r.phoneNumberId);
  if (!resolved) return;
  const { tenantId } = resolved;
  if (r.recipientId && r.recipientAltId) await linkAltId(db, tenantId, "whatsapp", r.recipientId, r.recipientAltId);

  if (r.status !== "failed") {
    if (r.status === "delivered" || r.status === "read") {
      // Pueden llegar desordenados: «leído» no regresa a «entregado».
      await db
        .prepare("UPDATE broadcast_recipients SET receipt = ? WHERE message_id = ? AND receipt IS NOT 'read' AND broadcast_id IN (SELECT id FROM broadcasts WHERE tenant_id = ?)")
        .bind(r.status, r.messageId, tenantId)
        .run();
    }
    return;
  }

  const detail = r.errorText ?? "WhatsApp no entregó el mensaje";
  await db.batch([
    db
      .prepare("UPDATE broadcast_recipients SET status = 'fallido', detail = ? WHERE message_id = ? AND broadcast_id IN (SELECT id FROM broadcasts WHERE tenant_id = ?)")
      .bind(detail, r.messageId, tenantId),
    db
      .prepare("UPDATE appointment_reminders SET status = 'fallido', detail = ? WHERE message_id = ? AND appointment_id IN (SELECT id FROM appointments WHERE tenant_id = ?)")
      .bind(detail, r.messageId, tenantId),
  ]);
  const recipient = r.recipientId ?? r.recipientAltId;
  if (r.errorCode === OPTED_OUT_ERROR && recipient) {
    return handlePreference(db, { phoneNumberId: r.phoneNumberId, senderId: recipient, altId: r.recipientAltId, optedOut: true });
  }
  if (r.errorCode !== undefined && ACCOUNT_ERRORS.has(r.errorCode)) await reportProblem(db, tenantId, detail);
}

// La persona usó «Dejar de recibir ofertas» dentro de WhatsApp.
async function handlePreference(db: D1Database, p: WhatsAppPreference): Promise<void> {
  const resolved = await resolveTenantByRouteKey(db, "whatsapp", p.phoneNumberId);
  if (!resolved) return;
  const { tenantId } = resolved;
  const chatId = await resolveChatId(db, tenantId, "whatsapp", p.senderId, p.altId);
  const contact = await getContactByRef(db, { tenantId, channel: "whatsapp", chatId });
  if (contact) await updateContact(db, tenantId, contact.id, p.optedOut ? { optedOut: true } : { optIn: "whatsapp" });
}

const ACCOUNT_EVENTS: Record<string, string> = {
  DISABLED_UPDATE: "Meta desactivó tu cuenta de WhatsApp. Revisa el motivo en WhatsApp Manager",
  ACCOUNT_RESTRICTION: "Meta restringió tu cuenta de WhatsApp. Revisa el motivo en WhatsApp Manager",
  ACCOUNT_VIOLATION: "Meta detectó un incumplimiento de sus políticas en tu cuenta. Revisa WhatsApp Manager",
  ACCOUNT_DELETED: "La cuenta de WhatsApp se eliminó. Vuelve a conectarla",
  PARTNER_REMOVED: "Se quitó el permiso de esta app en tu cuenta de WhatsApp. Vuelve a conectarla",
  PARTNER_APP_UNINSTALLED: "Se quitó el permiso de esta app en tu cuenta de WhatsApp. Vuelve a conectarla",
};

async function handleAccountEvent(db: D1Database, { wabaId, event }: WhatsAppWebhook["accounts"][number]): Promise<void> {
  const problem = ACCOUNT_EVENTS[event];
  if (!problem || !/^\d+$/.test(wabaId)) return;
  const { results } = await db.prepare("SELECT tenant_id FROM channel_bindings WHERE channel = 'whatsapp' AND external_id LIKE ?").bind(`%|${wabaId}`).all<{ tenant_id: string }>();
  for (const row of results) await reportProblem(db, row.tenant_id, problem);
}

async function reportProblem(db: D1Database, tenantId: string, problem: string): Promise<void> {
  const row = await db.prepare("SELECT last_error FROM channel_bindings WHERE tenant_id = ? AND channel = 'whatsapp'").bind(tenantId).first<{ last_error: string | null }>();
  if (!row || row.last_error === problem) return; // Una difusión fallaría cien veces por lo mismo.
  await setConnectionProblem(db, tenantId, "whatsapp", problem);
  await sendAlertToOwner(db, tenantId, `WhatsApp necesita tu atención: ${problem}.`);
}
