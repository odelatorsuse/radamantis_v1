import { getChannelProvider } from "../channels/registry";
import { appendMessage, type MessageSender } from "../messages";
import { getChannelExternalId } from "../tenants";
import { fillVars, type VarContext } from "./vars";
import { parseSqlTime, type Contact, type OutMessage } from "./types";

// Canales donde Meta solo permite texto libre durante las 24 h siguientes al
// último mensaje del cliente. Fuera de eso: plantilla aprobada (solo existe
// en WhatsApp) o no se manda.
const WINDOWED_CHANNELS = new Set(["whatsapp", "facebook", "instagram"]);
const WINDOW_MS = 24 * 3600_000;

export function isWindowOpen(contact: Contact, now: Date = new Date()): boolean {
  if (!WINDOWED_CHANNELS.has(contact.channel)) return true;
  return contact.lastInboundAt !== null && now.getTime() - parseSqlTime(contact.lastInboundAt).getTime() < WINDOW_MS;
}

export type DeliveryResult = { ok: true } | { ok: false; reason: string; permanent: boolean };

// Texto que se guarda en el historial: incluye los botones para que el
// negocio y la IA sepan qué opciones vio el cliente.
export function transcriptOf(msg: OutMessage): string {
  return msg.buttons?.length ? `${msg.text}\n${msg.buttons.map((b) => `• ${b.title}`).join("\n")}` : msg.text;
}

// Único punto de salida del CRM para mensajes que inicia el negocio (flujos
// diferidos, difusiones, recordatorios). Nunca lanza: devuelve el motivo.
export async function deliver(
  db: D1Database,
  contact: Contact,
  msg: OutMessage,
  opts: { sentBy: MessageSender; marketing: boolean; vars: VarContext },
): Promise<DeliveryResult> {
  if (opts.marketing && contact.optedOutAt) return { ok: false, reason: "Pidió no recibir promociones", permanent: true };
  const provider = getChannelProvider(contact.channel);
  if (!provider || provider.synchronous) return { ok: false, reason: "El chat del sitio web no recibe mensajes iniciados por el negocio", permanent: true };
  const externalId = await getChannelExternalId(db, contact.tenantId, contact.channel);
  if (!externalId) return { ok: false, reason: `${provider.displayName} no está conectado`, permanent: true };

  try {
    let transcript = transcriptOf(msg);
    if (isWindowOpen(contact)) {
      if (msg.photoUrl && provider.sendPhoto) await provider.sendPhoto(externalId, contact.chatId, msg.photoUrl);
      await sendWithButtons(provider, externalId, contact.chatId, msg);
    } else if (msg.template && provider.sendTemplate) {
      const params = msg.template.params.map((p) => fillVars(p, opts.vars).replace(/\s+/g, " ").trim() || "-");
      await provider.sendTemplate(externalId, contact.chatId, { ...msg.template, params });
      transcript = `${msg.text}\n(enviado con la plantilla ${msg.template.name})`;
    } else {
      return { ok: false, reason: "Pasaron más de 24 h desde su último mensaje y no hay plantilla aprobada", permanent: true };
    }
    await appendMessage(
      db,
      { tenantId: contact.tenantId, channel: contact.channel, chatId: contact.chatId },
      { role: "assistant", content: transcript, sentBy: opts.sentBy },
    );
    return { ok: true };
  } catch (err) {
    const message = (err as Error).message;
    // Un corte de red llega como texto interno del runtime: al dueño no le dice nada.
    const network = /internal error|network|fetch failed/i.test(message);
    return { ok: false, reason: network ? "No hubo conexión con el canal" : message.slice(0, 300), permanent: false };
  }
}

export async function sendWithButtons(
  provider: NonNullable<ReturnType<typeof getChannelProvider>>,
  externalId: string,
  chatId: string,
  msg: OutMessage,
): Promise<void> {
  if (!msg.buttons?.length) await provider.sendMessage(externalId, chatId, msg.text);
  else if (provider.sendButtons) await provider.sendButtons(externalId, chatId, msg.text, msg.buttons);
  else await provider.sendMessage(externalId, chatId, numberedOptions(msg));
}

export function numberedOptions(msg: OutMessage): string {
  return msg.buttons?.length ? `${msg.text}\n\n${msg.buttons.map((b, i) => `${i + 1}. ${b.title}`).join("\n")}` : msg.text;
}
