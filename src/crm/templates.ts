import { parseWhatsAppExternalId } from "../channels/whatsapp";
import { createWhatsAppTemplate, deleteWhatsAppTemplate, fetchWhatsAppTemplates, type GraphTemplate, type WhatsAppTemplateUpdate } from "../channels/whatsappApi";
import { getChannelExternalId, getVerticalIdForTenant } from "../tenants";
import { sendAlertToOwner } from "../vigilante";
import { getKit } from "./kits";
import { DEFAULT_REMINDER_TEXT, REMINDER_BUTTONS } from "./reminders";
import { getBusinessName, getCrmSettings } from "./settings";
import { parseJson, type FieldDef, type WaTemplate } from "./types";

// Plantillas de WhatsApp creadas desde la consola. El negocio escribe con las
// mismas {{variables}} del CRM; aquí se traducen a las {{1}}, {{2}} de Meta.

export type TemplateCategory = "UTILITY" | "MARKETING";
export const TEMPLATE_LANGUAGE = "es_MX";
export const OPT_OUT_BUTTON = "No más promociones";
const OPT_OUT_FOOTER = "Responde BAJA para no recibir promociones";

// Hueco que se llena al enviar, para plantillas que se reutilizan.
export const FREE_TEXT = "texto";

export class TemplateError extends Error {}

export interface TemplateDraft {
  title: string;
  category: TemplateCategory;
  text: string;
  buttons?: string[];
}

const SAMPLES: Record<string, string> = {
  nombre: "Ana",
  nombre_completo: "Ana López",
  telefono: "5512345678",
  correo: "ana@correo.com",
  fecha: "lunes 12 de enero",
  hora: "16:00",
  con: "Dra. Ruiz",
  mascota: "Luna",
  paciente: "Mateo",
  [FREE_TEXT]: "20% de descuento durante enero",
};

const VARIABLE = /\{\{\s*([\w-]+)\s*(?:\|([^}]*))?\}\}/g;

export interface CompiledTemplate {
  body: string;
  footer: string | null;
  buttons: string[];
  // Dato del CRM que llena cada {{n}}. Vacío = se escribe al enviar.
  params: string[];
  components: unknown[];
}

// Revisa las reglas de formato de Meta antes de mandar: un rechazo tarda
// horas en llegar y el motivo no siempre se entiende.
export function compileTemplate(draft: TemplateDraft, fields: FieldDef[], businessName: string): CompiledTemplate {
  const params: string[] = [];
  const samples: string[] = [];
  const body = draft.text
    .replace(/\r/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .replace(VARIABLE, (raw, key: string) => {
      // El nombre del negocio es fijo: escrito tal cual, Meta entiende mejor
      // quién escribe y la plantilla lleva una variable menos.
      if (key === "negocio") return businessName;
      const field = fields.find((f) => f.key === key);
      if (!field && !(key in SAMPLES)) throw new TemplateError(`No existe el dato {{${key}}}`);
      params.push(key === FREE_TEXT ? "" : raw);
      samples.push(SAMPLES[key] ?? (field?.type === "date" ? "15/03/2027" : field?.type === "number" ? "3" : "Ejemplo"));
      return `{{${params.length}}}`;
    });

  if (!body) throw new TemplateError("Escribe el mensaje de la plantilla");
  if (body.length > 1024) throw new TemplateError("El mensaje admite hasta 1024 caracteres");
  const edges = body.replace(/^[^\p{L}\p{N}{]+|[^\p{L}\p{N}}]+$/gu, "");
  if (/^\{\{\d+\}\}/.test(edges) || /\{\{\d+\}\}$/.test(edges)) throw new TemplateError("WhatsApp no acepta que el mensaje empiece o termine con un dato variable. Agrega una frase antes o después");
  if (/\}\}\s*\{\{/.test(body)) throw new TemplateError("Pon al menos una palabra entre dos datos variables");
  const words = body.replace(/\{\{\d+\}\}/g, " ").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  if (words < params.length * 2 + 1) throw new TemplateError("Hay demasiados datos variables para un mensaje tan corto. Agrega más texto");
  if (/https?:\/\/(wa\.me|api\.whatsapp\.com|bit\.ly|tinyurl\.com|t\.co)\b/i.test(body)) throw new TemplateError("WhatsApp rechaza enlaces acortados o de wa.me. Usa la dirección completa de tu sitio");

  const own = (draft.buttons ?? []).map((b) => b.trim()).filter(Boolean);
  if (own.length > 3) throw new TemplateError("Una plantilla admite hasta 3 botones");
  if (own.some((b) => b.length > 25 || /\{\{|\n/.test(b))) throw new TemplateError("Cada botón lleva hasta 25 caracteres, sin datos variables");
  if (new Set(own.map((b) => b.toLowerCase())).size !== own.length) throw new TemplateError("Hay dos botones iguales");

  // Toda promoción lleva cómo darse de baja, en el pie y en un botón.
  const marketing = draft.category === "MARKETING";
  const buttons = marketing && !own.includes(OPT_OUT_BUTTON) ? [...own, OPT_OUT_BUTTON] : own;
  const footer = marketing ? OPT_OUT_FOOTER : null;
  return {
    body,
    footer,
    buttons,
    params,
    components: [
      { type: "BODY", text: body, ...(samples.length ? { example: { body_text: [samples] } } : {}) },
      ...(footer ? [{ type: "FOOTER", text: footer }] : []),
      ...(buttons.length ? [{ type: "BUTTONS", buttons: buttons.map((text) => ({ type: "QUICK_REPLY", text })) }] : []),
    ],
  };
}

function templateName(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  // Meta no deja reutilizar el nombre de una plantilla borrada por 30 días.
  return `${slug || "plantilla"}_${Date.now().toString(36)}`;
}

interface TemplateRow {
  id: number;
  waba_id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  reason: string | null;
  body: string;
  footer: string | null;
  buttons: string;
  param_count: number;
  usable: number;
  source_text: string | null;
  params: string | null;
}

export interface StoredTemplate {
  id: number;
  name: string;
  language: string;
  category: string;
  status: string;
  reason: string | null;
  body: string;
  footer: string | null;
  buttons: string[];
  paramCount: number;
  usable: boolean;
  sourceText: string | null;
  params: string[] | null;
}

const mapRow = (r: TemplateRow): StoredTemplate => ({
  id: r.id,
  name: r.name,
  language: r.language,
  category: r.category,
  status: r.status,
  reason: explainReason(r.reason),
  body: r.body,
  footer: r.footer,
  buttons: parseJson<string[]>(r.buttons, []),
  paramCount: r.param_count,
  usable: r.usable === 1,
  sourceText: r.source_text,
  params: parseJson<string[] | null>(r.params, null),
});

const REASONS: Record<string, string> = {
  ABUSIVE_CONTENT: "Meta consideró el contenido abusivo",
  INVALID_FORMAT: "El formato no cumple: revisa datos variables y signos",
  INCORRECT_CATEGORY: "Meta la considera promoción. Vuelve a crearla con ese tipo",
  TAG_CONTENT_MISMATCH: "Meta la considera de otro tipo. Vuelve a crearla con el tipo correcto",
  PROMOTIONAL: "Meta la considera promoción. Vuelve a crearla con ese tipo",
  SCAM: "Meta la marcó como posible engaño",
};
const explainReason = (reason: string | null): string | null => (!reason || reason === "NONE" ? null : (REASONS[reason] ?? reason));

export async function listTemplates(db: D1Database, tenantId: string): Promise<StoredTemplate[]> {
  const { results } = await db.prepare("SELECT * FROM wa_templates WHERE tenant_id = ? ORDER BY updated_at DESC, id DESC").bind(tenantId).all<TemplateRow>();
  return results.map(mapRow);
}

async function credentials(db: D1Database, tenantId: string): Promise<{ wabaId: string; accessToken: string } | null> {
  const externalId = await getChannelExternalId(db, tenantId, "whatsapp");
  return externalId ? parseWhatsAppExternalId(externalId) : null;
}

export async function createTemplate(db: D1Database, tenantId: string, draft: TemplateDraft): Promise<StoredTemplate> {
  const creds = await credentials(db, tenantId);
  if (!creds) throw new TemplateError("Conecta WhatsApp en Canales antes de crear plantillas");
  const [settings, businessName] = await Promise.all([getCrmSettings(db, tenantId), getBusinessName(db, tenantId)]);
  const compiled = compileTemplate(draft, settings.fields, businessName);
  const name = templateName(draft.title);
  const created = await createWhatsAppTemplate(creds.wabaId, creds.accessToken, { name, language: TEMPLATE_LANGUAGE, category: draft.category, components: compiled.components });
  const row = await db
    .prepare(
      `INSERT INTO wa_templates (tenant_id, waba_id, name, language, category, status, body, footer, buttons, param_count, source_text, params)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    )
    .bind(
      tenantId,
      creds.wabaId,
      name,
      TEMPLATE_LANGUAGE,
      created.category ?? draft.category,
      created.status ?? "PENDING",
      compiled.body,
      compiled.footer,
      JSON.stringify(compiled.buttons),
      compiled.params.length,
      draft.text.trim(),
      JSON.stringify(compiled.params),
    )
    .first<TemplateRow>();
  return mapRow(row!);
}

export async function removeTemplate(db: D1Database, tenantId: string, id: number): Promise<boolean> {
  const row = await db.prepare("SELECT name FROM wa_templates WHERE tenant_id = ? AND id = ?").bind(tenantId, id).first<{ name: string }>();
  const creds = await credentials(db, tenantId);
  if (!row || !creds) return false;
  // Meta borra todos los idiomas que comparten nombre.
  await deleteWhatsAppTemplate(creds.wabaId, creds.accessToken, row.name);
  await db.prepare("DELETE FROM wa_templates WHERE tenant_id = ? AND name = ?").bind(tenantId, row.name).run();
  return true;
}

function describe(t: GraphTemplate) {
  const parts = t.components ?? [];
  const body = parts.find((c) => c.type === "BODY")?.text ?? "";
  const buttons = parts.find((c) => c.type === "BUTTONS")?.buttons ?? [];
  const usable =
    t.category !== "AUTHENTICATION" &&
    !/\{\{\s*[a-z_]/i.test(body) &&
    !parts.some((c) => (c.type === "HEADER" && (c.format !== "TEXT" || /\{\{/.test(c.text ?? ""))) || c.type === "CAROUSEL") &&
    !buttons.some((b) => /\{\{/.test(b.url ?? "") || !["QUICK_REPLY", "URL", "PHONE_NUMBER"].includes(b.type ?? "QUICK_REPLY"));
  return {
    body,
    usable,
    footer: parts.find((c) => c.type === "FOOTER")?.text ?? null,
    // Solo cuentan los de respuesta, y solo si van primero: su posición es la
    // que identifica cuál se tocó.
    buttons: buttons.every((b) => (b.type ?? "QUICK_REPLY") === "QUICK_REPLY") ? buttons.map((b) => b.text ?? "") : [],
    paramCount: new Set(body.match(/\{\{\s*\d+\s*\}\}/g) ?? []).size,
  };
}

// Trae de Meta el estado de todas, incluidas las hechas fuera de la consola.
export async function syncTemplates(db: D1Database, tenantId: string): Promise<boolean> {
  const creds = await credentials(db, tenantId);
  if (!creds) return false;
  const remote = await fetchWhatsAppTemplates(creds.wabaId, creds.accessToken);
  const statements = remote.map((t) => {
    const d = describe(t);
    return db
      .prepare(
        `INSERT INTO wa_templates (tenant_id, waba_id, name, language, category, status, reason, body, footer, buttons, param_count, usable)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (tenant_id, name, language) DO UPDATE SET waba_id = excluded.waba_id, category = excluded.category, status = excluded.status, reason = excluded.reason,
           body = excluded.body, footer = excluded.footer, buttons = excluded.buttons, param_count = excluded.param_count, usable = excluded.usable`,
      )
      .bind(tenantId, creds.wabaId, t.name, t.language, t.category, t.status, t.rejected_reason ?? null, d.body, d.footer, JSON.stringify(d.buttons), d.paramCount, d.usable ? 1 : 0);
  });
  for (let i = 0; i < statements.length; i += 50) await db.batch(statements.slice(i, i + 50));
  // Las que ya no están en Meta se borran, salvo una recién creada que
  // todavía no aparece en su lista. También las de una cuenta anterior.
  const known = new Set(remote.map((t) => `${t.name}|${t.language}`));
  const { results: local } = await db
    .prepare("SELECT id, name, language, waba_id, created_at < datetime('now', '-10 minutes') AS old FROM wa_templates WHERE tenant_id = ?")
    .bind(tenantId)
    .all<{ id: number; name: string; language: string; waba_id: string; old: number }>();
  const gone = local.filter((r) => !known.has(`${r.name}|${r.language}`) && (r.old || r.waba_id !== creds.wabaId));
  if (gone.length) await db.batch(gone.map((r) => db.prepare("DELETE FROM wa_templates WHERE id = ? AND tenant_id = ?").bind(r.id, tenantId)));
  return true;
}

// Aviso de Meta: cambió el estado o el tipo de una plantilla.
export async function applyTemplateUpdate(db: D1Database, update: WhatsAppTemplateUpdate): Promise<void> {
  const { results } = await db
    .prepare(
      `UPDATE wa_templates SET status = COALESCE(?, status), reason = CASE WHEN ? IS NULL THEN reason ELSE ? END, category = COALESCE(?, category), updated_at = datetime('now')
       WHERE waba_id = ? AND name = ? AND language = ? RETURNING *, tenant_id`,
    )
    .bind(update.status ?? null, update.status ?? null, update.reason ?? null, update.category ?? null, update.wabaId, update.name, update.language)
    .all<TemplateRow & { tenant_id: string }>();
  for (const row of results) {
    const t = mapRow(row);
    const text = {
      APPROVED: `WhatsApp aprobó tu plantilla «${t.body.slice(0, 80)}». Ya se puede enviar.`,
      REJECTED: `WhatsApp rechazó tu plantilla «${t.body.slice(0, 80)}»${t.reason ? `: ${t.reason}` : ""}.`,
      PAUSED: `WhatsApp pausó tu plantilla «${t.body.slice(0, 80)}» porque varias personas la reportaron o la ignoraron.`,
      DISABLED: `WhatsApp desactivó tu plantilla «${t.body.slice(0, 80)}» por baja calidad.`,
    }[update.status ?? ""];
    if (text) await sendAlertToOwner(db, row.tenant_id, text);
  }
}

// Plantilla aprobada que dice exactamente lo mismo que el mensaje: así basta
// con crearla desde el texto, sin elegirla en cada lugar.
export async function findTemplateFor(db: D1Database, tenantId: string, sourceText: string): Promise<WaTemplate | null> {
  const row = await db
    .prepare("SELECT * FROM wa_templates WHERE tenant_id = ? AND status = 'APPROVED' AND usable = 1 AND source_text = ? ORDER BY id DESC LIMIT 1")
    .bind(tenantId, sourceText.trim())
    .first<TemplateRow>();
  if (!row) return null;
  const t = mapRow(row);
  if (t.params?.some((p) => !p)) return null;
  return { name: t.name, language: t.language, params: t.params ?? [], buttons: t.buttons };
}

export const FOLLOWUP_TEXT = "Hola {{nombre}}, ¿pudiste asistir a tu cita del {{fecha}} en {{negocio}}? Si no, te ayudamos a cambiarla. Si viniste, cuéntanos del 1 al 5 cómo te fue.";

export interface TemplatePreset extends TemplateDraft {
  hint: string;
}

// Listas para mandar a aprobación: las de citas, una promoción reutilizable y
// las de los avisos por fecha del giro (vacuna, control, renovación).
export async function listPresets(db: D1Database, tenantId: string, withAppointments: boolean): Promise<TemplatePreset[]> {
  const [settings, verticalId] = await Promise.all([getCrmSettings(db, tenantId), getVerticalIdForTenant(db, tenantId)]);
  const appointments: TemplatePreset[] = withAppointments
    ? [
        { title: "Recordatorio de cita", category: "UTILITY", text: settings.reminderText || DEFAULT_REMINDER_TEXT, buttons: REMINDER_BUTTONS, hint: "Sale antes de cada cita." },
        { title: "Seguimiento de cita", category: "UTILITY", text: FOLLOWUP_TEXT, hint: "Sale después de cada cita." },
      ]
    : [];
  const fromKit = getKit(verticalId ?? "").flows.flatMap((f): TemplatePreset[] => {
    const first = f.nodes.find((n) => n.id === f.startNode);
    if (f.triggerType !== "date_field" || first?.type !== "message") return [];
    // Invitar a agendar es, para Meta, promoción aunque sea una vacuna.
    return [{ title: f.name.replace(/\s*\(.*\)$/, ""), category: "MARKETING", text: first.text, buttons: first.buttons?.map((b) => b.title), hint: "La usa la automatización del mismo nombre." }];
  });
  return [
    ...appointments,
    ...fromKit,
    {
      title: "Promoción",
      category: "MARKETING",
      text: `Hola {{nombre}}, en {{negocio}} tenemos algo para ti: {{${FREE_TEXT}}}. Contesta este mensaje y te damos los detalles.`,
      buttons: ["Me interesa"],
      hint: "Para difusiones: el texto de la promoción lo escribes en cada envío.",
    },
  ];
}
