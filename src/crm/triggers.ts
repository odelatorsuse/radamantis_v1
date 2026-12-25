import { utcToLocalDateTimeString } from "../calendar/timezone";
import { listActiveFlows } from "./flows";
import { sqlTime, type Flow } from "./types";

// Los disparos que no vienen de un mensaje se encolan como corridas "en
// espera" con fecha de ahora: las toma el cron (≤1 min). Así una etiqueta
// puesta por un flujo nunca ejecuta otro flujo de forma recursiva.
export async function enqueueRun(db: D1Database, flow: Flow, contactId: number, dedupeKey: string | null = null): Promise<boolean> {
  if (!flow.startNode) return false;
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO flow_runs (tenant_id, flow_id, contact_id, status, node_id, resume_at, dedupe_key)
       SELECT ?, ?, ?, 'waiting_time', ?, datetime('now'), ?
       WHERE NOT EXISTS (
         SELECT 1 FROM flow_runs WHERE flow_id = ? AND contact_id = ? AND status IN ('running','waiting_reply','waiting_time'))`,
    )
    .bind(flow.tenantId, flow.id, contactId, flow.startNode, dedupeKey, flow.id, contactId)
    .run();
  return res.meta.changes > 0;
}

export async function startTagFlows(db: D1Database, tenantId: string, contactId: number, tag: string): Promise<void> {
  for (const flow of await listActiveFlows(db, tenantId, "tag_added")) {
    if (flow.triggerConfig.tag?.trim().toLowerCase() === tag) await enqueueRun(db, flow, contactId);
  }
}

export async function startAppointmentFlows(db: D1Database, tenantId: string, contactId: number): Promise<void> {
  for (const flow of await listActiveFlows(db, tenantId, "appointment_booked")) await enqueueRun(db, flow, contactId);
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const DATE_FLOW_HOUR = 9;

// Flujos por fecha ("7 días antes de la próxima vacuna", "en su
// cumpleaños"): se revisan a partir de las 9:00 hora local; dedupe_key
// garantiza un solo disparo por contacto y fecha aunque el barrido repita.
export async function enqueueDateFlows(db: D1Database, now: Date = new Date()): Promise<number> {
  const { results: tenants } = await db
    .prepare(
      `SELECT DISTINCT f.tenant_id, COALESCE(s.timezone, 'America/Mexico_City') AS timezone
       FROM flows f LEFT JOIN tenant_settings s ON s.tenant_id = f.tenant_id
       WHERE f.active = 1 AND f.trigger_type = 'date_field'`,
    )
    .all<{ tenant_id: string; timezone: string }>();
  let queued = 0;
  for (const tenant of tenants) {
    const local = utcToLocalDateTimeString(now.toISOString(), tenant.timezone);
    if (Number(local.slice(11, 13)) < DATE_FLOW_HOUR) continue;
    const today = local.slice(0, 10);
    for (const flow of await listActiveFlows(db, tenant.tenant_id, "date_field")) {
      const { field, offsetDays = 0, yearly } = flow.triggerConfig;
      if (!field) continue;
      const target = addDays(today, -offsetDays);
      const { results } = await db
        .prepare(
          `SELECT contact_id FROM contact_fields WHERE tenant_id = ? AND key = ? AND ${yearly ? "substr(value, 6, 5) = ?" : "value = ?"} LIMIT 500`,
        )
        .bind(tenant.tenant_id, field, yearly ? target.slice(5) : target)
        .all<{ contact_id: number }>();
      for (const row of results) if (await enqueueRun(db, flow, row.contact_id, `fecha:${target}`)) queued += 1;
    }
  }
  return queued;
}

export async function expireStaleRuns(db: D1Database, now: Date = new Date()): Promise<void> {
  const dayAgo = sqlTime(new Date(now.getTime() - 24 * 3600_000));
  const tenMinutesAgo = sqlTime(new Date(now.getTime() - 10 * 60_000));
  await db.batch([
    db.prepare("UPDATE flow_runs SET status = 'interrupted', error = 'Sin respuesta en 24 h' WHERE status = 'waiting_reply' AND updated_at < ?").bind(dayAgo),
    // No se reintenta: reenviar un mensaje a medias es peor que perderlo.
    db.prepare("UPDATE flow_runs SET status = 'failed', error = 'Interrumpido a mitad de un paso' WHERE status = 'running' AND updated_at < ?").bind(tenMinutesAgo),
  ]);
}
