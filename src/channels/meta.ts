import type { ChannelButton, ChannelTemplate, WebhookRegistrationResult } from "./provider";

// Agencia (conectores Facebook Messenger + Instagram): Facebook Messenger e
// Instagram (modo clásico, vinculado a la misma Página) comparten TODA esta
// infraestructura de Meta — mismo Send API, misma forma de suscribir la
// Página, misma verificación de firma de webhook. Solo cambia el tipo de
// objeto del payload del webhook ("page" vs "instagram"), manejado en
// facebook.ts/instagram.ts e index.ts, no aquí.

const GRAPH_API_VERSION = "v21.0";

export async function sendMetaMessage(pageAccessToken: string, recipientId: string, text: string): Promise<void> {
  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/me/messages?access_token=${encodeURIComponent(pageAccessToken)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recipient: { id: recipientId }, message: { text } }),
  });
  if (!res.ok) {
    throw new Error(`Meta Send API falló: ${res.status} ${await res.text()}`);
  }
}

export async function sendMetaButtons(pageAccessToken: string, recipientId: string, text: string, buttons: ChannelButton[]): Promise<void> {
  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/me/messages?access_token=${encodeURIComponent(pageAccessToken)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      recipient: { id: recipientId },
      message: { text, quick_replies: buttons.map((b) => ({ content_type: "text", title: b.title.slice(0, 20), payload: b.id })) },
    }),
  });
  if (!res.ok) {
    throw new Error(`Meta Send API (botones) falló: ${res.status} ${await res.text()}`);
  }
}

// Agencia (Fase 2b: catálogo con fotos) — mismo Send API, un adjunto tipo
// "image" con una URL en vez de subir bytes (is_reusable evita que Meta
// vuelva a descargar la misma imagen si se manda varias veces).
export async function sendMetaPhoto(pageAccessToken: string, recipientId: string, photoUrl: string): Promise<void> {
  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/me/messages?access_token=${encodeURIComponent(pageAccessToken)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      recipient: { id: recipientId },
      message: { attachment: { type: "image", payload: { url: photoUrl, is_reusable: true } } },
    }),
  });
  if (!res.ok) {
    throw new Error(`Meta Send API (foto) falló: ${res.status} ${await res.text()}`);
  }
}

// Suscribe la Página al App de Meta para que sus eventos lleguen al webhook
// compartido — equivalente al setWebhook de Telegram, pero por Página en
// vez de por bot. subscribed_fields "messages" cubre tanto Messenger como
// Instagram en el modo clásico (Instagram vinculado a la Página).
export async function subscribePageToApp(pageAccessToken: string): Promise<WebhookRegistrationResult> {
  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/me/subscribed_apps?subscribed_fields=messages&access_token=${encodeURIComponent(pageAccessToken)}`;
  const res = await fetch(url, { method: "POST" });
  const data = (await res.json().catch(() => null)) as { success?: boolean; error?: { message?: string } } | null;
  if (!res.ok || !data?.success) {
    return { ok: false, error: data?.error?.message ?? `Meta respondió ${res.status}` };
  }
  return { ok: true };
}

// HMAC-SHA256 del body crudo con el App Secret — Meta firma cada POST con
// X-Hub-Signature-256 (prefijo "sha256="). Usa Web Crypto (mismo patrón que
// src/passwords.ts), sin dependencias externas.
export async function verifyMetaSignature(appSecret: string, rawBody: string, signatureHeader: string | undefined | null): Promise<boolean> {
  if (!signatureHeader?.startsWith("sha256=")) return false;
  const expectedHex = signatureHeader.slice("sha256=".length);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sigBuffer = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const actualHex = Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return actualHex === expectedHex;
}

// Backlog de Agencia (WhatsApp, "tan fácil como Telegram"): investigado
// contra la documentación real de Meta antes de construir (no adivinado) —
// el envío/recepción de WhatsApp Cloud API comparte la MISMA infraestructura
// de firma de webhook (HMAC-SHA256, X-Hub-Signature-256) y el mismo App de
// Meta que Messenger/Instagram, pero: (1) el Send API es un endpoint
// distinto (`/{phone_number_id}/messages`, no `/me/messages`), y (2) la
// autenticación es un token de "System User" del NEGOCIO de Oscar (no un
// token por-Página emitido vía OAuth por cliente) — un cliente le da acceso
// de Partner a Oscar sobre SU WhatsApp Business Account (WABA), y ese
// System User token sirve para mandar mensajes a nombre de CUALQUIER número
// que le haya dado acceso, sin importar de qué cliente sea.
export async function sendWhatsAppMessage(phoneNumberId: string, accessToken: string, toPhone: string, text: string): Promise<void> {
  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: toPhone, type: "text", text: { body: text } }),
  });
  if (!res.ok) {
    throw new Error(`WhatsApp Send API falló: ${res.status} ${await res.text()}`);
  }
}

async function postWhatsApp(phoneNumberId: string, accessToken: string, payload: Record<string, unknown>, what: string): Promise<void> {
  const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
  });
  if (!res.ok) {
    throw new Error(`WhatsApp Send API (${what}) falló: ${res.status} ${await res.text()}`);
  }
}

// WhatsApp admite hasta 3 botones; con más opciones se usa su lista (máx. 10).
export async function sendWhatsAppButtons(phoneNumberId: string, accessToken: string, toPhone: string, text: string, buttons: ChannelButton[]): Promise<void> {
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
  await postWhatsApp(phoneNumberId, accessToken, { to: toPhone, type: "interactive", interactive }, "botones");
}

export async function sendWhatsAppTemplate(phoneNumberId: string, accessToken: string, toPhone: string, template: ChannelTemplate): Promise<void> {
  await postWhatsApp(
    phoneNumberId,
    accessToken,
    {
      to: toPhone,
      type: "template",
      template: {
        name: template.name,
        language: { code: template.language },
        ...(template.params.length ? { components: [{ type: "body", parameters: template.params.map((text) => ({ type: "text", text })) }] } : {}),
      },
    },
    "plantilla",
  );
}

export interface WhatsAppTemplateInfo {
  name: string;
  language: string;
  category: string;
  body: string;
  paramCount: number;
}

// Solo las aprobadas y que podemos llenar: variables numeradas en el cuerpo y
// sin encabezado multimedia ni variables en encabezado o botones.
export async function listWhatsAppTemplates(wabaId: string, accessToken: string): Promise<WhatsAppTemplateInfo[]> {
  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${wabaId}/message_templates?status=APPROVED&fields=name,language,category,components&limit=100`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  const data = (await res.json().catch(() => null)) as {
    data?: { name: string; language: string; category: string; components?: { type: string; format?: string; text?: string; buttons?: { url?: string }[] }[] }[];
    error?: { message?: string };
  } | null;
  if (!res.ok || !data?.data) throw new Error(data?.error?.message ?? `Meta respondió ${res.status}`);
  return data.data.flatMap((t) => {
    const body = t.components?.find((c) => c.type === "BODY")?.text ?? "";
    const unsupported = (t.components ?? []).some(
      (c) =>
        (c.type === "HEADER" && (c.format !== "TEXT" || /\{\{/.test(c.text ?? ""))) ||
        (c.type === "BUTTONS" && c.buttons?.some((b) => /\{\{/.test(b.url ?? ""))),
    );
    if (unsupported || /\{\{\s*[a-z_]/i.test(body)) return [];
    return [{ name: t.name, language: t.language, category: t.category, body, paramCount: new Set(body.match(/\{\{\s*\d+\s*\}\}/g) ?? []).size }];
  });
}

export async function sendWhatsAppPhoto(phoneNumberId: string, accessToken: string, toPhone: string, photoUrl: string, caption?: string): Promise<void> {
  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: toPhone,
      type: "image",
      image: { link: photoUrl, ...(caption ? { caption } : {}) },
    }),
  });
  if (!res.ok) {
    throw new Error(`WhatsApp Send API (foto) falló: ${res.status} ${await res.text()}`);
  }
}

// Equivalente de subscribePageToApp, pero a nivel WABA (no Página) — suscribe
// el WhatsApp Business Account del cliente al App de Meta de Oscar para que
// sus mensajes entrantes lleguen al webhook compartido. Se llama con el
// mismo System User token, en el momento de vincular el canal (Alta de
// canal en /admin) — no requiere que el cliente haga nada más en Meta
// aparte de haber agregado a Oscar como Partner de su WABA.
export async function subscribeWabaToApp(wabaId: string, accessToken: string): Promise<WebhookRegistrationResult> {
  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${wabaId}/subscribed_apps`;
  const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${accessToken}` } });
  const data = (await res.json().catch(() => null)) as { success?: boolean; error?: { message?: string } } | null;
  if (!res.ok || !data?.success) {
    return { ok: false, error: data?.error?.message ?? `Meta respondió ${res.status}` };
  }
  return { ok: true };
}

export interface MetaIncomingMessage {
  pageId: string;
  senderId: string;
  text: string;
  payload?: string;
}

export interface WhatsAppIncomingMessage {
  phoneNumberId: string;
  senderId: string;
  text: string;
  payload?: string;
  profileName?: string;
}

// Forma del payload de WhatsApp Cloud API — completamente distinta a la de
// Messenger/Instagram (entry[].changes[].value.messages[], no
// entry[].messaging[]). value.statuses[] (confirmaciones de entrega/lectura)
// se ignora a propósito, solo entra lo que trae value.messages. Solo texto
// por ahora, mismo criterio que Facebook/Instagram — voz/imagen entrante
// queda para cuando Oscar lo pida para estos canales.
export function parseWhatsAppWebhookMessages(body: unknown): WhatsAppIncomingMessage[] {
  const parsed = body as {
    object?: string;
    entry?: {
      changes?: {
        value?: {
          metadata?: { phone_number_id?: string };
          contacts?: { wa_id?: string; profile?: { name?: string } }[];
          messages?: {
            from?: string;
            type?: string;
            text?: { body?: string };
            interactive?: { button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
            // Botón de respuesta rápida de una plantilla.
            button?: { text?: string; payload?: string };
          }[];
        };
      }[];
    }[];
  };
  if (parsed.object !== "whatsapp_business_account") return [];

  const messages: WhatsAppIncomingMessage[] = [];
  for (const entry of parsed.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const phoneNumberId = change.value?.metadata?.phone_number_id;
      if (!phoneNumberId) continue;
      for (const msg of change.value?.messages ?? []) {
        if (!msg.from) continue;
        const profileName = change.value?.contacts?.find((p) => p.wa_id === msg.from)?.profile?.name;
        const base = { phoneNumberId, senderId: msg.from, ...(profileName ? { profileName } : {}) };
        const reply = msg.interactive?.button_reply ?? msg.interactive?.list_reply;
        if (msg.type === "text" && msg.text?.body) messages.push({ ...base, text: msg.text.body });
        else if (msg.type === "interactive" && reply) messages.push({ ...base, text: reply.title, payload: reply.id });
        else if (msg.type === "button" && msg.button?.text) messages.push({ ...base, text: msg.button.text });
      }
    }
  }
  return messages;
}

// Solo mensajes de texto por ahora — igual que el resto del pipeline, un
// mensaje sin texto (imagen/sticker/etc.) simplemente se ignora en vez de
// fallar; Telegram sí soporta voz/imagen porque ya tenía ese requisito de
// negocio (Etapa 10, "Oído y vista") — extenderlo aquí es un cambio futuro
// si Oscar lo pide para estos canales.
export function parseMetaWebhookMessages(body: unknown, expectedObject: "page" | "instagram"): MetaIncomingMessage[] {
  const parsed = body as { object?: string; entry?: { id?: string; messaging?: { sender?: { id?: string }; message?: { text?: string; is_echo?: boolean; quick_reply?: { payload?: string } } }[] }[] };
  if (parsed.object !== expectedObject) return [];

  const messages: MetaIncomingMessage[] = [];
  for (const entry of parsed.entry ?? []) {
    if (!entry.id) continue;
    for (const event of entry.messaging ?? []) {
      // is_echo: eco del propio mensaje que Radamantis mandó — Meta lo
      // reenvía por el mismo webhook; ignorarlo evita que el bot se
      // responda a sí mismo en un loop.
      if (event.message?.is_echo) continue;
      if (event.sender?.id && event.message?.text) {
        const payload = event.message.quick_reply?.payload;
        messages.push({ pageId: entry.id, senderId: event.sender.id, text: event.message.text, ...(payload ? { payload } : {}) });
      }
    }
  }
  return messages;
}
