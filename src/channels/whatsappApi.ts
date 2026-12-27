import { graph, graphErrorText, kapsoKeyOf } from "./graph";
import { getKapsoNumber, kapsoMediaUrl } from "./kapso";
import type { IncomingMedia } from "./meta";
import type { ChannelButton, ChannelStatus, ChannelTemplate, SendReceipt, WebhookRegistrationResult } from "./provider";

// WhatsApp Cloud API. Comparte con Messenger e Instagram la App de Meta y la
// firma del webhook; cambian el endpoint de envío y la forma del payload.

// Identificador de usuario por negocio (BSUID): "MX.1349…". Sustituye al
// teléfono cuando la persona usa nombre de usuario.
export const isBusinessScopedId = (id: string): boolean => /^[A-Z]{2}\.(ENT\.)?[A-Za-z0-9]{1,128}$/.test(id);

const recipient = (id: string) => (isBusinessScopedId(id) ? { recipient: id } : { to: id });

async function post(phoneNumberId: string, accessToken: string, payload: Record<string, unknown>): Promise<SendReceipt> {
  const data = await graph<{ messages?: { id?: string }[] }>(`/${phoneNumberId}/messages`, accessToken, {
    method: "POST",
    body: { messaging_product: "whatsapp", ...payload },
  });
  return { id: data.messages?.[0]?.id };
}

export const sendWhatsAppMessage = (phoneNumberId: string, accessToken: string, to: string, text: string): Promise<SendReceipt> =>
  post(phoneNumberId, accessToken, { ...recipient(to), type: "text", text: { body: text } });

export const sendWhatsAppPhoto = (phoneNumberId: string, accessToken: string, to: string, photoUrl: string, caption?: string): Promise<SendReceipt> =>
  post(phoneNumberId, accessToken, { ...recipient(to), type: "image", image: { link: photoUrl, ...(caption ? { caption } : {}) } });

// WhatsApp admite hasta 3 botones; con más opciones se usa su lista (máx. 10).
export function sendWhatsAppButtons(phoneNumberId: string, accessToken: string, to: string, text: string, buttons: ChannelButton[]): Promise<SendReceipt> {
  const interactive =
    buttons.length <= 3
      ? {
          type: "button",
          body: { text },
          action: { buttons: buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })) },
        }
      : {
          type: "list",
          body: { text },
          action: { button: "Ver opciones", sections: [{ title: "Opciones", rows: buttons.slice(0, 10).map((b) => ({ id: b.id, title: b.title.slice(0, 24) })) }] },
        };
  return post(phoneNumberId, accessToken, { ...recipient(to), type: "interactive", interactive });
}

export function sendWhatsAppTemplate(phoneNumberId: string, accessToken: string, to: string, template: ChannelTemplate): Promise<SendReceipt> {
  const components = [
    ...(template.params.length ? [{ type: "body", parameters: template.params.map((text) => ({ type: "text", text })) }] : []),
    ...(template.buttonPayloads ?? []).map((payload, i) => ({ type: "button", sub_type: "quick_reply", index: String(i), parameters: [{ type: "payload", payload }] })),
  ];
  return post(phoneNumberId, accessToken, {
    ...recipient(to),
    type: "template",
    template: { name: template.name, language: { code: template.language }, ...(components.length ? { components } : {}) },
  });
}

export async function fetchWhatsAppMedia(phoneNumberId: string, accessToken: string, mediaId: string): Promise<{ data: ArrayBuffer; mimeType: string }> {
  if (kapsoKeyOf(accessToken)) {
    const { url, mimeType } = await kapsoMediaUrl(accessToken, phoneNumberId, mediaId);
    const file = await fetch(url);
    if (!file.ok) throw new Error(`Kapso no entregó el archivo: ${file.status}`);
    return { data: await file.arrayBuffer(), mimeType: mimeType ?? "application/octet-stream" };
  }
  const media = await graph<{ url: string; mime_type?: string }>(`/${encodeURIComponent(mediaId)}`, accessToken);
  const res = await fetch(media.url, { headers: { Authorization: `Bearer ${accessToken}`, "User-Agent": "radamantis" } });
  if (!res.ok) throw new Error(`WhatsApp no entregó el archivo: ${res.status}`);
  return { data: await res.arrayBuffer(), mimeType: media.mime_type ?? "application/octet-stream" };
}

// --- Plantillas ----------------------------------------------------------

export interface GraphTemplate {
  name: string;
  language: string;
  category: string;
  status: string;
  rejected_reason?: string;
  components?: { type: string; format?: string; text?: string; buttons?: { type?: string; text?: string; url?: string }[] }[];
}

export async function fetchWhatsAppTemplates(wabaId: string, accessToken: string): Promise<GraphTemplate[]> {
  const all: GraphTemplate[] = [];
  let after = "";
  for (let page = 0; page < 10; page += 1) {
    const data = await graph<{ data: GraphTemplate[]; paging?: { next?: string; cursors?: { after?: string } } }>(
      `/${wabaId}/message_templates?fields=name,language,category,status,rejected_reason,components&limit=100${after}`,
      accessToken,
    );
    all.push(...data.data);
    if (!data.paging?.next || !data.paging.cursors?.after) break;
    after = `&after=${encodeURIComponent(data.paging.cursors.after)}`;
  }
  return all;
}

export const createWhatsAppTemplate = (
  wabaId: string,
  accessToken: string,
  template: { name: string; language: string; category: string; components: unknown[] },
): Promise<{ id: string; status?: string; category?: string }> =>
  graph(`/${wabaId}/message_templates`, accessToken, { method: "POST", body: { ...template, allow_category_change: true } });

export const deleteWhatsAppTemplate = (wabaId: string, accessToken: string, name: string): Promise<unknown> =>
  graph(`/${wabaId}/message_templates?name=${encodeURIComponent(name)}`, accessToken, { method: "DELETE" });

// --- Conexión de la cuenta -----------------------------------------------

export interface PhoneNumber {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  status?: string;
  platform_type?: string;
  // El número sigue vivo en la app WhatsApp Business del teléfono.
  is_on_biz_app?: boolean;
}

const PHONE_FIELDS = "id,display_phone_number,verified_name,quality_rating,status,platform_type,is_on_biz_app";

export const phoneLabel = (p: PhoneNumber): string | null => [p.verified_name, p.display_phone_number].filter(Boolean).join(" · ") || null;

export const getPhoneNumber = (phoneNumberId: string, accessToken: string): Promise<PhoneNumber> => graph(`/${encodeURIComponent(phoneNumberId)}?fields=${PHONE_FIELDS}`, accessToken);

export const listPhoneNumbers = async (wabaId: string, accessToken: string): Promise<PhoneNumber[]> =>
  (await graph<{ data: PhoneNumber[] }>(`/${encodeURIComponent(wabaId)}/phone_numbers?fields=${PHONE_FIELDS}`, accessToken)).data;

// El código de Embedded Signup vence en segundos y sirve una sola vez.
export async function exchangeSignupCode(appId: string, appSecret: string, code: string): Promise<string> {
  const params = new URLSearchParams({ client_id: appId, client_secret: appSecret, code });
  return (await graph<{ access_token: string }>(`/oauth/access_token?${params}`, null)).access_token;
}

// La configuración de Embedded Signup que Meta ofrece como plantilla entrega
// un token que vence a los 60 días. Con ese mismo token se pide a Meta uno del
// usuario del sistema del cliente sin la marca de 60 días, que no vence. Si
// Meta lo rechaza, se sigue con el original y quien llama avisa.
export async function requestPermanentSignupToken(appSecret: string, token: string): Promise<string | null> {
  try {
    const { client_business_id: businessId } = await graph<{ client_business_id?: string }>("/me?fields=client_business_id", token);
    if (!businessId) return null;
    const proof = await appSecretProof(appSecret, token);
    const { access_token } = await graph<{ access_token?: string }>(
      `/${encodeURIComponent(businessId)}/system_user_access_tokens?appsecret_proof=${proof}`,
      token,
      { method: "POST" },
    );
    return access_token ?? null;
  } catch (err) {
    console.error("Meta no dio un token permanente de WhatsApp:", (err as Error).message);
    return null;
  }
}

// appsecret_proof: HMAC-SHA256 del token con el App Secret, en hexadecimal.
export async function appSecretProof(appSecret: string, token: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(token));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Qué cuentas de WhatsApp autorizó el dueño, por si la ventana de Meta no
// alcanzó a informarlo.
export async function listAuthorizedWabas(appId: string, appSecret: string, userToken: string): Promise<string[]> {
  const { data } = await graph<{ data: { granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(
    `/debug_token?input_token=${encodeURIComponent(userToken)}`,
    `${appId}|${appSecret}`,
  );
  return data.granular_scopes?.find((s) => s.scope === "whatsapp_business_management")?.target_ids ?? [];
}

export const registerPhoneNumber = (phoneNumberId: string, accessToken: string, pin: string): Promise<unknown> =>
  graph(`/${phoneNumberId}/register`, accessToken, { method: "POST", body: { messaging_product: "whatsapp", pin } });

// Meta exige pedir contactos e historial dentro de las 24 h siguientes a
// conectar un número que sigue en la app; si no, hay que repetir el registro.
export async function requestAppSync(phoneNumberId: string, accessToken: string): Promise<void> {
  for (const sync_type of ["smb_app_state_sync", "history"]) {
    try {
      await graph(`/${phoneNumberId}/smb_app_data`, accessToken, { method: "POST", body: { messaging_product: "whatsapp", sync_type } });
    } catch (err) {
      console.error(`WhatsApp no aceptó sincronizar ${sync_type}:`, (err as Error).message);
    }
  }
}

export async function subscribeWabaToApp(wabaId: string, accessToken: string): Promise<WebhookRegistrationResult> {
  try {
    const { success } = await graph<{ success?: boolean }>(`/${wabaId}/subscribed_apps`, accessToken, { method: "POST" });
    return success ? { ok: true } : { ok: false, error: "Meta no aceptó la suscripción" };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export const unsubscribeWaba = (wabaId: string, accessToken: string): Promise<unknown> => graph(`/${wabaId}/subscribed_apps`, accessToken, { method: "DELETE" });

const QUALITY: Record<string, string> = { GREEN: "alta", YELLOW: "media", RED: "baja" };

export async function checkWhatsAppStatus(phoneNumberId: string, accessToken: string): Promise<ChannelStatus> {
  const kapsoKey = kapsoKeyOf(accessToken);
  const phone = kapsoKey ? await getKapsoNumber(kapsoKey, phoneNumberId) : await getPhoneNumber(phoneNumberId, accessToken);
  const quality = QUALITY[phone.quality_rating ?? ""];
  const connected = !phone.status || phone.status === "CONNECTED";
  return {
    ok: connected,
    label: phoneLabel(phone) ?? undefined,
    details: quality ? [`Calidad del número según WhatsApp: ${quality}`] : [],
    ...(connected ? {} : { problem: `WhatsApp reporta el número como ${phone.status}` }),
  };
}

// --- Webhook -------------------------------------------------------------

export interface WhatsAppIncomingMessage {
  phoneNumberId: string;
  // Teléfono si WhatsApp lo comparte; si no, el BSUID.
  senderId: string;
  altId?: string;
  text: string;
  payload?: string;
  profileName?: string;
  messageId?: string;
  media?: IncomingMedia;
}

export interface WhatsAppReceipt {
  phoneNumberId: string;
  messageId: string;
  status: string;
  recipientId?: string;
  recipientAltId?: string;
  errorCode?: number;
  errorText?: string;
}

export interface WhatsAppPreference {
  phoneNumberId: string;
  senderId: string;
  altId?: string;
  optedOut: boolean;
}

export interface WhatsAppTemplateUpdate {
  wabaId: string;
  name: string;
  language: string;
  status?: string;
  reason?: string | null;
  category?: string;
}

export interface WhatsAppWebhook {
  messages: WhatsAppIncomingMessage[];
  // El negocio contestó desde su teléfono (número compartido con la app).
  echoes: { phoneNumberId: string; chatId: string; text: string; messageId?: string }[];
  receipts: WhatsAppReceipt[];
  preferences: WhatsAppPreference[];
  templates: WhatsAppTemplateUpdate[];
  accounts: { wabaId: string; event: string }[];
}

interface RawMessage {
  id?: string;
  from?: string;
  from_user_id?: string;
  to?: string;
  to_user_id?: string;
  type?: string;
  text?: { body?: string };
  interactive?: { button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
  // Botón de respuesta rápida de una plantilla.
  button?: { text?: string; payload?: string };
  audio?: { id?: string };
  image?: { id?: string; caption?: string };
}

interface RawValue {
  metadata?: { phone_number_id?: string };
  contacts?: { wa_id?: string; user_id?: string; profile?: { name?: string } }[];
  messages?: RawMessage[];
  message_echoes?: RawMessage[];
  statuses?: { id?: string; status?: string; recipient_id?: string; recipient_user_id?: string; errors?: { code?: number; title?: string; error_data?: { details?: string } }[] }[];
  user_preferences?: { wa_id?: string; user_id?: string; category?: string; value?: string }[];
  event?: string;
  message_template_name?: string;
  message_template_language?: string;
  message_template_category?: string;
  new_category?: string;
  reason?: string | null;
}

// Lo que no se puede leer se anuncia, para que el negocio sepa que llegó.
const UNREADABLE: Record<string, string> = {
  video: "[El cliente envió un video que no se puede ver aquí]",
  document: "[El cliente envió un documento que no se puede ver aquí]",
  location: "[El cliente envió su ubicación]",
  contacts: "[El cliente envió un contacto]",
};

function readContent(msg: RawMessage): Pick<WhatsAppIncomingMessage, "text" | "payload" | "media"> | null {
  const reply = msg.interactive?.button_reply ?? msg.interactive?.list_reply;
  if (msg.type === "text" && msg.text?.body) return { text: msg.text.body };
  if (msg.type === "interactive" && reply) return { text: reply.title, payload: reply.id };
  if (msg.type === "button" && msg.button?.text) {
    // Sin payload propio, WhatsApp repite el texto del botón.
    const own = msg.button.payload && msg.button.payload !== msg.button.text;
    return { text: msg.button.text, ...(own ? { payload: msg.button.payload } : {}) };
  }
  if (msg.type === "audio" && msg.audio?.id) return { text: "", media: { kind: "voice", ref: msg.audio.id } };
  if (msg.type === "image" && msg.image?.id) return { text: msg.image.caption ?? "", media: { kind: "image", ref: msg.image.id } };
  return UNREADABLE[msg.type ?? ""] ? { text: UNREADABLE[msg.type!] } : null;
}

export function parseWhatsAppWebhook(body: unknown): WhatsAppWebhook {
  const out: WhatsAppWebhook = { messages: [], echoes: [], receipts: [], preferences: [], templates: [], accounts: [] };
  const parsed = body as { object?: string; entry?: { id?: string; changes?: { field?: string; value?: RawValue }[] }[] };
  if (parsed.object !== "whatsapp_business_account") return out;

  for (const entry of parsed.entry ?? []) {
    for (const { field, value } of entry.changes ?? []) {
      if (!value) continue;
      if (value.message_template_name && entry.id) {
        out.templates.push({
          wabaId: entry.id,
          name: value.message_template_name,
          language: value.message_template_language ?? "",
          ...(field === "message_template_status_update" && value.event ? { status: value.event, reason: value.reason ?? null } : {}),
          ...(value.new_category || value.message_template_category ? { category: value.new_category ?? value.message_template_category } : {}),
        });
        continue;
      }
      if (field === "account_update" && value.event && entry.id) {
        out.accounts.push({ wabaId: entry.id, event: value.event });
        continue;
      }
      const phoneNumberId = value.metadata?.phone_number_id;
      if (!phoneNumberId) continue;

      for (const msg of value.messages ?? []) {
        const senderId = msg.from ?? msg.from_user_id;
        const content = senderId ? readContent(msg) : null;
        if (!senderId || !content) continue;
        const contact = value.contacts?.find((p) => (msg.from && p.wa_id === msg.from) || (msg.from_user_id && p.user_id === msg.from_user_id));
        const altId = msg.from_user_id ?? contact?.user_id;
        out.messages.push({
          phoneNumberId,
          senderId,
          ...(altId ? { altId } : {}),
          ...(contact?.profile?.name ? { profileName: contact.profile.name } : {}),
          ...(msg.id ? { messageId: msg.id } : {}),
          ...content,
        });
      }
      for (const msg of value.message_echoes ?? []) {
        const chatId = msg.to ?? msg.to_user_id;
        const content = chatId ? readContent(msg) : null;
        if (!chatId || !content) continue;
        out.echoes.push({ phoneNumberId, chatId, text: content.text || "[Enviaste un archivo desde tu teléfono]", ...(msg.id ? { messageId: msg.id } : {}) });
      }
      for (const s of value.statuses ?? []) {
        if (!s.id || !s.status) continue;
        const err = s.errors?.[0];
        out.receipts.push({
          phoneNumberId,
          messageId: s.id,
          status: s.status,
          ...(s.recipient_id ? { recipientId: s.recipient_id } : {}),
          ...(s.recipient_user_id ? { recipientAltId: s.recipient_user_id } : {}),
          ...(err ? { errorCode: err.code, errorText: graphErrorText(err.code, err.error_data?.details ?? err.title ?? "WhatsApp no entregó el mensaje") } : {}),
        });
      }
      for (const p of value.user_preferences ?? []) {
        const senderId = p.wa_id ?? p.user_id;
        if (!senderId || p.category !== "marketing_messages" || (p.value !== "stop" && p.value !== "resume")) continue;
        out.preferences.push({ phoneNumberId, senderId, ...(p.user_id ? { altId: p.user_id } : {}), optedOut: p.value === "stop" });
      }
    }
  }
  return out;
}
