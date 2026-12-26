import { Hono } from "hono";
import { normalizeToUtcISOString, utcToLocalDateTimeString } from "../calendar/timezone";
import { GraphError } from "../channels/graph";
import { getChannelProvider } from "../channels/registry";
import { listChatImages } from "../chatMedia";
import { isPaused } from "../handoff";
import { getTranscript } from "../messages";
import { getTenantSettings, getVerticalIdForTenant } from "../tenants";
import { getVerticalTemplate } from "../verticals/registry";
import { cancelBroadcast, createBroadcast, listBroadcasts, previewAudience } from "./broadcasts";
import {
  addNote,
  addTag,
  deleteContact,
  getContact,
  getContactByRef,
  getFields,
  getTags,
  importContacts,
  listContacts,
  listNotes,
  listTags,
  markContactAsClient,
  normalizeFieldValue,
  recordConsent,
  removeTag,
  setField,
  updateContact,
  type ImportRow,
} from "./contacts";
import { createFlow, deleteFlow, getFlow, listFlows, updateFlow, validateFlow, type FlowInput } from "./flows";
import { getKit } from "./kits";
import { deliver, isWindowOpen } from "./outbound";
import { DEFAULT_REMINDER_TEXT } from "./reminders";
import { fillVars } from "./vars";
import { getBusinessName, getCrmSettings, saveCrmSettings, SYSTEM_STAGES, type CrmSettings } from "./settings";
import { createTemplate, findTemplateFor, FOLLOWUP_TEXT, listPresets, listTemplates, removeTemplate, syncTemplates, TemplateError } from "./templates";
import { enqueueRun } from "./triggers";
import { parseSqlTime, sqlTime, type FieldDef, type Segment, type Stage, type WaTemplate } from "./types";

// Montado en /api/client/crm: el tenantId siempre viene del token de sesión
// ya verificado por clientApp, nunca de la URL.
export const crmApp = new Hono<{ Bindings: { DB: D1Database }; Variables: { tenantId: string } }>();

const strings = (value: unknown, max = 20): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim() !== "").slice(0, max) : [];

function cleanSegment(raw: unknown): Segment {
  const s = (raw ?? {}) as Segment;
  const inactive = Number(s.inactiveDays);
  return {
    tags: strings(s.tags),
    excludeTags: strings(s.excludeTags),
    stages: strings(s.stages),
    channels: strings(s.channels),
    ...(typeof s.fieldKey === "string" && s.fieldKey ? { fieldKey: s.fieldKey, fieldValue: String(s.fieldValue ?? "") } : {}),
    ...(inactive > 0 ? { inactiveDays: inactive } : {}),
    ...(typeof s.search === "string" ? { search: s.search.slice(0, 100) } : {}),
  };
}

function cleanTemplate(raw: unknown): WaTemplate | null {
  const t = raw as WaTemplate | null;
  if (!t || typeof t.name !== "string" || !t.name.trim()) return null;
  return {
    name: t.name.trim(),
    language: typeof t.language === "string" && t.language ? t.language : "es_MX",
    params: Array.isArray(t.params) ? t.params.map((p) => String(p).slice(0, 300)).slice(0, 10) : [],
    buttons: strings(t.buttons, 10),
  };
}

crmApp.get("/overview", async (c) => {
  const db = c.env.DB;
  const tenantId = c.get("tenantId");
  const [settings, stages, totals, appts, attention, verticalId] = await Promise.all([
    getCrmSettings(db, tenantId),
    db.prepare("SELECT stage, COUNT(*) AS count FROM contacts WHERE tenant_id = ? GROUP BY stage").bind(tenantId).all<{ stage: string; count: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS contacts, SUM(created_at >= datetime('now', '-30 days')) AS new_30d, SUM(last_inbound_at >= datetime('now', '-30 days')) AS active_30d
         FROM contacts WHERE tenant_id = ?`,
      )
      .bind(tenantId)
      .first<{ contacts: number; new_30d: number | null; active_30d: number | null }>(),
    db
      .prepare(
        `SELECT SUM(created_at >= datetime('now', '-30 days')) AS booked_30d,
           SUM(start_utc BETWEEN ?1 AND ?2) AS next_7d,
           SUM(start_utc BETWEEN ?1 AND ?2 AND confirmed_at IS NOT NULL) AS confirmed_7d,
           SUM(attended = 1 AND start_utc BETWEEN ?3 AND ?1) AS attended_30d,
           SUM(attended = 0 AND start_utc BETWEEN ?3 AND ?1) AS missed_30d
         FROM appointments WHERE tenant_id = ?4`,
      )
      .bind(new Date().toISOString(), new Date(Date.now() + 7 * 86_400_000).toISOString(), new Date(Date.now() - 30 * 86_400_000).toISOString(), tenantId)
      .first<Record<string, number | null>>(),
    db
      .prepare(
        `SELECT DISTINCT h.channel, h.chat_id AS chatId, h.reason, h.created_at AS createdAt, c.id AS contactId, c.name
         FROM handoffs h LEFT JOIN contacts c ON c.tenant_id = h.tenant_id AND c.channel = h.channel AND c.chat_id = h.chat_id
         WHERE h.tenant_id = ? AND h.resolved_at IS NULL AND h.channel <> 'debug' ORDER BY h.created_at LIMIT 10`,
      )
      .bind(tenantId)
      .all(),
    getVerticalIdForTenant(db, tenantId),
  ]);
  const counts = new Map(stages.results.map((s) => [s.stage, s.count]));
  return c.json({
    verticalId,
    contacts: { total: totals?.contacts ?? 0, new30d: totals?.new_30d ?? 0, active30d: totals?.active_30d ?? 0 },
    funnel: settings.stages.map((s) => ({ ...s, count: counts.get(s.id) ?? 0 })),
    appointments: {
      booked30d: appts?.booked_30d ?? 0,
      next7d: appts?.next_7d ?? 0,
      confirmed7d: appts?.confirmed_7d ?? 0,
      attended30d: appts?.attended_30d ?? 0,
      missed30d: appts?.missed_30d ?? 0,
    },
    needsAttention: attention.results,
  });
});

crmApp.get("/transcript/:channel/:chatId", async (c) => {
  const ref = { tenantId: c.get("tenantId"), channel: c.req.param("channel"), chatId: c.req.param("chatId") };
  const [messages, images, paused, contact] = await Promise.all([
    getTranscript(c.env.DB, ref),
    listChatImages(c.env.DB, ref),
    isPaused(c.env.DB, ref),
    getContactByRef(c.env.DB, ref),
  ]);
  return c.json({
    messages: messages.map((m) => (images.has(m.id) ? { ...m, imageId: images.get(m.id) } : m)),
    paused,
    contactId: contact?.id ?? null,
    windowOpen: contact ? isWindowOpen(contact) : true,
    canSendImages: Boolean(getChannelProvider(ref.channel)?.sendPhoto),
  });
});

// --- Contactos -----------------------------------------------------------

crmApp.post("/contacts/search", async (c) => {
  const body = await c.req.json<{ segment?: Segment; limit?: number; offset?: number }>();
  const limit = Math.min(Math.max(Number(body.limit) || 50, 1), 200);
  return c.json(await listContacts(c.env.DB, c.get("tenantId"), cleanSegment(body.segment), limit, Math.max(Number(body.offset) || 0, 0)));
});

const MAX_IMPORT = 500;

crmApp.post("/contacts/import", async (c) => {
  const body = await c.req.json<{ rows?: ImportRow[]; tag?: string; consent?: boolean }>();
  if (body.consent !== true) return c.json({ error: "Confirma que estas personas aceptaron recibir mensajes tuyos por WhatsApp" }, 400);
  if (!Array.isArray(body.rows) || body.rows.length === 0) return c.json({ error: "La lista está vacía" }, 400);
  if (body.rows.length > MAX_IMPORT) return c.json({ error: `Importa hasta ${MAX_IMPORT} contactos por vez` }, 400);
  const rows = body.rows.map((r) => ({ name: String(r?.name ?? "").slice(0, 120), phone: String(r?.phone ?? ""), email: String(r?.email ?? "").slice(0, 200) }));
  return c.json(await importContacts(c.env.DB, c.get("tenantId"), rows, body.tag ?? null));
});

crmApp.get("/contacts/by-chat/:channel/:chatId", async (c) => {
  const row = await c.env.DB.prepare("SELECT id FROM contacts WHERE tenant_id = ? AND channel = ? AND chat_id = ?")
    .bind(c.get("tenantId"), c.req.param("channel"), c.req.param("chatId"))
    .first<{ id: number }>();
  return row ? c.json({ id: row.id }) : c.json({ error: "Sin ficha" }, 404);
});

crmApp.get("/contacts/:id", async (c) => {
  const db = c.env.DB;
  const tenantId = c.get("tenantId");
  const contact = await getContact(db, tenantId, Number(c.req.param("id")));
  if (!contact) return c.json({ error: "Contacto no encontrado" }, 404);
  const [tags, fields, notes, appointments, runs] = await Promise.all([
    getTags(db, contact.id),
    getFields(db, contact.id),
    listNotes(db, tenantId, contact.id),
    db
      .prepare(
        `SELECT id, start_utc AS startUtc, summary, staff_member AS staffMember, attended, rating, confirmed_at AS confirmedAt, reschedule_requested_at AS rescheduleRequestedAt
         FROM appointments WHERE tenant_id = ? AND channel = ? AND chat_id = ? ORDER BY start_utc DESC LIMIT 20`,
      )
      .bind(tenantId, contact.channel, contact.chatId)
      .all(),
    db
      .prepare(
        `SELECT r.id, f.name, r.status, r.error, r.created_at AS createdAt, r.resume_at AS resumeAt FROM flow_runs r JOIN flows f ON f.id = r.flow_id
         WHERE r.contact_id = ? AND r.tenant_id = ? ORDER BY r.id DESC LIMIT 10`,
      )
      .bind(contact.id, tenantId)
      .all(),
  ]);
  return c.json({ contact: { ...contact, tags, fields }, notes, appointments: appointments.results, runs: runs.results });
});

crmApp.put("/contacts/:id", async (c) => {
  const db = c.env.DB;
  const tenantId = c.get("tenantId");
  const contact = await getContact(db, tenantId, Number(c.req.param("id")));
  if (!contact) return c.json({ error: "Contacto no encontrado" }, 404);
  const body = await c.req.json<{
    name?: string | null;
    phone?: string | null;
    email?: string | null;
    stage?: string;
    optedOut?: boolean;
    promoConsent?: boolean;
    fields?: Record<string, string | null>;
    addTags?: string[];
    removeTags?: string[];
  }>();
  const settings = await getCrmSettings(db, tenantId);
  if (body.stage !== undefined && !settings.stages.some((s) => s.id === body.stage)) return c.json({ error: "Etapa no válida" }, 400);

  // Se valida todo antes de escribir: un campo malo no deja medio guardado.
  const fieldUpdates: [string, string | null][] = [];
  for (const [key, raw] of Object.entries(body.fields ?? {})) {
    const def = settings.fields.find((f) => f.key === key);
    if (!def) return c.json({ error: `El campo "${key}" no existe` }, 400);
    if (!raw?.trim()) {
      fieldUpdates.push([key, null]);
      continue;
    }
    const value = normalizeFieldValue(def.type, raw);
    if (!value) return c.json({ error: def.type === "date" ? `${def.label}: usa una fecha válida` : `${def.label}: usa un número` }, 400);
    fieldUpdates.push([key, value]);
  }
  await updateContact(db, tenantId, contact.id, {
    name: body.name,
    phone: body.phone,
    email: body.email,
    stage: body.stage,
    optedOut: typeof body.optedOut === "boolean" ? body.optedOut : undefined,
    optIn: body.promoConsent === true ? "manual" : undefined,
  });
  for (const [key, value] of fieldUpdates) await setField(db, tenantId, contact.id, key, value);
  for (const tag of strings(body.removeTags)) await removeTag(db, tenantId, contact.id, tag);
  for (const tag of strings(body.addTags)) await addTag(db, tenantId, contact.id, tag);
  return c.json({ ok: true });
});

crmApp.delete("/contacts/:id", async (c) => {
  const contact = await getContact(c.env.DB, c.get("tenantId"), Number(c.req.param("id")));
  if (!contact) return c.json({ error: "Contacto no encontrado" }, 404);
  await deleteContact(c.env.DB, contact);
  return c.json({ ok: true });
});

crmApp.post("/contacts/:id/notes", async (c) => {
  const contact = await getContact(c.env.DB, c.get("tenantId"), Number(c.req.param("id")));
  if (!contact) return c.json({ error: "Contacto no encontrado" }, 404);
  const body = await c.req.json<{ body?: string }>();
  if (!body.body?.trim()) return c.json({ error: "Escribe la nota" }, 400);
  await addNote(c.env.DB, c.get("tenantId"), contact.id, body.body);
  return c.json({ ok: true }, 201);
});

crmApp.post("/contacts/:id/run-flow", async (c) => {
  const db = c.env.DB;
  const tenantId = c.get("tenantId");
  const body = await c.req.json<{ flowId?: number }>();
  const [contact, flow] = await Promise.all([getContact(db, tenantId, Number(c.req.param("id"))), getFlow(db, tenantId, Number(body.flowId))]);
  if (!contact || !flow) return c.json({ error: "Contacto o flujo no encontrado" }, 404);
  if (!flow.active) return c.json({ error: "Activa el flujo antes de enviarlo" }, 400);
  if (!(await enqueueRun(db, flow, contact.id))) return c.json({ error: "Este contacto ya está dentro de ese flujo" }, 409);
  return c.json({ ok: true });
});

crmApp.put("/appointments/:id", async (c) => {
  const db = c.env.DB;
  const tenantId = c.get("tenantId");
  const body = await c.req.json<{ attended?: boolean | null; confirmed?: boolean }>();
  const appt = await db
    .prepare("SELECT id, channel, chat_id FROM appointments WHERE tenant_id = ? AND id = ?")
    .bind(tenantId, Number(c.req.param("id")))
    .first<{ id: number; channel: string; chat_id: string }>();
  if (!appt) return c.json({ error: "Cita no encontrada" }, 404);
  if (body.attended !== undefined) {
    await db.prepare("UPDATE appointments SET attended = ? WHERE id = ?").bind(body.attended === null ? null : body.attended ? 1 : 0, appt.id).run();
    if (body.attended) await markContactAsClient(db, { tenantId, channel: appt.channel, chatId: appt.chat_id });
  }
  if (body.confirmed !== undefined) {
    await db.prepare(`UPDATE appointments SET confirmed_at = ${body.confirmed ? "datetime('now')" : "NULL"} WHERE id = ?`).bind(appt.id).run();
  }
  return c.json({ ok: true });
});

// --- Configuración -------------------------------------------------------

crmApp.get("/settings", async (c) => {
  const db = c.env.DB;
  const tenantId = c.get("tenantId");
  const [settings, tags, verticalId] = await Promise.all([getCrmSettings(db, tenantId), listTags(db, tenantId), getVerticalIdForTenant(db, tenantId)]);
  const kit = getKit(verticalId ?? "");
  return c.json({
    ...settings,
    tags,
    systemStages: SYSTEM_STAGES,
    suggestedTags: kit.suggestedTags,
    defaultReminderText: DEFAULT_REMINDER_TEXT,
    followupText: FOLLOWUP_TEXT,
  });
});

const slug = (label: string): string =>
  label
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);

function withIds<T extends { label: string }>(items: T[], idOf: (item: T) => string | undefined): { id: string; item: T }[] | null {
  const seen = new Set<string>();
  const out: { id: string; item: T }[] = [];
  for (const item of items) {
    const label = typeof item?.label === "string" ? item.label.trim() : "";
    const given = idOf(item);
    const id = given && /^[a-z0-9_]{1,40}$/.test(given) ? given : slug(label);
    if (!label || !id || seen.has(id)) return null;
    seen.add(id);
    out.push({ id, item: { ...item, label: label.slice(0, 60) } });
  }
  return out;
}

const RESERVED_FIELDS = new Set(["nombre", "nombre_completo", "telefono", "correo", "negocio", "fecha", "hora", "con"]);

crmApp.put("/settings", async (c) => {
  const db = c.env.DB;
  const tenantId = c.get("tenantId");
  const body = await c.req.json<Partial<CrmSettings>>();
  const next = await getCrmSettings(db, tenantId);

  if (body.stages) {
    const stages = withIds<Stage>(body.stages, (s) => s.id);
    if (!stages || stages.length > 10) return c.json({ error: "Revisa las etapas: necesitan nombre, sin repetir, máximo 10" }, 400);
    if (SYSTEM_STAGES.some((id) => !stages.some((s) => s.id === id))) return c.json({ error: "Las etapas que el sistema mueve solo se pueden renombrar, no quitar" }, 400);
    next.stages = stages.map(({ id, item }) => ({ id, label: item.label }));
  }
  if (body.fields) {
    const fields = withIds<FieldDef>(body.fields, (f) => f.key);
    if (!fields || fields.length > 30) return c.json({ error: "Revisa los campos: necesitan nombre, sin repetir, máximo 30" }, 400);
    if (fields.some((f) => RESERVED_FIELDS.has(f.id))) return c.json({ error: "Nombre, teléfono y correo ya existen en la ficha; usa otro nombre para ese campo" }, 400);
    next.fields = fields.map(({ id, item }) => ({ key: id, label: item.label, type: item.type === "date" || item.type === "number" ? item.type : "text" }));
  }
  if (typeof body.remindersEnabled === "boolean") next.remindersEnabled = body.remindersEnabled;
  if (body.reminderHours) {
    const hours = [...new Set(body.reminderHours.map(Number))].filter((h) => Number.isInteger(h) && h >= 1 && h <= 168);
    if (hours.length === 0 || hours.length > 3) return c.json({ error: "Elige de 1 a 3 recordatorios, entre 1 y 168 horas antes" }, 400);
    next.reminderHours = hours;
  }
  if (body.reminderText !== undefined) next.reminderText = body.reminderText?.trim().slice(0, 900) || null;
  if (body.reminderTemplate !== undefined) next.reminderTemplate = cleanTemplate(body.reminderTemplate);
  if (body.followupTemplate !== undefined) next.followupTemplate = cleanTemplate(body.followupTemplate);

  await saveCrmSettings(db, tenantId, next);
  if (body.stages) {
    // Quien estaba en una etapa eliminada vuelve al inicio, no desaparece.
    await db
      .prepare(`UPDATE contacts SET stage = 'nuevo' WHERE tenant_id = ? AND stage NOT IN (${next.stages.map(() => "?").join(",")})`)
      .bind(tenantId, ...next.stages.map((s) => s.id))
      .run();
  }
  return c.json({ ok: true });
});

// --- Plantillas de WhatsApp ----------------------------------------------

crmApp.get("/whatsapp-templates", async (c) => {
  const db = c.env.DB;
  const tenantId = c.get("tenantId");
  const verticalId = await getVerticalIdForTenant(db, tenantId);
  const withAppointments = getVerticalTemplate(verticalId ?? "")?.toolsEnabled.includes("bookAppointment") ?? false;
  let connected = true;
  let error: string | undefined;
  try {
    connected = await syncTemplates(db, tenantId);
  } catch (err) {
    error = `No se pudo actualizar desde Meta: ${(err as Error).message}`;
  }
  const [templates, presets] = await Promise.all([listTemplates(db, tenantId), listPresets(db, tenantId, withAppointments)]);
  return c.json({ connected, templates, presets, error });
});

crmApp.post("/whatsapp-templates", async (c) => {
  const body = await c.req.json<{ title?: string; category?: string; text?: string; buttons?: string[] }>();
  if (!body.title?.trim()) return c.json({ error: "Ponle un nombre a la plantilla" }, 400);
  try {
    const template = await createTemplate(c.env.DB, c.get("tenantId"), {
      title: body.title,
      category: body.category === "UTILITY" ? "UTILITY" : "MARKETING",
      text: String(body.text ?? ""),
      buttons: strings(body.buttons, 10),
    });
    return c.json({ template }, 201);
  } catch (err) {
    if (err instanceof TemplateError || err instanceof GraphError) return c.json({ error: err.message }, 400);
    throw err;
  }
});

crmApp.delete("/whatsapp-templates/:id", async (c) => {
  try {
    const removed = await removeTemplate(c.env.DB, c.get("tenantId"), Number(c.req.param("id")));
    return removed ? c.json({ ok: true }) : c.json({ error: "Plantilla no encontrada" }, 404);
  } catch (err) {
    if (err instanceof GraphError) return c.json({ error: err.message }, 400);
    throw err;
  }
});

// Retomar una conversación cerrada: pasadas 24 h solo sale una plantilla.
crmApp.post("/contacts/:id/send-template", async (c) => {
  const db = c.env.DB;
  const tenantId = c.get("tenantId");
  const contact = await getContact(db, tenantId, Number(c.req.param("id")));
  if (!contact) return c.json({ error: "Contacto no encontrado" }, 404);
  const template = cleanTemplate((await c.req.json<{ template?: WaTemplate }>()).template);
  const stored = template && (await listTemplates(db, tenantId)).find((t) => t.name === template.name && t.language === template.language);
  if (!template || !stored || stored.status !== "APPROVED") return c.json({ error: "Elige una plantilla aprobada" }, 400);
  if (isWindowOpen(contact)) return c.json({ error: "La conversación está abierta: escríbele directo, sin plantilla" }, 400);
  const vars = { contact, fields: await getFields(db, contact.id), businessName: await getBusinessName(db, tenantId) };
  const text = stored.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n: string) => fillVars(template.params[Number(n) - 1] ?? "", vars));
  const res = await deliver(db, contact, { text, template }, { sentBy: "human", marketing: stored.category === "MARKETING", vars });
  return res.ok ? c.json({ ok: true }) : c.json({ error: res.reason }, 400);
});

crmApp.post("/contacts/consent", async (c) => {
  const body = await c.req.json<{ segment?: Segment; attest?: boolean }>();
  if (body.attest !== true) return c.json({ error: "Confirma que estas personas aceptaron recibir promociones tuyas por WhatsApp" }, 400);
  return c.json({ updated: await recordConsent(c.env.DB, c.get("tenantId"), cleanSegment(body.segment)) });
});

// --- Flujos --------------------------------------------------------------

crmApp.get("/flows", async (c) => {
  const tenantId = c.get("tenantId");
  const [flows, verticalId] = await Promise.all([listFlows(c.env.DB, tenantId), getVerticalIdForTenant(c.env.DB, tenantId)]);
  const names = new Set(flows.map((f) => f.name));
  const templates = getKit(verticalId ?? "").flows.map((f) => ({ ...f, installed: names.has(f.name) }));
  return c.json({ flows, templates });
});

const readFlow = (body: Partial<FlowInput>): FlowInput => ({
  name: String(body.name ?? "").slice(0, 80),
  active: body.active === true,
  triggerType: body.triggerType ?? "manual",
  triggerConfig: body.triggerConfig ?? {},
  startNode: body.startNode ?? null,
  nodes: body.nodes ?? [],
});

crmApp.post("/flows", async (c) => {
  const input = readFlow(await c.req.json<Partial<FlowInput>>());
  const problem = validateFlow(input);
  if (problem) return c.json({ error: problem }, 400);
  return c.json({ ok: true, id: await createFlow(c.env.DB, c.get("tenantId"), input) }, 201);
});

crmApp.put("/flows/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!(await getFlow(c.env.DB, c.get("tenantId"), id))) return c.json({ error: "Flujo no encontrado" }, 404);
  const input = readFlow(await c.req.json<Partial<FlowInput>>());
  const problem = validateFlow(input);
  if (problem) return c.json({ error: problem }, 400);
  await updateFlow(c.env.DB, c.get("tenantId"), id, input);
  return c.json({ ok: true });
});

crmApp.delete("/flows/:id", async (c) => {
  await deleteFlow(c.env.DB, c.get("tenantId"), Number(c.req.param("id")));
  return c.json({ ok: true });
});

// --- Difusiones ----------------------------------------------------------

crmApp.get("/broadcasts", async (c) => {
  const tenantId = c.get("tenantId");
  const [broadcasts, settings] = await Promise.all([listBroadcasts(c.env.DB, tenantId), getTenantSettings(c.env.DB, tenantId)]);
  return c.json({
    broadcasts: broadcasts.map((b) => ({
      ...b,
      scheduledAtLocal: b.scheduledAt ? utcToLocalDateTimeString(parseSqlTime(b.scheduledAt).toISOString(), settings.timezone) : null,
    })),
  });
});

crmApp.post("/broadcasts/preview", async (c) => {
  const tenantId = c.get("tenantId");
  const body = await c.req.json<{ segment?: Segment; message?: string }>();
  const [audience, template] = await Promise.all([
    previewAudience(c.env.DB, tenantId, cleanSegment(body.segment)),
    body.message?.trim() ? findTemplateFor(c.env.DB, tenantId, body.message) : null,
  ]);
  return c.json({ ...audience, templateReady: template !== null });
});

crmApp.post("/broadcasts", async (c) => {
  const db = c.env.DB;
  const tenantId = c.get("tenantId");
  const body = await c.req.json<{ name?: string; message?: string; photoUrl?: string; segment?: Segment; whatsappTemplate?: WaTemplate; scheduledAt?: string }>();
  if (!body.name?.trim() || !body.message?.trim()) return c.json({ error: "Escribe un nombre y el mensaje" }, 400);
  if (body.message.length > 1000) return c.json({ error: "El mensaje admite hasta 1000 caracteres" }, 400);
  if (body.photoUrl?.trim() && !/^https:\/\/\S+$/.test(body.photoUrl.trim())) return c.json({ error: "La foto debe ser un enlace que empiece con https://" }, 400);
  const segment = cleanSegment(body.segment);
  const whatsappTemplate = cleanTemplate(body.whatsappTemplate);
  const audience = await previewAudience(db, tenantId, segment);
  if (audience.reachable + (whatsappTemplate ? audience.needsTemplate : 0) === 0) return c.json({ error: "Nadie en esta audiencia puede recibir el mensaje" }, 400);
  let when = new Date();
  if (body.scheduledAt) {
    const { timezone } = await getTenantSettings(db, tenantId);
    when = new Date(normalizeToUtcISOString(body.scheduledAt.length === 16 ? `${body.scheduledAt}:00` : body.scheduledAt, timezone));
    if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() - 60_000) return c.json({ error: "Elige una fecha y hora futura" }, 400);
  }
  const id = await createBroadcast(db, tenantId, {
    name: body.name.trim().slice(0, 80),
    message: body.message.trim(),
    photoUrl: body.photoUrl?.trim() || null,
    segment,
    whatsappTemplate,
    scheduledAt: sqlTime(when),
  });
  return c.json({ ok: true, id }, 201);
});

crmApp.post("/broadcasts/:id/cancel", async (c) => {
  const ok = await cancelBroadcast(c.env.DB, c.get("tenantId"), Number(c.req.param("id")));
  return ok ? c.json({ ok: true }) : c.json({ error: "Esa difusión ya terminó" }, 409);
});
