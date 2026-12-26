import type { IncomingMedia } from "./channels/meta";
import { describeImage, transcribeVoice } from "./media";
import { logUsage } from "./usage";

// Voz e imágenes entran a la conversación como texto, en cualquier canal.
// null = no se pudo leer; UNREADABLE_REPLY dice qué pedirle al cliente.
export const UNREADABLE_REPLY: Record<IncomingMedia["kind"], string> = {
  voice: "No pude escuchar tu nota de voz, ¿me la puedes escribir?",
  image: "No pude ver tu imagen, ¿me puedes contar qué es?",
};

export async function mediaToText(
  env: { DB: D1Database; OPENAI_API_KEY: string },
  where: { tenantId: string; channel: string },
  kind: IncomingMedia["kind"],
  load: () => Promise<{ data: ArrayBuffer; mimeType: string }>,
): Promise<string | null> {
  try {
    const { data, mimeType } = await load();
    if (kind === "voice") {
      const heard = await transcribeVoice(env.OPENAI_API_KEY, data, mimeType);
      await logUsage(env.DB, { ...where, model: "whisper-1", usage: { promptTokens: 0, completionTokens: 0 }, audioSeconds: heard.durationSeconds });
      return heard.text.trim() || null;
    }
    const seen = await describeImage(env.OPENAI_API_KEY, data, mimeType);
    await logUsage(env.DB, { ...where, model: "gpt-4o-mini", usage: { promptTokens: seen.promptTokens, completionTokens: seen.completionTokens } });
    // Sin este encabezado el modelo cree que el cliente escribió la descripción.
    return `[El cliente envió una imagen] ${seen.description}`;
  } catch (err) {
    console.error(`No se pudo leer ${kind} por ${where.channel}:`, err);
    return null;
  }
}
