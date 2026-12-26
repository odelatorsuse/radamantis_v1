import { sendTelegramButtons, sendTelegramMessage, sendTelegramPhoto } from "../telegram";
import { ConnectionError, type ChannelProvider, type WebhookRegistrationResult } from "./provider";

// Etapa 9 (D8): registrar el webhook de Telegram es parte de la transacción
// de alta/edición de canal — sin esto, "alta en <5 min sin tocar código"
// seguía requiriendo un curl manual a la API de Telegram. Movido aquí desde
// admin/telegramSetup.ts en Etapa 10 al generalizar a ChannelProvider — es
// lógica de la plataforma Telegram, no del panel de admin.
interface TelegramSetWebhookResponse {
  ok?: boolean;
  description?: string;
  parameters?: { retry_after?: number };
}

const MAX_ATTEMPTS = 3;

export async function registerTelegramWebhook(
  workerOrigin: string,
  botToken: string,
  webhookSecret: string,
  attempt = 1,
): Promise<WebhookRegistrationResult> {
  const url = `${workerOrigin}/webhook/telegram/${botToken}`;
  const res = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, secret_token: webhookSecret }),
  });
  const data = (await res.json().catch(() => null)) as TelegramSetWebhookResponse | null;

  // Telegram rate-limita setWebhook (429) — reintenta respetando retry_after
  // en vez de fallarle la operación al operador por algo transitorio.
  if (res.status === 429 && attempt < MAX_ATTEMPTS) {
    const retryAfterSeconds = data?.parameters?.retry_after ?? 1;
    await new Promise((resolve) => setTimeout(resolve, retryAfterSeconds * 1000));
    return registerTelegramWebhook(workerOrigin, botToken, webhookSecret, attempt + 1);
  }

  if (!res.ok || !data) {
    return { ok: false, error: `Telegram respondió ${res.status}${data?.description ? `: ${data.description}` : ""}` };
  }
  return data.ok ? { ok: true } : { ok: false, error: data.description ?? "setWebhook falló" };
}

async function telegramGet<T>(botToken: string, method: string): Promise<T | null> {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`);
  const data = (await res.json().catch(() => null)) as { ok?: boolean; result?: T } | null;
  return data?.ok ? (data.result ?? null) : null;
}

export const telegramChannelProvider: ChannelProvider = {
  channel: "telegram",
  displayName: "Telegram",
  connect: {
    kind: "fields",
    steps: [
      "En Telegram busca @BotFather y mándale /newbot.",
      "Ponle el nombre de tu negocio y un usuario que termine en «bot».",
      "Copia el token que te responde y pégalo aquí.",
    ],
    fields: [{ key: "token", label: "Token del bot", placeholder: "123456789:AAE…", secret: true }],
    async prepare({ token = "" }) {
      const clean = token.trim();
      if (!/^\d+:[\w-]{30,}$/.test(clean)) throw new ConnectionError("Ese no parece un token de BotFather. Es un número, dos puntos y una clave larga");
      const me = await telegramGet<{ username?: string }>(clean, "getMe");
      if (!me) throw new ConnectionError("Telegram no reconoce ese token. Cópialo otra vez desde BotFather");
      return { externalId: clean, label: me.username ? `@${me.username}` : null };
    },
  },
  async sendMessage(externalId, chatId, text) {
    await sendTelegramMessage(externalId, Number(chatId), text);
  },
  async sendButtons(externalId, chatId, text, buttons) {
    await sendTelegramButtons(externalId, Number(chatId), text, buttons);
  },
  async sendPhoto(externalId, chatId, photoUrl, caption) {
    await sendTelegramPhoto(externalId, Number(chatId), photoUrl, caption);
  },
  registerWebhook: registerTelegramWebhook,
  async unregisterWebhook(externalId) {
    await telegramGet(externalId, "deleteWebhook");
  },
  async checkStatus(externalId) {
    const [me, hook] = await Promise.all([
      telegramGet<{ username?: string }>(externalId, "getMe"),
      telegramGet<{ url?: string; pending_update_count?: number; last_error_message?: string }>(externalId, "getWebhookInfo"),
    ]);
    if (!me) return { ok: false, details: [], problem: "Telegram ya no reconoce el token. Genera uno nuevo en BotFather" };
    const waiting = hook?.pending_update_count ?? 0;
    return {
      ok: Boolean(hook?.url),
      label: me.username ? `@${me.username}` : undefined,
      details: waiting ? [`${waiting} mensajes por entregar`] : [],
      ...(hook?.url ? {} : { problem: "El bot no está enviando sus mensajes aquí. Vuelve a conectarlo" }),
    };
  },
};
