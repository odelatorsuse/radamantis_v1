import { getChannelProvider } from "../channels/registry";
import { appendMessage, type MessageSender } from "../messages";
import { getChannelExternalId } from "../tenants";
import type { SendReceipt } from "../channels/provider";
import { findTemplateFor } from "./templates";
import { fillVars, type VarContext } from "./vars";
import { parseSqlTime, type Contact, type OutMessage } from "./types";

const HOUR_MS = 3600_000;

// Un canal desconocido (dado de baja del código) no bloquea por ventana: ya
// falla antes, al no tener proveedor.
export function isWindowOpen(contact: Contact, now: Date = new Date()): boolean {
  const policy = getChannelProvider(contact.channel)?.policy;
  if (!policy) return true;
  return contact.lastInboundAt !== null && now.getTime() - parseSqlTime(contact.lastInboundAt).getTime() < policy.windowHours * HOUR_MS;
}

export type DeliveryResult = { ok: true; messageId?: string } | { ok: false; reason: string; permanent: boolean };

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
    let receipt: SendReceipt | void;
    const open = isWindowOpen(contact);
    if (!open && opts.marketing && provider.policy?.marketingOptIn && !contact.optInAt) {
      return { ok: false, reason: "No ha dado permiso para recibir promociones", permanent: true };
    }
    const template = open || !provider.sendTemplate ? null : (msg.template ?? (msg.source ? await findTemplateFor(db, contact.tenantId, msg.source) : null));
    if (open) {
      if (msg.photoUrl && provider.sendPhoto) await provider.sendPhoto(externalId, contact.chatId, msg.photoUrl);
      receipt = await sendWithButtons(provider, externalId, contact.chatId, msg);
    } else if (template && provider.sendTemplate) {
      const params = template.params.map((p) => fillVars(p, opts.vars).replace(/\s+/g, " ").trim() || "-");
      // Los botones de la plantilla que coinciden con los del mensaje llevan
      // el mismo identificador: tocarlos sigue el flujo igual que en el chat.
      const payloads = (template.buttons ?? []).map((title, i) => msg.buttons?.find((b) => b.title === title)?.id ?? `t:${i}`);
      receipt = await provider.sendTemplate(externalId, contact.chatId, { name: template.name, language: template.language, params, buttonPayloads: payloads });
      transcript = `${transcript}\n(enviado con la plantilla ${template.name})`;
    } else {
      return { ok: false, reason: "Pasaron más de 24 h desde su último mensaje y no hay plantilla aprobada", permanent: true };
    }
    await appendMessage(
      db,
      { tenantId: contact.tenantId, channel: contact.channel, chatId: contact.chatId },
      { role: "assistant", content: transcript, sentBy: opts.sentBy },
    );
    return { ok: true, messageId: receipt?.id };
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
): Promise<SendReceipt | void> {
  if (!msg.buttons?.length) return provider.sendMessage(externalId, chatId, msg.text);
  if (provider.sendButtons) return provider.sendButtons(externalId, chatId, msg.text, msg.buttons);
  return provider.sendMessage(externalId, chatId, numberedOptions(msg));
}

export function numberedOptions(msg: OutMessage): string {
  return msg.buttons?.length ? `${msg.text}\n\n${msg.buttons.map((b, i) => `${i + 1}. ${b.title}`).join("\n")}` : msg.text;
}
