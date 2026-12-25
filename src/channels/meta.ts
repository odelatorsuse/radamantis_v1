import { GRAPH_API_VERSION, graph } from "./graph";
import { ConnectionError, type ChannelButton, type ChannelConnect, type ChannelPolicy, type ChannelStatus, type WebhookRegistrationResult } from "./provider";

// Agencia (conectores Facebook Messenger + Instagram): Facebook Messenger e
// Instagram (modo clásico, vinculado a la misma Página) comparten TODA esta
// infraestructura de Meta — mismo Send API, misma forma de suscribir la
// Página, misma verificación de firma de webhook. Solo cambia el tipo de
// objeto del payload del webhook ("page" vs "instagram"), manejado en
// facebook.ts/instagram.ts e index.ts, no aquí.

// Meta solo permite texto libre durante las 24 h siguientes al último mensaje
// del cliente. Fuera de eso, WhatsApp exige plantilla; los otros no permiten.
export const META_POLICY: ChannelPolicy = { windowHours: 24, marketingOptIn: false };

export const FACEBOOK_LOGIN: ChannelConnect = {
  kind: "facebook_login",
  steps: [],
  fields: [],
  async prepare() {
    throw new ConnectionError("Este canal se conecta iniciando sesión con Facebook");
  },
};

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

export interface IncomingMedia {
  kind: "voice" | "image";
  // Lo que fetchMedia() del canal necesita para descargarlo.
  ref: string;
}

export interface MetaIncomingMessage {
  pageId: string;
  senderId: string;
  text: string;
  payload?: string;
  messageId?: string;
  media?: IncomingMedia;
}

// Texto, botones, notas de voz e imágenes. Lo demás se anuncia como texto
// para que el negocio sepa que llegó.
export function parseMetaWebhookMessages(body: unknown, expectedObject: "page" | "instagram"): MetaIncomingMessage[] {
  const parsed = body as {
    object?: string;
    entry?: {
      id?: string;
      messaging?: {
        sender?: { id?: string };
        message?: {
          mid?: string;
          text?: string;
          is_echo?: boolean;
          quick_reply?: { payload?: string };
          attachments?: { type?: string; payload?: { url?: string } }[];
        };
      }[];
    }[];
  };
  if (parsed.object !== expectedObject) return [];

  const messages: MetaIncomingMessage[] = [];
  for (const entry of parsed.entry ?? []) {
    if (!entry.id) continue;
    for (const event of entry.messaging ?? []) {
      // is_echo: eco del propio mensaje que Radamantis mandó — Meta lo
      // reenvía por el mismo webhook; ignorarlo evita que el bot se
      // responda a sí mismo en un loop.
      const msg = event.message;
      if (!msg || msg.is_echo || !event.sender?.id) continue;
      const base = { pageId: entry.id, senderId: event.sender.id, ...(msg.mid ? { messageId: msg.mid } : {}) };
      const file = msg.attachments?.[0];
      if (msg.text) messages.push({ ...base, text: msg.text, ...(msg.quick_reply?.payload ? { payload: msg.quick_reply.payload } : {}) });
      else if (file?.payload?.url && (file.type === "audio" || file.type === "image")) {
        messages.push({ ...base, text: "", media: { kind: file.type === "audio" ? "voice" : "image", ref: file.payload.url } });
      } else if (file) messages.push({ ...base, text: "[El cliente envió un archivo que no se puede ver aquí]" });
    }
  }
  return messages;
}

// Los adjuntos de Messenger e Instagram llegan con una URL pública temporal.
export async function fetchMetaAttachment(url: string): Promise<{ data: ArrayBuffer; mimeType: string }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Meta no entregó el archivo: ${res.status}`);
  return { data: await res.arrayBuffer(), mimeType: res.headers.get("Content-Type") ?? "application/octet-stream" };
}

export async function checkPageStatus(pageAccessToken: string): Promise<ChannelStatus> {
  const page = await graph<{ name?: string }>("/me?fields=name", pageAccessToken);
  return { ok: true, label: page.name, details: [] };
}
