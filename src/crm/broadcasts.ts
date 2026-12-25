import { listSupportedChannels } from "../channels/registry";
import { isPaused } from "../handoff";
import { buildSegmentWhere, getContact, getFields } from "./contacts";
import { deliver } from "./outbound";
import { getBusinessName } from "./settings";
import { parseJson, type Segment, type WaTemplate } from "./types";
import { fillVars } from "./vars";

export interface Broadcast {
  id: number;
  tenantId: string;
  name: string;
  message: string;
  photoUrl: string | null;
  segment: Segment;
  whatsappTemplate: WaTemplate | null;
  status: "borrador" | "programada" | "enviando" | "enviada" | "cancelada";
  scheduledAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

interface BroadcastRow {
  id: number;
  tenant_id: string;
  name: string;
  message: string;
  photo_url: string | null;
  segment: string;
  whatsapp_template: string | null;
  status: string;
  scheduled_at: string | null;
  finished_at: string | null;
  created_at: string;
}

const mapBroadcast = (r: BroadcastRow): Broadcast => ({
  id: r.id,
  tenantId: r.tenant_id,
  name: r.name,
  message: r.message,
  photoUrl: r.photo_url,
  segment: parseJson<Segment>(r.segment, {}),
  whatsappTemplate: parseJson<WaTemplate | null>(r.whatsapp_template, null),
  status: r.status as Broadcast["status"],
  scheduledAt: r.scheduled_at,
  finishedAt: r.finished_at,
  createdAt: r.created_at,
});

export interface BroadcastStats {
  total: number;
  sent: number;
  skipped: number;
  failed: number;
  replied: number;
  // Según los acuses del canal; 0 si el canal no los manda.
  delivered: number;
  read: number;
  // Motivos de los que no salieron, para que el negocio sepa qué corregir.
  reasons: { detail: string; count: number }[];
}

export async function listBroadcasts(db: D1Database, tenantId: string): Promise<(Broadcast & { stats: BroadcastStats })[]> {
  const [{ results: rows }, { results: stats }, { results: reasons }] = await Promise.all([
    db.prepare("SELECT * FROM broadcasts WHERE tenant_id = ? ORDER BY id DESC LIMIT 50").bind(tenantId).all<BroadcastRow>(),
    db
      .prepare(
        `SELECT r.broadcast_id, COUNT(*) AS total, SUM(r.status = 'enviado') AS sent, SUM(r.status = 'omitido') AS skipped, SUM(r.status = 'fallido') AS failed,
           SUM(r.receipt IN ('delivered','read')) AS delivered, SUM(r.receipt = 'read') AS read,
           SUM(r.status = 'enviado' AND EXISTS (
             SELECT 1 FROM messages m JOIN contacts c ON c.id = r.contact_id
             WHERE m.tenant_id = c.tenant_id AND m.channel = c.channel AND m.chat_id = c.chat_id AND m.role = 'user'
               AND m.created_at > r.sent_at AND m.created_at <= datetime(r.sent_at, '+3 days'))) AS replied
         FROM broadcast_recipients r WHERE r.tenant_id = ? GROUP BY r.broadcast_id`,
      )
      .bind(tenantId)
      .all<{ broadcast_id: number; total: number; sent: number; skipped: number; failed: number; replied: number; delivered: number; read: number }>(),
    db
      .prepare(
        `SELECT broadcast_id, detail, COUNT(*) AS count FROM broadcast_recipients
         WHERE tenant_id = ? AND status IN ('omitido','fallido') AND detail IS NOT NULL GROUP BY broadcast_id, detail ORDER BY count DESC`,
      )
      .bind(tenantId)
      .all<{ broadcast_id: number; detail: string; count: number }>(),
  ]);
  const byId = new Map(stats.map((s) => [s.broadcast_id, s]));
  return rows.map((row) => {
    const s = byId.get(row.id);
    return {
      ...mapBroadcast(row),
      stats: {
        total: s?.total ?? 0,
        sent: s?.sent ?? 0,
        skipped: s?.skipped ?? 0,
        failed: s?.failed ?? 0,
        replied: s?.replied ?? 0,
        delivered: s?.delivered ?? 0,
        read: s?.read ?? 0,
        reasons: reasons.filter((r) => r.broadcast_id === row.id).slice(0, 5).map(({ detail, count }) => ({ detail, count })),
      },
    };
  });
}

export async function createBroadcast(
  db: D1Database,
  tenantId: string,
  input: { name: string; message: string; photoUrl: string | null; segment: Segment; whatsappTemplate: WaTemplate | null; scheduledAt: string },
): Promise<number> {
  const row = await db
    .prepare(
      `INSERT INTO broadcasts (tenant_id, name, message, photo_url, segment, whatsapp_template, status, scheduled_at)
       VALUES (?, ?, ?, ?, ?, ?, 'programada', ?) RETURNING id`,
    )
    .bind(
      tenantId,
      input.name,
      input.message,
      input.photoUrl,
      JSON.stringify(input.segment),
      input.whatsappTemplate ? JSON.stringify(input.whatsappTemplate) : null,
      input.scheduledAt,
    )
    .first<{ id: number }>();
  return row!.id;
}

// Detiene lo que falte por salir; lo ya enviado no se puede retirar.
export async function cancelBroadcast(db: D1Database, tenantId: string, id: number): Promise<boolean> {
  const res = await db
    .prepare("UPDATE broadcasts SET status = 'cancelada', finished_at = datetime('now') WHERE tenant_id = ? AND id = ? AND status IN ('programada','enviando')")
    .bind(tenantId, id)
    .run();
  if (res.meta.changes === 0) return false;
  await db
    .prepare("UPDATE broadcast_recipients SET status = 'omitido', detail = 'Difusión cancelada' WHERE broadcast_id = ? AND tenant_id = ? AND status = 'pendiente'")
    .bind(id, tenantId)
    .run();
  return true;
}

export interface AudiencePreview {
  total: number;
  reachable: number;
  optedOut: number;
  needsTemplate: number;
  // Fuera de la ventana y sin permiso registrado para promociones.
  needsConsent: number;
  unreachable: number;
}

// Mismo criterio que deliver(), en una sola consulta: cuántos lo recibirán.
export async function previewAudience(db: D1Database, tenantId: string, segment: Segment): Promise<AudiencePreview> {
  const { where, params } = buildSegmentWhere(tenantId, segment);
  // Los nombres de canal salen del registro, no de datos de usuario.
  const channels = listSupportedChannels();
  const list = (test: (p: (typeof channels)[number]) => unknown) => `(${channels.filter(test).map((p) => `'${p.channel}'`).join(",")})`;
  const closed = channels
    .filter((p) => p.policy)
    .map((p) => `(c.channel = '${p.channel}' AND COALESCE(c.last_inbound_at, '') <= datetime('now', '-${p.policy!.windowHours} hours'))`)
    .join(" OR ");
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS total,
         SUM(kind = 'baja') AS opted_out, SUM(kind = 'libre') AS reachable, SUM(kind = 'permiso') AS needs_consent,
         SUM(kind = 'plantilla') AS needs_template, SUM(kind = 'no') AS unreachable
       FROM (SELECT CASE
               WHEN c.opted_out_at IS NOT NULL THEN 'baja'
               WHEN c.channel IN ${list((p) => p.synchronous)} THEN 'no'
               WHEN NOT (${closed}) THEN 'libre'
               WHEN c.channel NOT IN ${list((p) => p.sendTemplate)} THEN 'no'
               WHEN c.opt_in_at IS NULL AND c.channel IN ${list((p) => p.policy?.marketingOptIn)} THEN 'permiso'
               ELSE 'plantilla' END AS kind
             FROM contacts c WHERE ${where})`,
    )
    .bind(...params)
    .first<Record<string, number | null>>();
  return {
    total: row?.total ?? 0,
    reachable: row?.reachable ?? 0,
    optedOut: row?.opted_out ?? 0,
    needsTemplate: row?.needs_template ?? 0,
    needsConsent: row?.needs_consent ?? 0,
    unreachable: row?.unreachable ?? 0,
  };
}

// Cloudflare Free permite 50 peticiones externas por ejecución; con foto son
// dos por persona. ~20 por minuto = 1,200 por hora.
const BATCH = 20;

export async function runBroadcasts(db: D1Database): Promise<{ sent: number; skipped: number; failed: number }> {
  const totals = { sent: 0, skipped: 0, failed: 0 };

  // La audiencia se congela al arrancar, no al programar: quien se sumó o se
  // dio de baja entre tanto cuenta.
  const { results: due } = await db
    .prepare("UPDATE broadcasts SET status = 'enviando' WHERE status = 'programada' AND scheduled_at <= datetime('now') RETURNING *")
    .all<BroadcastRow>();
  for (const row of due) {
    const { where, params } = buildSegmentWhere(row.tenant_id, parseJson<Segment>(row.segment, {}));
    await db
      .prepare(`INSERT OR IGNORE INTO broadcast_recipients (broadcast_id, tenant_id, contact_id) SELECT ?, c.tenant_id, c.id FROM contacts c WHERE ${where}`)
      .bind(row.id, ...params)
      .run();
  }

  const { results: active } = await db.prepare("SELECT * FROM broadcasts WHERE status = 'enviando' ORDER BY id LIMIT 10").all<BroadcastRow>();
  let budget = BATCH;
  for (const row of active) {
    if (budget <= 0) break;
    const broadcast = mapBroadcast(row);
    // Se apartan antes de enviar: si dos ejecuciones se cruzan, o una muere a
    // la mitad, nadie recibe el mensaje dos veces.
    const { results: claimed } = await db
      .prepare(
        `UPDATE broadcast_recipients SET status = 'enviando' WHERE broadcast_id = ? AND contact_id IN (
           SELECT contact_id FROM broadcast_recipients WHERE broadcast_id = ? AND status = 'pendiente' ORDER BY contact_id LIMIT ?)
         AND status = 'pendiente' RETURNING contact_id`,
      )
      .bind(broadcast.id, broadcast.id, budget)
      .all<{ contact_id: number }>();
    if (claimed.length === 0) {
      await db
        .prepare("UPDATE broadcasts SET status = 'enviada', finished_at = datetime('now') WHERE id = ? AND status = 'enviando'")
        .bind(broadcast.id)
        .run();
      continue;
    }
    budget -= claimed.length;
    const businessName = await getBusinessName(db, broadcast.tenantId);
    for (const { contact_id: contactId } of claimed) {
      const contact = await getContact(db, broadcast.tenantId, contactId);
      let status = "omitido";
      let detail: string | null = "El contacto ya no existe";
      let messageId: string | null = null;
      if (contact) {
        const vars = { contact, fields: await getFields(db, contact.id), businessName };
        if (await isPaused(db, { tenantId: contact.tenantId, channel: contact.channel, chatId: contact.chatId })) {
          detail = "Está siendo atendido por una persona";
        } else {
          const res = await deliver(
            db,
            contact,
            { text: fillVars(broadcast.message, vars), photoUrl: broadcast.photoUrl, template: broadcast.whatsappTemplate, source: broadcast.message },
            { sentBy: "broadcast", marketing: true, vars },
          );
          messageId = res.ok ? (res.messageId ?? null) : null;
          if (res.ok) [status, detail] = ["enviado", null];
          else [status, detail] = [res.permanent ? "omitido" : "fallido", res.reason];
        }
      }
      await db
        .prepare("UPDATE broadcast_recipients SET status = ?, detail = ?, message_id = ?, sent_at = CASE WHEN ? = 'enviado' THEN datetime('now') END WHERE broadcast_id = ? AND contact_id = ?")
        .bind(status, detail, messageId, status, broadcast.id, contactId)
        .run();
      if (status === "enviado") totals.sent += 1;
      else if (status === "omitido") totals.skipped += 1;
      else totals.failed += 1;
    }
  }
  return totals;
}
