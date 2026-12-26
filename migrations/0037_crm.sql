-- CRM (contactos, etiquetas, campos, embudo, flujos, difusiones y
-- recordatorios de cita). Un contacto = una persona en un canal concreto;
-- la llave natural es (tenant_id, channel, chat_id), la misma que ya usan
-- messages/appointments/handoffs, así que nada de lo existente cambia.
CREATE TABLE contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  name TEXT,
  phone TEXT,
  email TEXT,
  stage TEXT NOT NULL DEFAULT 'nuevo',
  source TEXT NOT NULL DEFAULT 'conversacion',
  -- NULL = acepta mensajes promocionales; con fecha = pidió no recibirlos.
  opted_out_at TEXT,
  -- Último mensaje del CLIENTE: decide si la ventana de 24 h de Meta sigue
  -- abierta (src/crm/outbound.ts). NULL = nunca ha escrito (importado).
  last_inbound_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, channel, chat_id)
);
CREATE INDEX idx_contacts_stage ON contacts (tenant_id, stage);
CREATE INDEX idx_contacts_inbound ON contacts (tenant_id, last_inbound_at);

CREATE TABLE contact_tags (
  tenant_id TEXT NOT NULL,
  contact_id INTEGER NOT NULL,
  tag TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (contact_id, tag)
);
CREATE INDEX idx_contact_tags_tag ON contact_tags (tenant_id, tag);

CREATE TABLE contact_fields (
  tenant_id TEXT NOT NULL,
  contact_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (contact_id, key)
);
CREATE INDEX idx_contact_fields_key ON contact_fields (tenant_id, key, value);

CREATE TABLE contact_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  contact_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_contact_notes_contact ON contact_notes (contact_id, id);

-- Configuración del CRM por tenant. stages/fields son JSON (mismo patrón que
-- tenant_settings.business_hours). Sin fila = defaults del giro.
CREATE TABLE crm_settings (
  tenant_id TEXT PRIMARY KEY,
  stages TEXT,
  fields TEXT,
  -- Recordatorios de cita: apagados hasta que el negocio los active.
  reminders_enabled INTEGER NOT NULL DEFAULT 0,
  reminder_hours TEXT NOT NULL DEFAULT '[24]',
  reminder_text TEXT,
  -- Plantillas aprobadas por Meta para escribir fuera de la ventana de 24 h:
  -- JSON { name, language, params[] } (src/crm/types.ts, WaTemplate).
  reminder_template TEXT,
  followup_template TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE flows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,
  trigger_type TEXT NOT NULL,
  trigger_config TEXT NOT NULL DEFAULT '{}',
  start_node TEXT,
  nodes TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_flows_trigger ON flows (tenant_id, active, trigger_type);

CREATE TABLE flow_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  flow_id INTEGER NOT NULL,
  contact_id INTEGER NOT NULL,
  -- running | waiting_reply | waiting_time | done | interrupted | failed
  status TEXT NOT NULL,
  node_id TEXT,
  resume_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  -- Evita repetir un disparo por fecha (ej. misma vacuna, mismo aviso).
  dedupe_key TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_flow_runs_contact ON flow_runs (contact_id, status);
CREATE INDEX idx_flow_runs_due ON flow_runs (status, resume_at);
CREATE INDEX idx_flow_runs_flow ON flow_runs (flow_id, status);
CREATE UNIQUE INDEX idx_flow_runs_dedupe ON flow_runs (flow_id, contact_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE broadcasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  message TEXT NOT NULL,
  photo_url TEXT,
  segment TEXT NOT NULL DEFAULT '{}',
  whatsapp_template TEXT,
  -- borrador | programada | enviando | enviada | cancelada
  status TEXT NOT NULL DEFAULT 'borrador',
  scheduled_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_broadcasts_due ON broadcasts (status, scheduled_at);

CREATE TABLE broadcast_recipients (
  broadcast_id INTEGER NOT NULL,
  tenant_id TEXT NOT NULL,
  contact_id INTEGER NOT NULL,
  -- pendiente | enviando | enviado | omitido | fallido
  status TEXT NOT NULL DEFAULT 'pendiente',
  detail TEXT,
  sent_at TEXT,
  PRIMARY KEY (broadcast_id, contact_id)
);
CREATE INDEX idx_broadcast_recipients_status ON broadcast_recipients (broadcast_id, status);

-- Un recordatorio por cita y por anticipación (24 h, 2 h...).
CREATE TABLE appointment_reminders (
  appointment_id INTEGER NOT NULL,
  hours_before INTEGER NOT NULL,
  tenant_id TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (appointment_id, hours_before)
);
ALTER TABLE appointments ADD COLUMN confirmed_at TEXT;
ALTER TABLE appointments ADD COLUMN reschedule_requested_at TEXT;

-- Relleno con lo que ya existe: cada conversación 1:1 pasa a ser un contacto,
-- con nombre/teléfono de su última cita. Los grupos de Telegram (chat_id
-- negativo) y el canal interno de pruebas no son personas.
INSERT INTO contacts (tenant_id, channel, chat_id, name, phone, stage, last_inbound_at, created_at)
SELECT m.tenant_id, m.channel, m.chat_id,
  (SELECT a.attendee_name FROM appointments a WHERE a.tenant_id = m.tenant_id AND a.channel = m.channel AND a.chat_id = m.chat_id ORDER BY a.id DESC LIMIT 1),
  COALESCE(
    (SELECT a.attendee_contact FROM appointments a WHERE a.tenant_id = m.tenant_id AND a.channel = m.channel AND a.chat_id = m.chat_id ORDER BY a.id DESC LIMIT 1),
    CASE WHEN m.channel = 'whatsapp' THEN m.chat_id END),
  CASE
    WHEN EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = m.tenant_id AND a.channel = m.channel AND a.chat_id = m.chat_id AND a.attended = 1) THEN 'cliente'
    WHEN EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = m.tenant_id AND a.channel = m.channel AND a.chat_id = m.chat_id) THEN 'agendado'
    ELSE 'nuevo'
  END,
  MAX(CASE WHEN m.role = 'user' THEN m.created_at END),
  MIN(m.created_at)
FROM messages m
WHERE m.channel <> 'debug' AND NOT (m.channel = 'telegram' AND m.chat_id LIKE '-%')
GROUP BY m.tenant_id, m.channel, m.chat_id;
