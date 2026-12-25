import type { Flow, FlowNode, TriggerConfig, TriggerType } from "./types";
import { parseJson } from "./types";

interface FlowRow {
  id: number;
  tenant_id: string;
  name: string;
  active: number;
  trigger_type: string;
  trigger_config: string;
  start_node: string | null;
  nodes: string;
}

function mapFlow(r: FlowRow): Flow {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    name: r.name,
    active: r.active === 1,
    triggerType: r.trigger_type as TriggerType,
    triggerConfig: parseJson<TriggerConfig>(r.trigger_config, {}),
    startNode: r.start_node,
    nodes: parseJson<FlowNode[]>(r.nodes, []),
  };
}

const COLUMNS = "id, tenant_id, name, active, trigger_type, trigger_config, start_node, nodes";

export async function listActiveFlows(db: D1Database, tenantId: string, triggerType: TriggerType): Promise<Flow[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM flows WHERE tenant_id = ? AND active = 1 AND trigger_type = ? ORDER BY id`)
    .bind(tenantId, triggerType)
    .all<FlowRow>();
  return results.map(mapFlow);
}

export async function getFlow(db: D1Database, tenantId: string, id: number): Promise<Flow | null> {
  const row = await db.prepare(`SELECT ${COLUMNS} FROM flows WHERE tenant_id = ? AND id = ?`).bind(tenantId, id).first<FlowRow>();
  return row ? mapFlow(row) : null;
}

export interface FlowStats {
  started: number;
  completed: number;
  active: number;
  failed: number;
}

export async function listFlows(db: D1Database, tenantId: string): Promise<(Flow & { stats: FlowStats })[]> {
  const [{ results: flows }, { results: stats }] = await Promise.all([
    db.prepare(`SELECT ${COLUMNS} FROM flows WHERE tenant_id = ? ORDER BY active DESC, id`).bind(tenantId).all<FlowRow>(),
    db
      .prepare(
        `SELECT flow_id, COUNT(*) AS started, SUM(status = 'done') AS completed,
           SUM(status IN ('running','waiting_reply','waiting_time')) AS active, SUM(status = 'failed') AS failed
         FROM flow_runs WHERE tenant_id = ? GROUP BY flow_id`,
      )
      .bind(tenantId)
      .all<FlowStats & { flow_id: number }>(),
  ]);
  const byFlow = new Map(stats.map((s) => [s.flow_id, s]));
  return flows.map((f) => {
    const s = byFlow.get(f.id);
    return { ...mapFlow(f), stats: { started: s?.started ?? 0, completed: s?.completed ?? 0, active: s?.active ?? 0, failed: s?.failed ?? 0 } };
  });
}

export interface FlowInput {
  name: string;
  active: boolean;
  triggerType: TriggerType;
  triggerConfig: TriggerConfig;
  startNode: string | null;
  nodes: FlowNode[];
}

export async function createFlow(db: D1Database, tenantId: string, input: FlowInput): Promise<number> {
  const row = await db
    .prepare(
      `INSERT INTO flows (tenant_id, name, active, trigger_type, trigger_config, start_node, nodes) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(tenantId, input.name.trim(), input.active ? 1 : 0, input.triggerType, JSON.stringify(input.triggerConfig), input.startNode, JSON.stringify(input.nodes))
    .first<{ id: number }>();
  return row!.id;
}

export async function updateFlow(db: D1Database, tenantId: string, id: number, input: FlowInput): Promise<void> {
  await db
    .prepare(
      `UPDATE flows SET name = ?, active = ?, trigger_type = ?, trigger_config = ?, start_node = ?, nodes = ?, updated_at = datetime('now')
       WHERE tenant_id = ? AND id = ?`,
    )
    .bind(input.name.trim(), input.active ? 1 : 0, input.triggerType, JSON.stringify(input.triggerConfig), input.startNode, JSON.stringify(input.nodes), tenantId, id)
    .run();
  if (!input.active) await stopRuns(db, tenantId, id);
}

async function stopRuns(db: D1Database, tenantId: string, flowId: number): Promise<void> {
  await db
    .prepare(
      `UPDATE flow_runs SET status = 'interrupted', error = 'Flujo apagado', updated_at = datetime('now')
       WHERE tenant_id = ? AND flow_id = ? AND status IN ('waiting_reply','waiting_time')`,
    )
    .bind(tenantId, flowId)
    .run();
}

export async function deleteFlow(db: D1Database, tenantId: string, id: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM flow_runs WHERE tenant_id = ? AND flow_id = ?").bind(tenantId, id),
    db.prepare("DELETE FROM flows WHERE tenant_id = ? AND id = ?").bind(tenantId, id),
  ]);
}

const TRIGGERS: TriggerType[] = ["keyword", "welcome", "tag_added", "appointment_booked", "date_field", "manual"];
const MAX_NODES = 60;
export const MAX_BUTTONS = 10;
export const MAX_BUTTON_TITLE = 20;

export function nodeTargets(node: FlowNode): (string | null | undefined)[] {
  switch (node.type) {
    case "message":
      return node.buttons?.length ? node.buttons.map((b) => b.next) : [node.next];
    case "condition":
      return [node.yes, node.no];
    case "ai":
      return [];
    default:
      return [node.next];
  }
}

// Devuelve el primer problema en lenguaje del negocio, o null. Un borrador
// puede guardarse incompleto; para activarlo tiene que pasar todo.
export function validateFlow(input: FlowInput): string | null {
  if (!input.name?.trim()) return "Ponle nombre al flujo";
  if (!TRIGGERS.includes(input.triggerType)) return "Disparador no válido";
  if (!Array.isArray(input.nodes) || input.nodes.length > MAX_NODES) return `Un flujo admite hasta ${MAX_NODES} pasos`;
  const ids = new Set(input.nodes.map((n) => n.id));
  if (ids.size !== input.nodes.length || input.nodes.some((n) => typeof n.id !== "string" || !/^[\w-]{1,24}$/.test(n.id))) return "Hay pasos con identificador inválido o repetido";
  for (const node of input.nodes) {
    if (nodeTargets(node).some((t) => t && !ids.has(t))) return "Hay una conexión hacia un paso que ya no existe";
  }
  if (!input.active) return null;

  if (!input.startNode || !ids.has(input.startNode)) return "Elige el paso inicial antes de activarlo";
  const cfg = input.triggerConfig ?? {};
  if (input.triggerType === "keyword" && !cfg.keywords?.some((k) => k.trim())) return "Agrega al menos una palabra clave";
  if (input.triggerType === "tag_added" && !cfg.tag?.trim()) return "Indica la etiqueta que dispara el flujo";
  if (input.triggerType === "date_field" && !cfg.field) return "Elige el campo de fecha que dispara el flujo";
  for (const node of input.nodes) {
    if ((node.type === "message" || node.type === "question") && !node.text?.trim()) return "Hay un mensaje vacío";
    if ((node.type === "message" || node.type === "question") && node.text.length > 1000) return "Un mensaje admite hasta 1000 caracteres";
    if (node.type === "message" && node.buttons?.length) {
      if (node.buttons.length > MAX_BUTTONS) return `Un mensaje admite hasta ${MAX_BUTTONS} botones`;
      if (node.buttons.some((b) => !b.title?.trim() || b.title.length > MAX_BUTTON_TITLE)) return `Cada botón necesita un texto de 1 a ${MAX_BUTTON_TITLE} caracteres`;
    }
    if (node.type === "question" && !node.saveTo) return "Una pregunta necesita dónde guardar la respuesta";
    if (node.type === "wait" && !(node.amount > 0)) return "Una espera necesita un tiempo mayor a cero";
    if (node.type === "condition" && !node.key?.trim() && !node.value?.trim()) return "Hay una condición sin configurar";
    if (node.type === "action" && node.action !== "handoff" && node.action !== "notify_owner" && node.action !== "opt_in" && !node.key?.trim() && !node.value?.trim()) return "Hay una acción sin configurar";
  }
  return null;
}
