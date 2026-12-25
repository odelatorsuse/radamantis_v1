import type { ConversationRef } from "../messages";
import { startTagFlows } from "./triggers";
import type { Contact, FieldType, Segment } from "./types";

interface ContactRow {
  id: number;
  tenant_id: string;
  channel: string;
  chat_id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  stage: string;
  source: string;
  opted_out_at: string | null;
  opt_in_at: string | null;
  opt_in_source: string | null;
  last_inbound_at: string | null;
  created_at: string;
}

const CONTACT_COLUMNS =
  "c.id, c.tenant_id, c.channel, c.chat_id, c.name, c.phone, c.email, c.stage, c.source, c.opted_out_at, c.opt_in_at, c.opt_in_source, c.last_inbound_at, c.created_at";

function mapContact(r: ContactRow): Contact {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    channel: r.channel,
    chatId: r.chat_id,
    name: r.name,
    phone: r.phone,
    email: r.email,
    stage: r.stage,
    source: r.source,
    optedOutAt: r.opted_out_at,
    optInAt: r.opt_in_at,
    optInSource: r.opt_in_source,
    lastInboundAt: r.last_inbound_at,
    createdAt: r.created_at,
  };
}

// Registra un mensaje entrante. El nombre del perfil solo se usa si todavía
// no hay uno: nunca pisa el que capturó el negocio o el bot.
export async function touchInbound(
  db: D1Database,
  ref: ConversationRef,
  profileName?: string | null,
): Promise<{ contact: Contact; isNew: boolean }> {
  // Sin teléfono compartido, WhatsApp identifica a la persona con otra clave.
  const phone = ref.channel === "whatsapp" && /^\d+$/.test(ref.chatId) ? ref.chatId : null;
  const inserted = await db
    .prepare(
      `INSERT INTO contacts (tenant_id, channel, chat_id, name, phone, last_inbound_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT (tenant_id, channel, chat_id) DO NOTHING`,
    )
    .bind(ref.tenantId, ref.channel, ref.chatId, profileName?.trim() || null, phone)
    .run();
  const isNew = inserted.meta.changes > 0;
  if (!isNew) {
    await db
      .prepare(
        "UPDATE contacts SET last_inbound_at = datetime('now'), name = COALESCE(name, ?) WHERE tenant_id = ? AND channel = ? AND chat_id = ?",
      )
      .bind(profileName?.trim() || null, ref.tenantId, ref.channel, ref.chatId)
      .run();
  }
  const contact = await getContactByRef(db, ref);
  if (!contact) throw new Error("No se pudo registrar el contacto");
  return { contact, isNew };
}

// WhatsApp manda teléfono, BSUID o ambos según la persona. Devuelve la llave
// con la que ya la conocemos y recuerda la otra, para no duplicarla el día
// que deje de compartir su teléfono.
export async function resolveChatId(db: D1Database, tenantId: string, channel: string, senderId: string, altId?: string): Promise<string> {
  if (!altId || altId === senderId) {
    const row = await db
      .prepare("SELECT chat_id FROM contacts WHERE tenant_id = ? AND channel = ? AND alt_id = ? LIMIT 1")
      .bind(tenantId, channel, senderId)
      .first<{ chat_id: string }>();
    return row?.chat_id ?? senderId;
  }
  const { results } = await db
    .prepare("SELECT id, chat_id, alt_id FROM contacts WHERE tenant_id = ? AND channel = ? AND (chat_id IN (?, ?) OR alt_id = ?)")
    .bind(tenantId, channel, senderId, altId, altId)
    .all<{ id: number; chat_id: string; alt_id: string | null }>();
  const known = results.find((r) => r.chat_id === senderId) ?? results[0];
  if (!known) return senderId;
  if (known.alt_id !== altId || known.chat_id !== senderId) {
    await db
      .prepare("UPDATE contacts SET alt_id = ?, phone = COALESCE(phone, ?) WHERE id = ?")
      .bind(altId, /^\d+$/.test(senderId) ? senderId : null, known.id)
      .run();
  }
  return known.chat_id;
}

export async function linkAltId(db: D1Database, tenantId: string, channel: string, chatId: string, altId: string): Promise<void> {
  await db.prepare("UPDATE contacts SET alt_id = ? WHERE tenant_id = ? AND channel = ? AND chat_id = ? AND alt_id IS NULL").bind(altId, tenantId, channel, chatId).run();
}

export async function getContactByRef(db: D1Database, ref: ConversationRef): Promise<Contact | null> {
  const row = await db
    .prepare(`SELECT ${CONTACT_COLUMNS} FROM contacts c WHERE c.tenant_id = ? AND c.channel = ? AND c.chat_id = ?`)
    .bind(ref.tenantId, ref.channel, ref.chatId)
    .first<ContactRow>();
  return row ? mapContact(row) : null;
}

export async function getContact(db: D1Database, tenantId: string, id: number): Promise<Contact | null> {
  const row = await db
    .prepare(`SELECT ${CONTACT_COLUMNS} FROM contacts c WHERE c.tenant_id = ? AND c.id = ?`)
    .bind(tenantId, id)
    .first<ContactRow>();
  return row ? mapContact(row) : null;
}

export interface ContactPatch {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  stage?: string;
  optedOut?: boolean;
  // Medio por el que aceptó recibir promociones.
  optIn?: string;
}

export async function updateContact(db: D1Database, tenantId: string, id: number, patch: ContactPatch): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const key of ["name", "phone", "email"] as const) {
    if (patch[key] !== undefined) {
      sets.push(`${key} = ?`);
      params.push(patch[key]?.trim() || null);
    }
  }
  if (patch.stage !== undefined) {
    sets.push("stage = ?");
    params.push(patch.stage);
  }
  if (patch.optIn) {
    sets.push("opt_in_at = COALESCE(opt_in_at, datetime('now')), opt_in_source = COALESCE(opt_in_source, ?), opted_out_at = NULL");
    params.push(patch.optIn);
  } else if (patch.optedOut) sets.push("opt_in_at = NULL, opt_in_source = NULL");
  if (patch.optedOut !== undefined && !patch.optIn) sets.push(`opted_out_at = ${patch.optedOut ? "COALESCE(opted_out_at, datetime('now'))" : "NULL"}`);
  if (sets.length === 0) return;
  await db
    .prepare(`UPDATE contacts SET ${sets.join(", ")}, updated_at = datetime('now') WHERE tenant_id = ? AND id = ?`)
    .bind(...params, tenantId, id)
    .run();
}

// Los avances automáticos del embudo solo van hacia adelante: agendar otra
// cita no regresa a "agendado" a quien ya es cliente.
export async function advanceStage(db: D1Database, tenantId: string, id: number, to: string, onlyFrom: string[]): Promise<void> {
  await db
    .prepare(
      `UPDATE contacts SET stage = ?, updated_at = datetime('now')
       WHERE tenant_id = ? AND id = ? AND stage IN (${onlyFrom.map(() => "?").join(",")})`,
    )
    .bind(to, tenantId, id, ...onlyFrom)
    .run();
}

// Asistió a su cita. Best-effort: registrar la asistencia no depende del CRM.
export async function markContactAsClient(db: D1Database, ref: ConversationRef): Promise<void> {
  try {
    const contact = await getContactByRef(db, ref);
    if (contact) await advanceStage(db, ref.tenantId, contact.id, "cliente", ["nuevo", "interesado", "agendado", "perdido"]);
  } catch (err) {
    console.error("CRM: no se pudo mover al cliente en el embudo:", err);
  }
}

export function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 40);
}

export async function addTag(db: D1Database, tenantId: string, contactId: number, rawTag: string): Promise<void> {
  const tag = normalizeTag(rawTag);
  if (!tag) return;
  const res = await db
    .prepare("INSERT OR IGNORE INTO contact_tags (tenant_id, contact_id, tag) VALUES (?, ?, ?)")
    .bind(tenantId, contactId, tag)
    .run();
  if (res.meta.changes > 0) await startTagFlows(db, tenantId, contactId, tag);
}

export async function removeTag(db: D1Database, tenantId: string, contactId: number, tag: string): Promise<void> {
  await db
    .prepare("DELETE FROM contact_tags WHERE tenant_id = ? AND contact_id = ? AND tag = ?")
    .bind(tenantId, contactId, normalizeTag(tag))
    .run();
}

export async function getTags(db: D1Database, contactId: number): Promise<string[]> {
  const { results } = await db.prepare("SELECT tag FROM contact_tags WHERE contact_id = ? ORDER BY tag").bind(contactId).all<{ tag: string }>();
  return results.map((r) => r.tag);
}

export async function listTags(db: D1Database, tenantId: string): Promise<{ tag: string; count: number }[]> {
  const { results } = await db
    .prepare("SELECT tag, COUNT(*) AS count FROM contact_tags WHERE tenant_id = ? GROUP BY tag ORDER BY count DESC, tag")
    .bind(tenantId)
    .all<{ tag: string; count: number }>();
  return results;
}

export async function getFields(db: D1Database, contactId: number): Promise<Record<string, string>> {
  const { results } = await db.prepare("SELECT key, value FROM contact_fields WHERE contact_id = ?").bind(contactId).all<{ key: string; value: string }>();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

export async function setField(db: D1Database, tenantId: string, contactId: number, key: string, value: string | null): Promise<void> {
  if (!value?.trim()) {
    await db.prepare("DELETE FROM contact_fields WHERE tenant_id = ? AND contact_id = ? AND key = ?").bind(tenantId, contactId, key).run();
    return;
  }
  await db
    .prepare(
      `INSERT INTO contact_fields (tenant_id, contact_id, key, value) VALUES (?, ?, ?, ?)
       ON CONFLICT (contact_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    )
    .bind(tenantId, contactId, key, value.trim().slice(0, 500))
    .run();
}

const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

// Devuelve el valor normalizado, o null si no es válido para ese tipo. Las
// fechas se guardan AAAA-MM-DD porque los flujos por fecha comparan texto.
export function normalizeFieldValue(type: FieldType | "email" | "phone", raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (type === "text") return value.slice(0, 500);
  if (type === "number") {
    const match = value.replace(",", ".").match(/-?\d+(\.\d+)?/);
    return match ? match[0] : null;
  }
  if (type === "email") {
    const match = value.match(/[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/);
    return match ? match[0].toLowerCase() : null;
  }
  if (type === "phone") {
    const digits = value.replace(/\D/g, "");
    return digits.length >= 10 && digits.length <= 15 ? digits : null;
  }

  let year: number, month: number, day: number;
  const iso = value.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  const numeric = value.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
  const named = value.toLowerCase().match(/\b(\d{1,2})\s+(?:de\s+)?([a-záéíóú]+)\s+(?:del?\s+)?(\d{4})\b/);
  if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (numeric) [day, month, year] = [Number(numeric[1]), Number(numeric[2]), Number(numeric[3])];
  else if (named) [day, month, year] = [Number(named[1]), MONTHS_ES.indexOf(named[2].replace("setiembre", "septiembre")) + 1, Number(named[3])];
  else return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (month < 1 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

// WHERE compartido por la lista de contactos y las difusiones: lo que el
// negocio ve al filtrar es exactamente a quien le llega el mensaje.
export function buildSegmentWhere(tenantId: string, segment: Segment): { where: string; params: unknown[] } {
  const clauses = ["c.tenant_id = ?"];
  const params: unknown[] = [tenantId];
  const inList = (values: string[]) => values.map(() => "?").join(",");
  if (segment.tags?.length) {
    const tags = [...new Set(segment.tags.map(normalizeTag))];
    clauses.push(`(SELECT COUNT(*) FROM contact_tags t WHERE t.contact_id = c.id AND t.tag IN (${inList(tags)})) = ?`);
    params.push(...tags, tags.length);
  }
  if (segment.excludeTags?.length) {
    const tags = segment.excludeTags.map(normalizeTag);
    clauses.push(`NOT EXISTS (SELECT 1 FROM contact_tags t WHERE t.contact_id = c.id AND t.tag IN (${inList(tags)}))`);
    params.push(...tags);
  }
  if (segment.stages?.length) {
    clauses.push(`c.stage IN (${inList(segment.stages)})`);
    params.push(...segment.stages);
  }
  if (segment.channels?.length) {
    clauses.push(`c.channel IN (${inList(segment.channels)})`);
    params.push(...segment.channels);
  }
  if (segment.fieldKey) {
    if (segment.fieldValue?.trim()) {
      clauses.push("EXISTS (SELECT 1 FROM contact_fields f WHERE f.contact_id = c.id AND f.key = ? AND f.value = ? COLLATE NOCASE)");
      params.push(segment.fieldKey, segment.fieldValue.trim());
    } else {
      clauses.push("EXISTS (SELECT 1 FROM contact_fields f WHERE f.contact_id = c.id AND f.key = ?)");
      params.push(segment.fieldKey);
    }
  }
  if (segment.inactiveDays && segment.inactiveDays > 0) {
    clauses.push("COALESCE(c.last_inbound_at, c.created_at) <= datetime('now', ?)");
    params.push(`-${Math.floor(segment.inactiveDays)} days`);
  }
  if (segment.search?.trim()) {
    clauses.push("(instr(lower(COALESCE(c.name,'')), ?) > 0 OR instr(COALESCE(c.phone,''), ?) > 0 OR instr(lower(COALESCE(c.email,'')), ?) > 0 OR c.chat_id = ?)");
    const q = segment.search.trim().toLowerCase();
    params.push(q, q, q, segment.search.trim());
  }
  return { where: clauses.join(" AND "), params };
}

// El negocio declara que estas personas ya le dieron permiso (formulario,
// recepción, contrato). Nunca revive a quien pidió la baja.
export async function recordConsent(db: D1Database, tenantId: string, segment: Segment): Promise<number> {
  const { where, params } = buildSegmentWhere(tenantId, segment);
  const res = await db
    .prepare(
      `UPDATE contacts SET opt_in_at = datetime('now'), opt_in_source = 'declarado'
       WHERE id IN (SELECT c.id FROM contacts c WHERE ${where} AND c.opt_in_at IS NULL AND c.opted_out_at IS NULL)`,
    )
    .bind(...params)
    .run();
  return res.meta.changes;
}

export interface ContactListItem extends Contact {
  tags: string[];
  fields: Record<string, string>;
}

export async function listContacts(
  db: D1Database,
  tenantId: string,
  segment: Segment,
  limit = 100,
  offset = 0,
): Promise<{ contacts: ContactListItem[]; total: number }> {
  const { where, params } = buildSegmentWhere(tenantId, segment);
  const [rows, count] = await Promise.all([
    db
      .prepare(
        `SELECT ${CONTACT_COLUMNS},
           (SELECT json_group_array(tag) FROM contact_tags t WHERE t.contact_id = c.id) AS tags_json,
           (SELECT json_group_object(key, value) FROM contact_fields f WHERE f.contact_id = c.id) AS fields_json
         FROM contacts c WHERE ${where}
         ORDER BY COALESCE(c.last_inbound_at, c.created_at) DESC, c.id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...params, limit, offset)
      .all<ContactRow & { tags_json: string; fields_json: string }>(),
    db.prepare(`SELECT COUNT(*) AS n FROM contacts c WHERE ${where}`).bind(...params).first<{ n: number }>(),
  ]);
  return {
    contacts: rows.results.map((r) => ({
      ...mapContact(r),
      tags: JSON.parse(r.tags_json) as string[],
      fields: JSON.parse(r.fields_json) as Record<string, string>,
    })),
    total: count?.n ?? 0,
  };
}

export async function deleteContact(db: D1Database, contact: Contact): Promise<void> {
  const { id, tenantId, channel, chatId } = contact;
  await db.batch([
    ...["contact_tags", "contact_fields", "contact_notes", "flow_runs", "broadcast_recipients"].map((table) =>
      db.prepare(`DELETE FROM ${table} WHERE tenant_id = ? AND contact_id = ?`).bind(tenantId, id),
    ),
    // Derecho de cancelación (LFPDPPP): borrar a la persona incluye su
    // conversación, no solo la ficha.
    ...["messages", "handoffs", "lead_reengagement", "chat_media"].map((table) =>
      db.prepare(`DELETE FROM ${table} WHERE tenant_id = ? AND channel = ? AND chat_id = ?`).bind(tenantId, channel, chatId),
    ),
    db
      .prepare("DELETE FROM appointment_reminders WHERE appointment_id IN (SELECT id FROM appointments WHERE tenant_id = ? AND channel = ? AND chat_id = ?)")
      .bind(tenantId, channel, chatId),
    db.prepare("DELETE FROM appointments WHERE tenant_id = ? AND channel = ? AND chat_id = ?").bind(tenantId, channel, chatId),
    db.prepare("DELETE FROM contacts WHERE tenant_id = ? AND id = ?").bind(tenantId, id),
  ]);
}

export async function listNotes(db: D1Database, tenantId: string, contactId: number): Promise<{ id: number; body: string; createdAt: string }[]> {
  const { results } = await db
    .prepare("SELECT id, body, created_at AS createdAt FROM contact_notes WHERE tenant_id = ? AND contact_id = ? ORDER BY id DESC LIMIT 50")
    .bind(tenantId, contactId)
    .all<{ id: number; body: string; createdAt: string }>();
  return results;
}

export async function addNote(db: D1Database, tenantId: string, contactId: number, body: string): Promise<void> {
  await db.prepare("INSERT INTO contact_notes (tenant_id, contact_id, body) VALUES (?, ?, ?)").bind(tenantId, contactId, body.trim().slice(0, 2000)).run();
}

// WhatsApp identifica los celulares mexicanos como 521 + 10 dígitos en los
// mensajes entrantes; guardar el importado igual evita duplicar a la persona
// cuando conteste.
export function toWhatsAppId(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `521${digits}`;
  if (digits.length === 12 && digits.startsWith("52")) return `521${digits.slice(2)}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
}

export interface ImportRow {
  name?: string;
  phone?: string;
  email?: string;
}

export async function importContacts(
  db: D1Database,
  tenantId: string,
  rows: ImportRow[],
  tag: string | null,
): Promise<{ created: number; existing: number; invalid: number }> {
  let created = 0;
  let invalid = 0;
  const statements: D1PreparedStatement[] = [];
  const chatIds: string[] = [];
  for (const row of rows) {
    const chatId = toWhatsAppId(row.phone ?? "");
    if (!chatId) {
      invalid += 1;
      continue;
    }
    if (chatIds.includes(chatId)) continue;
    chatIds.push(chatId);
    statements.push(
      db
        .prepare(
          `INSERT INTO contacts (tenant_id, channel, chat_id, name, phone, email, source, opt_in_at, opt_in_source)
           VALUES (?, 'whatsapp', ?, ?, ?, ?, 'importado', datetime('now'), 'importado')
           ON CONFLICT (tenant_id, channel, chat_id) DO NOTHING`,
        )
        .bind(tenantId, chatId, row.name?.trim() || null, chatId, row.email?.trim() || null),
    );
  }
  for (let i = 0; i < statements.length; i += 50) {
    const results = await db.batch(statements.slice(i, i + 50));
    created += results.reduce((sum, r) => sum + r.meta.changes, 0);
  }
  const cleanTag = tag ? normalizeTag(tag) : "";
  if (cleanTag) {
    // Insert directo, sin addTag: importar una lista nunca debe disparar
    // flujos masivos por accidente.
    for (let i = 0; i < chatIds.length; i += 50) {
      const chunk = chatIds.slice(i, i + 50);
      await db
        .prepare(
          `INSERT OR IGNORE INTO contact_tags (tenant_id, contact_id, tag)
           SELECT tenant_id, id, ? FROM contacts WHERE tenant_id = ? AND channel = 'whatsapp' AND chat_id IN (${chunk.map(() => "?").join(",")})`,
        )
        .bind(cleanTag, tenantId, ...chunk)
        .run();
    }
  }
  return { created, existing: chatIds.length - created, invalid };
}
