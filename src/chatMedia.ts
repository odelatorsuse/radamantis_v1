import type { ConversationRef } from "./messages";

// Una fila de D1 admite 2 MB; la consola manda ~200 KB.
const MAX_BASE64 = 1_100_000;

export interface ChatImage {
  mime: string;
  data: string;
}

// Solo JPEG y PNG: lo que aceptan todos los canales, y nada que el navegador
// pudiera ejecutar al abrir /media/:id (un SVG sí).
export function parseImageDataUri(value: unknown): ChatImage | null {
  if (typeof value !== "string" || value.length > MAX_BASE64) return null;
  const match = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) return null;
  const signature = match[1] === "image/png" ? "iVBORw0KGgo" : "/9j/";
  return match[2].startsWith(signature) ? { mime: match[1], data: match[2] } : null;
}

export async function saveChatImage(db: D1Database, ref: ConversationRef, image: ChatImage): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare("INSERT INTO chat_media (id, tenant_id, channel, chat_id, mime, data) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, ref.tenantId, ref.channel, ref.chatId, image.mime, image.data)
    .run();
  return id;
}

export async function deleteChatImage(db: D1Database, id: string): Promise<void> {
  await db.prepare("DELETE FROM chat_media WHERE id = ?").bind(id).run();
}

// Guarda el mensaje y lo une a su imagen en una sola transacción.
export async function appendImageMessage(db: D1Database, ref: ConversationRef, mediaId: string): Promise<void> {
  await db.batch([
    db
      .prepare("INSERT INTO messages (tenant_id, channel, chat_id, role, content, sent_by) VALUES (?, ?, ?, 'assistant', ?, 'human')")
      .bind(ref.tenantId, ref.channel, ref.chatId, "[El negocio envió una imagen]"),
    db.prepare("UPDATE chat_media SET message_id = last_insert_rowid() WHERE id = ?").bind(mediaId),
  ]);
}

export async function listChatImages(db: D1Database, ref: ConversationRef): Promise<Map<number, string>> {
  const { results } = await db
    .prepare("SELECT id, message_id FROM chat_media WHERE tenant_id = ? AND channel = ? AND chat_id = ? AND message_id IS NOT NULL")
    .bind(ref.tenantId, ref.channel, ref.chatId)
    .all<{ id: string; message_id: number }>();
  return new Map(results.map((r) => [r.message_id, r.id]));
}

export async function serveChatImage(db: D1Database, id: string): Promise<Response> {
  const row = await db.prepare("SELECT mime, data FROM chat_media WHERE id = ?").bind(id).first<ChatImage>();
  if (!row) return new Response("Not found", { status: 404 });
  return new Response(Uint8Array.from(atob(row.data), (ch) => ch.charCodeAt(0)), {
    headers: {
      "Content-Type": row.mime,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    },
  });
}
