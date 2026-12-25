-- Canales conectados desde la consola: a qué cuenta corresponde y si algo
-- la tiene detenida (pago, restricción, token vencido).
ALTER TABLE channel_bindings ADD COLUMN label TEXT;
ALTER TABLE channel_bindings ADD COLUMN last_error TEXT;
-- PIN de verificación en dos pasos con el que se registró el número en la
-- API de WhatsApp. Hace falta para volver a registrarlo.
ALTER TABLE channel_bindings ADD COLUMN pin TEXT;

-- Configuraciones de Facebook Login for Business (dan el config_id del botón).
ALTER TABLE platform_settings ADD COLUMN meta_whatsapp_config_id TEXT;
ALTER TABLE platform_settings ADD COLUMN meta_pages_config_id TEXT;

-- Permiso para enviar promociones: cuándo lo dio y por qué medio.
ALTER TABLE contacts ADD COLUMN opt_in_at TEXT;
ALTER TABLE contacts ADD COLUMN opt_in_source TEXT;
-- Identificador de la persona ante el negocio (BSUID). WhatsApp puede dejar
-- de mandar el teléfono de quien usa nombre de usuario; chat_id no cambia.
ALTER TABLE contacts ADD COLUMN alt_id TEXT;
CREATE INDEX idx_contacts_alt ON contacts (tenant_id, channel, alt_id);
-- Quien se importó ya venía con el permiso declarado por el negocio.
UPDATE contacts SET opt_in_at = created_at, opt_in_source = 'importado' WHERE source = 'importado' AND opted_out_at IS NULL;

-- Copia local de las plantillas de WhatsApp de cada negocio. Meta es la
-- fuente de verdad del estado.
CREATE TABLE wa_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  waba_id TEXT NOT NULL,
  name TEXT NOT NULL,
  language TEXT NOT NULL,
  -- UTILITY | MARKETING | AUTHENTICATION, según la última palabra de Meta.
  category TEXT NOT NULL,
  -- PENDING | APPROVED | REJECTED | PAUSED | DISABLED...
  status TEXT NOT NULL,
  reason TEXT,
  body TEXT NOT NULL DEFAULT '',
  footer TEXT,
  buttons TEXT NOT NULL DEFAULT '[]',
  param_count INTEGER NOT NULL DEFAULT 0,
  -- 0 = trae encabezado multimedia o variables que aquí no se pueden llenar.
  usable INTEGER NOT NULL DEFAULT 1,
  -- Solo las creadas desde la consola: texto original con {{variables}} del
  -- CRM y a qué dato corresponde cada {{n}}.
  source_text TEXT,
  params TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, name, language)
);
CREATE INDEX idx_wa_templates_waba ON wa_templates (waba_id, name);

-- Acuses de WhatsApp: un envío aceptado puede fallar después.
ALTER TABLE broadcast_recipients ADD COLUMN message_id TEXT;
ALTER TABLE broadcast_recipients ADD COLUMN receipt TEXT;
CREATE INDEX idx_broadcast_recipients_message ON broadcast_recipients (message_id);
ALTER TABLE appointment_reminders ADD COLUMN message_id TEXT;
CREATE INDEX idx_appointment_reminders_message ON appointment_reminders (message_id);

-- Meta reintenta sus avisos: cada mensaje se procesa una sola vez.
CREATE TABLE webhook_events (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Elección de Página cuando el dueño administra varias. Dura 15 minutos.
CREATE TABLE pending_connections (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
