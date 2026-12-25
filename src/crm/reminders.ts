import { utcToLocalDateTimeString, weekdayNameEs } from "../calendar/timezone";
import { getTenantSettings } from "../tenants";
import { sendAlertToOwner } from "../vigilante";
import { advanceStage, getContactByRef, getFields } from "./contacts";
import { deliver } from "./outbound";
import { getBusinessName, getCrmSettings } from "./settings";
import { parseSqlTime, type Contact } from "./types";
import type { VarContext } from "./vars";
import { fillVars } from "./vars";

export const DEFAULT_REMINDER_TEXT = "Hola {{nombre}}, te recordamos tu cita en {{negocio}} el {{fecha}} a las {{hora}}. ¿Confirmas que vienes?";

export const REMINDER_BUTTONS = ["Confirmo", "Reagendar"];

const QUIET_FROM = 21;
const QUIET_UNTIL = 8;

export function isQuietHour(timeZone: string, now: Date): boolean {
  const hour = Number(utcToLocalDateTimeString(now.toISOString(), timeZone).slice(11, 13));
  return hour >= QUIET_FROM || hour < QUIET_UNTIL;
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export function appointmentVars(startUtc: string, timeZone: string, staffMember: string | null): Record<string, string> {
  const local = utcToLocalDateTimeString(startUtc, timeZone);
  return {
    fecha: `${weekdayNameEs(local)} ${Number(local.slice(8, 10))} de ${MONTHS[Number(local.slice(5, 7)) - 1]}`,
    hora: local.slice(11, 16),
    con: staffMember ?? "",
  };
}

interface AppointmentRow {
  id: number;
  tenant_id: string;
  channel: string;
  chat_id: string;
  start_utc: string;
  attendee_name: string;
  staff_member: string | null;
  created_at: string;
}

export interface ReminderResult {
  sent: number;
  skipped: number;
  errors: { appointmentId: number; error: string }[];
}

async function mark(db: D1Database, appt: AppointmentRow, hours: number, status: string, detail: string | null): Promise<boolean> {
  const res = await db
    .prepare("INSERT OR IGNORE INTO appointment_reminders (appointment_id, hours_before, tenant_id, status, detail) VALUES (?, ?, ?, ?, ?)")
    .bind(appt.id, hours, appt.tenant_id, status, detail)
    .run();
  return res.meta.changes > 0;
}

const MAX_PER_TICK = 20;

export async function runReminders(db: D1Database, now: Date = new Date()): Promise<ReminderResult> {
  const result: ReminderResult = { sent: 0, skipped: 0, errors: [] };
  const { results: tenants } = await db.prepare("SELECT tenant_id FROM crm_settings WHERE reminders_enabled = 1").all<{ tenant_id: string }>();

  for (const { tenant_id: tenantId } of tenants) {
    const [crm, settings, businessName] = await Promise.all([getCrmSettings(db, tenantId), getTenantSettings(db, tenantId), getBusinessName(db, tenantId)]);
    if (isQuietHour(settings.timezone, now) || crm.reminderHours.length === 0) continue;
    const hoursList = [...crm.reminderHours].sort((a, b) => a - b);
    const horizon = new Date(now.getTime() + hoursList[hoursList.length - 1] * 3600_000).toISOString();
    const { results: appts } = await db
      .prepare(
        `SELECT a.id, a.tenant_id, a.channel, a.chat_id, a.start_utc, a.attendee_name, a.staff_member, a.created_at
         FROM appointments a
         WHERE a.tenant_id = ? AND a.start_utc > ? AND a.start_utc <= ? AND a.reschedule_requested_at IS NULL
           AND (SELECT COUNT(*) FROM appointment_reminders r WHERE r.appointment_id = a.id) < ?
         ORDER BY a.start_utc LIMIT 100`,
      )
      .bind(tenantId, now.toISOString(), horizon, hoursList.length)
      .all<AppointmentRow>();

    for (const appt of appts) {
      if (result.sent + result.errors.length >= MAX_PER_TICK) return result;
      const start = new Date(appt.start_utc).getTime();
      const due = hoursList.filter((h) => start - now.getTime() <= h * 3600_000);
      // Si coinciden varios (24 h y 2 h), solo sale el más cercano; y si la
      // cita se agendó cuando ya faltaba menos, ese aviso no tiene sentido.
      let sendHours: number | null = null;
      for (const h of due) {
        const bookedLate = parseSqlTime(appt.created_at).getTime() > start - h * 3600_000;
        if (sendHours === null && !bookedLate) {
          if (await mark(db, appt, h, "enviando", null)) sendHours = h;
          else break;
        } else if (await mark(db, appt, h, "omitido", bookedLate ? "Se agendó con menos anticipación" : "Ya salió uno más cercano")) result.skipped += 1;
      }
      if (sendHours === null) continue;

      const ref = { tenantId, channel: appt.channel, chatId: appt.chat_id };
      const contact = await getContactByRef(db, ref);
      if (!contact) {
        await finish(db, appt.id, sendHours, "fallido", "Sin contacto asociado");
        result.errors.push({ appointmentId: appt.id, error: "Sin contacto asociado" });
        continue;
      }
      const vars: VarContext = {
        contact: { ...contact, name: contact.name ?? appt.attendee_name },
        fields: await getFields(db, contact.id),
        businessName,
        extra: appointmentVars(appt.start_utc, settings.timezone, appt.staff_member),
      };
      const sent = await deliver(
        db,
        contact,
        {
          text: fillVars(crm.reminderText || DEFAULT_REMINDER_TEXT, vars),
          buttons: [
            { id: `a:${appt.id}:ok`, title: REMINDER_BUTTONS[0] },
            { id: `a:${appt.id}:re`, title: REMINDER_BUTTONS[1] },
          ],
          template: crm.reminderTemplate,
          source: crm.reminderText || DEFAULT_REMINDER_TEXT,
        },
        // Un recordatorio de su propia cita es servicio, no promoción.
        { sentBy: "reminder", marketing: false, vars },
      );
      if (sent.ok) {
        await finish(db, appt.id, sendHours, "enviado", null, sent.messageId);
        result.sent += 1;
      } else {
        await finish(db, appt.id, sendHours, "fallido", sent.reason);
        result.errors.push({ appointmentId: appt.id, error: sent.reason });
      }
    }
  }
  return result;
}

async function finish(db: D1Database, appointmentId: number, hours: number, status: string, detail: string | null, messageId?: string): Promise<void> {
  await db
    .prepare("UPDATE appointment_reminders SET status = ?, detail = ?, message_id = ? WHERE appointment_id = ? AND hours_before = ?")
    .bind(status, detail, messageId ?? null, appointmentId, hours)
    .run();
}

const YES = /^(si|sí|sip|claro|confirmo|confirmado|confirmada|si confirmo|sí confirmo|ahi estare|ahí estaré|ok|va|👍|✅)[\s.!]*$/iu;
const RESCHEDULE = /^(no[\s.!]*$|(reagendar|cambiar|cancelar|no puedo|no podr[eé]|no voy a poder|no voy a ir)(?![\p{L}]))/iu;

export type ReminderReply = { kind: "none" } | { kind: "confirmed"; text: string } | { kind: "reschedule"; prompt: string };

// Respuesta a un recordatorio: botón, o texto cuando la plantilla no trae
// botones. Por texto solo cuenta si el recordatorio salió en las últimas 48 h
// y la cita sigue pendiente, para no confundir un "sí" de otra plática.
export async function handleReminderReply(db: D1Database, contact: Contact, text: string, payload: string | undefined, now: Date = new Date()): Promise<ReminderReply> {
  const tap = payload?.match(/^a:(\d+):(ok|re)$/);
  let answer: "ok" | "re" | null = tap ? (tap[2] as "ok" | "re") : null;
  if (!answer) {
    if (payload) return { kind: "none" };
    const clean = text.trim();
    answer = YES.test(clean) ? "ok" : RESCHEDULE.test(clean) ? "re" : null;
    if (!answer) return { kind: "none" };
  }
  const appt = await db
    .prepare(
      `SELECT a.id, a.start_utc, a.staff_member FROM appointments a
       WHERE a.tenant_id = ? AND a.channel = ? AND a.chat_id = ? AND a.start_utc > ?
         AND ${
           tap
             ? "a.id = ?"
             : `a.confirmed_at IS NULL AND a.reschedule_requested_at IS NULL AND EXISTS (
                  SELECT 1 FROM appointment_reminders r WHERE r.appointment_id = a.id AND r.status = 'enviado' AND r.created_at >= datetime('now', ?))`
         }
       ORDER BY a.start_utc LIMIT 1`,
    )
    .bind(contact.tenantId, contact.channel, contact.chatId, now.toISOString(), tap ? Number(tap[1]) : "-48 hours")
    .first<{ id: number; start_utc: string; staff_member: string | null }>();
  if (!appt) return { kind: "none" };

  const settings = await getTenantSettings(db, contact.tenantId);
  const { fecha, hora } = appointmentVars(appt.start_utc, settings.timezone, null);
  if (answer === "ok") {
    await db.prepare("UPDATE appointments SET confirmed_at = datetime('now'), reschedule_requested_at = NULL WHERE id = ?").bind(appt.id).run();
    return { kind: "confirmed", text: `¡Gracias por confirmar! Te esperamos el ${fecha} a las ${hora}.` };
  }
  await db.prepare("UPDATE appointments SET reschedule_requested_at = datetime('now'), confirmed_at = NULL WHERE id = ?").bind(appt.id).run();
  await sendAlertToOwner(db, contact.tenantId, `${contact.name ?? "Un cliente"} no puede asistir a su cita del ${fecha} a las ${hora} y quiere cambiarla. Libera ese horario en tu calendario.`);
  return { kind: "reschedule", prompt: `No puedo ir a mi cita del ${fecha} a las ${hora}. Quiero cambiarla a otro horario; ofréceme opciones.` };
}

export async function onAppointmentBooked(db: D1Database, contact: Contact, args: { name?: string; contact?: string; email?: string }): Promise<void> {
  const digits = (args.contact ?? "").replace(/\D/g, "");
  await db
    .prepare(
      `UPDATE contacts SET name = COALESCE(?, name), phone = COALESCE(phone, ?), email = COALESCE(email, ?), updated_at = datetime('now')
       WHERE tenant_id = ? AND id = ?`,
    )
    .bind(args.name?.trim() || null, digits.length >= 10 ? digits : null, args.email?.trim() || null, contact.tenantId, contact.id)
    .run();
  await advanceStage(db, contact.tenantId, contact.id, "agendado", ["nuevo", "interesado", "perdido"]);
}

