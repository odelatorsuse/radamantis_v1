import { isPaused } from "../handoff";
import { getTenantSettings } from "../tenants";
import { runBroadcasts } from "./broadcasts";
import { getContact, getFields } from "./contacts";
import { runFrom } from "./engine";
import { getFlow } from "./flows";
import { deliver } from "./outbound";
import { isQuietHour, runReminders } from "./reminders";
import { getBusinessName } from "./settings";
import { expireStaleRuns } from "./triggers";
import { parseSqlTime, sqlTime } from "./types";

const RUNS_PER_TICK = 20;

// Continúa los flujos cuya espera ya terminó.
export async function resumeDueRuns(db: D1Database, now: Date = new Date()): Promise<number> {
  const { results } = await db
    .prepare(
      `UPDATE flow_runs SET status = 'running', updated_at = datetime('now') WHERE id IN (
         SELECT id FROM flow_runs WHERE status = 'waiting_time' AND resume_at <= ? ORDER BY resume_at LIMIT ?)
       AND status = 'waiting_time' RETURNING id, tenant_id, flow_id, contact_id, node_id`,
    )
    .bind(sqlTime(now), RUNS_PER_TICK)
    .all<{ id: number; tenant_id: string; flow_id: number; contact_id: number; node_id: string }>();

  for (const run of results) {
    const [flow, contact, settings] = await Promise.all([
      getFlow(db, run.tenant_id, run.flow_id),
      getContact(db, run.tenant_id, run.contact_id),
      getTenantSettings(db, run.tenant_id),
    ]);
    if (!flow?.active || !contact) {
      await db.prepare("UPDATE flow_runs SET status = 'interrupted', error = 'Flujo apagado o contacto borrado' WHERE id = ?").bind(run.id).run();
      continue;
    }
    // De noche, o con una persona atendiendo, se pospone. Si el cliente acaba
    // de escribir está despierto: ahí la hora no importa.
    const activeNow = contact.lastInboundAt !== null && now.getTime() - parseSqlTime(contact.lastInboundAt).getTime() < 3600_000;
    const paused = await isPaused(db, { tenantId: contact.tenantId, channel: contact.channel, chatId: contact.chatId });
    if (paused || (!activeNow && isQuietHour(settings.timezone, now))) {
      await db
        .prepare("UPDATE flow_runs SET status = 'waiting_time', resume_at = ? WHERE id = ?")
        .bind(sqlTime(new Date(now.getTime() + 30 * 60_000)), run.id)
        .run();
      continue;
    }
    const businessName = await getBusinessName(db, run.tenant_id);
    await runFrom(
      {
        db,
        contact,
        businessName,
        async send(msg) {
          const vars = { contact, fields: await getFields(db, contact.id), businessName };
          // La ficha que se pide al agendar es parte de la cita; el resto lo
          // inicia el negocio y respeta la baja.
          const res = await deliver(db, contact, msg, { sentBy: "flow", marketing: flow.triggerType !== "appointment_booked", vars });
          if (!res.ok) throw new Error(res.reason);
        },
      },
      flow,
      run.id,
      run.node_id,
    );
  }
  return results.length;
}

// Cada pieza es independiente: que falle una no debe frenar a las demás.
export async function crmTick(db: D1Database, now: Date = new Date()): Promise<void> {
  const jobs: [string, () => Promise<unknown>][] = [
    ["corridas vencidas", () => expireStaleRuns(db, now)],
    ["flujos en espera", () => resumeDueRuns(db, now)],
    ["recordatorios", () => runReminders(db, now)],
    ["difusiones", () => runBroadcasts(db)],
  ];
  for (const [name, job] of jobs) {
    try {
      await job();
    } catch (err) {
      console.error(`CRM: falló ${name}:`, err);
    }
  }
}
