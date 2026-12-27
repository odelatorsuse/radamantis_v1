-- WhatsApp por QR (prueba, NO es una vía oficial de Meta): gateway Baileys
-- propio (carpeta gateway/). Una sola fila: dónde está el gateway y con qué
-- llaves se habla con él. La dirección la anuncia el propio gateway.
CREATE TABLE IF NOT EXISTS whatsapp_qr_gateway (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  url TEXT,
  api_key TEXT NOT NULL,
  webhook_secret TEXT NOT NULL,
  last_seen_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
