-- Imágenes que el negocio adjunta desde la Bandeja. Telegram y Meta las
-- descargan por URL (GET /media/:id), así que el id es un UUID imposible de
-- adivinar. Viven en D1 porque la cuenta no tiene R2; la consola las reduce
-- antes de subirlas.
CREATE TABLE chat_media (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  -- NULL hasta que el canal acepta el envío.
  message_id INTEGER,
  mime TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_chat_media_chat ON chat_media (tenant_id, channel, chat_id);
