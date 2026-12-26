import { createHandoff } from "../handoff";
import { sendAlertToOwner } from "../vigilante";
import { addTag, getFields, getTags, normalizeFieldValue, normalizeTag, removeTag, setField, updateContact } from "./contacts";
import { getFlow, listActiveFlows } from "./flows";
import { getCrmSettings, type CrmSettings } from "./settings";
import { sqlTime, type Contact, type FieldType, type Flow, type FlowNode, type OutMessage } from "./types";
import { fillVars, type VarContext } from "./vars";

export interface FlowRun {
  id: number;
  flowId: number;
  nodeId: string | null;
  status: string;
  attempts: number;
}

export interface FlowContext {
  db: D1Database;
  contact: Contact;
  businessName: string;
  // Entrega el mensaje al cliente. Si lanza, la corrida termina como fallida.
  send(msg: OutMessage): Promise<void>;
}

// "ai": el flujo le pasa la conversación al agente de IA en este mismo turno.
export type FlowOutcome = { kind: "stop" } | { kind: "ai"; prompt: string | null };

// Un ciclo sin espera ni pregunta mandaría mensajes sin fin.
const MAX_STEPS = 25;
const WAIT_MS = { minutes: 60_000, hours: 3600_000, days: 86_400_000 } as const;

export function buttonId(runId: number, nodeId: string, index: number): string {
  return `f:${runId}:${nodeId}:${index}`;
}

async function saveRun(db: D1Database, runId: number, status: string, nodeId: string | null, extra: { resumeAt?: string; error?: string } = {}): Promise<void> {
  await db
    .prepare("UPDATE flow_runs SET status = ?, node_id = ?, resume_at = ?, error = ?, attempts = 0, updated_at = datetime('now') WHERE id = ?")
    .bind(status, nodeId, extra.resumeAt ?? null, extra.error ?? null, runId)
    .run();
}

async function evaluate(db: D1Database, contact: Contact, node: Extract<FlowNode, { type: "condition" }>): Promise<boolean> {
  switch (node.operator) {
    case "has_tag":
    case "not_has_tag": {
      const has = (await getTags(db, contact.id)).includes(normalizeTag(node.key || node.value || ""));
      return node.operator === "has_tag" ? has : !has;
    }
    case "stage_is":
      return contact.stage === (node.value || node.key);
    default: {
      const builtin: Record<string, string | null> = { nombre: contact.name, telefono: contact.phone, correo: contact.email, permiso_promociones: contact.optInAt };
      const value = node.key in builtin ? builtin[node.key] : (await getFields(db, contact.id))[node.key];
      if (node.operator === "field_filled") return Boolean(value);
      return (value ?? "").toLowerCase() === (node.value ?? "").trim().toLowerCase();
    }
  }
}

async function runAction(ctx: FlowContext, node: Extract<FlowNode, { type: "action" }>, vars: VarContext): Promise<void> {
  const { db, contact } = ctx;
  const value = fillVars(node.value ?? "", vars);
  switch (node.action) {
    case "add_tag":
      return addTag(db, contact.tenantId, contact.id, value || node.key || "");
    case "remove_tag":
      return removeTag(db, contact.tenantId, contact.id, value || node.key || "");
    case "set_field":
      if (node.key) await saveAnswer(db, contact, node.key, value);
      return;
    case "set_stage":
      contact.stage = value || node.key || contact.stage;
      return updateContact(db, contact.tenantId, contact.id, { stage: contact.stage });
    case "opt_in":
      return updateContact(db, contact.tenantId, contact.id, { optIn: "conversacion" });
    case "handoff": {
      const ref = { tenantId: contact.tenantId, channel: contact.channel, chatId: contact.chatId };
      await createHandoff(db, ref, value || "Un flujo pidió atención humana");
      await sendAlertToOwner(db, contact.tenantId, `${contact.name ?? "Un cliente"} pidió hablar con una persona (${contact.channel}). Respóndele desde tu bandeja.`);
      return;
    }
    case "notify_owner":
      return sendAlertToOwner(db, contact.tenantId, value || `Aviso de un flujo: ${contact.name ?? "un cliente"} (${contact.channel}).`);
  }
}

const BUILTIN_FIELDS: Record<string, "name" | "phone" | "email"> = { nombre: "name", telefono: "phone", correo: "email" };

async function saveAnswer(db: D1Database, contact: Contact, key: string, value: string): Promise<void> {
  const builtin = BUILTIN_FIELDS[key];
  if (builtin) {
    contact[builtin] = value;
    await updateContact(db, contact.tenantId, contact.id, { [builtin]: value });
  } else {
    await setField(db, contact.tenantId, contact.id, key, value);
  }
}

// Ejecuta pasos desde nodeId hasta que haya que esperar, terminar o pasarle
// la conversación a la IA.
export async function runFrom(ctx: FlowContext, flow: Flow, runId: number, nodeId: string | null | undefined): Promise<FlowOutcome> {
  const { db, contact } = ctx;
  let current = nodeId ?? null;
  try {
    for (let step = 0; current; step += 1) {
      if (step >= MAX_STEPS) throw new Error("El flujo da vueltas sin esperar respuesta");
      const node = flow.nodes.find((n) => n.id === current);
      if (!node) break;
      const vars: VarContext = { contact, fields: await getFields(db, contact.id), businessName: ctx.businessName };

      switch (node.type) {
        case "message": {
          const buttons = node.buttons?.map((b, i) => ({ id: buttonId(runId, node.id, i), title: b.title.trim() }));
          await ctx.send({ text: fillVars(node.text, vars), buttons, photoUrl: node.photoUrl, template: node.template, source: node.text });
          if (buttons?.length) {
            await saveRun(db, runId, "waiting_reply", node.id);
            return { kind: "stop" };
          }
          current = node.next ?? null;
          break;
        }
        case "question":
          await ctx.send({ text: fillVars(node.text, vars) });
          await saveRun(db, runId, "waiting_reply", node.id);
          return { kind: "stop" };
        case "condition":
          current = ((await evaluate(db, contact, node)) ? node.yes : node.no) ?? null;
          break;
        case "action":
          await runAction(ctx, node, vars);
          // Con una persona a cargo, el bot ya no debe seguir hablando.
          current = node.action === "handoff" ? null : (node.next ?? null);
          if (node.action === "handoff" && node.next) {
            const last = flow.nodes.find((n) => n.id === node.next);
            if (last?.type === "message") await ctx.send({ text: fillVars(last.text, vars) });
          }
          break;
        case "wait":
          if (!node.next) {
            current = null;
            break;
          }
          await saveRun(db, runId, "waiting_time", node.next, { resumeAt: sqlTime(new Date(Date.now() + node.amount * WAIT_MS[node.unit])) });
          return { kind: "stop" };
        case "ai":
          await saveRun(db, runId, "done", node.id);
          return { kind: "ai", prompt: node.prompt?.trim() ? fillVars(node.prompt, vars) : null };
      }
    }
    await saveRun(db, runId, "done", null);
  } catch (err) {
    await saveRun(db, runId, "failed", current, { error: (err as Error).message.slice(0, 300) });
  }
  return { kind: "stop" };
}

export async function startFlow(ctx: FlowContext, flow: Flow): Promise<FlowOutcome> {
  const { db, contact } = ctx;
  // Una sola conversación guiada a la vez: el flujo nuevo reemplaza al que
  // estaba esperando respuesta (las esperas por tiempo siguen su curso).
  await db
    .prepare("UPDATE flow_runs SET status = 'interrupted', updated_at = datetime('now') WHERE contact_id = ? AND status = 'waiting_reply'")
    .bind(contact.id)
    .run();
  const row = await db
    .prepare("INSERT INTO flow_runs (tenant_id, flow_id, contact_id, status, node_id) VALUES (?, ?, ?, 'running', ?) RETURNING id")
    .bind(contact.tenantId, flow.id, contact.id, flow.startNode)
    .first<{ id: number }>();
  return runFrom(ctx, flow, row!.id, flow.startNode);
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

// Palabra completa, sin importar acentos ni mayúsculas: "cita" no debe
// dispararse con "solicitar".
export function matchesKeyword(text: string, keywords: string[] | undefined): boolean {
  const haystack = ` ${normalize(text)} `;
  return (keywords ?? []).some((k) => {
    const needle = normalize(k);
    return needle !== "" && haystack.includes(` ${needle} `);
  });
}

const GREETING = /^(start|hola|holi|hey|hi|hello|ola|buen dia|buenos dias|buenas|buenas tardes|buenas noches|que tal|saludos|info|informacion|mas informacion|quiero informacion|me interesa)( (que tal|buen dia|buenos dias|buenas tardes|buenas noches|como estas?|informacion|info))?$/;

export function isGreeting(text: string): boolean {
  return GREETING.test(normalize(text));
}

function fieldTypeFor(key: string, settings: CrmSettings): FieldType | "email" | "phone" {
  if (key === "telefono") return "phone";
  if (key === "correo") return "email";
  return settings.fields.find((f) => f.key === key)?.type ?? "text";
}

const RETRY_TEXT: Record<string, string> = {
  date: "No entendí la fecha. Escríbela así: día/mes/año, por ejemplo 15/03/2027.",
  number: "Necesito un número. ¿Me lo escribes de nuevo?",
  email: "Ese correo no parece completo. ¿Me lo escribes de nuevo?",
  phone: "Necesito el teléfono a 10 dígitos. ¿Me lo escribes de nuevo?",
};

export interface FlowInputMessage {
  text: string;
  payload?: string;
  isNewContact: boolean;
}

export type InboundOutcome = { handled: false } | { handled: true; outcome: FlowOutcome };

// Decide si un mensaje entrante pertenece a un flujo. Todo lo que no encaje
// cae a la IA: nunca se le contesta "opción inválida" a un cliente.
export async function handleFlowMessage(
  ctx: FlowContext,
  input: FlowInputMessage,
  // Se llama justo antes de responder, para guardar el mensaje del cliente
  // en el historial solo si el flujo se hace cargo.
  onHandled: () => Promise<void>,
): Promise<InboundOutcome> {
  const { db, contact } = ctx;

  // 1. Botón de un flujo: vale aunque la corrida ya haya terminado, porque
  //    en el chat el botón sigue visible.
  const tap = input.payload?.match(/^f:(\d+):([\w-]+):(\d+)$/);
  if (tap) {
    const run = await db
      .prepare("SELECT id, flow_id FROM flow_runs WHERE id = ? AND contact_id = ?")
      .bind(Number(tap[1]), contact.id)
      .first<{ id: number; flow_id: number }>();
    const flow = run ? await getFlow(db, contact.tenantId, run.flow_id) : null;
    const node = flow?.nodes.find((n) => n.id === tap[2]);
    if (run && flow?.active && node?.type === "message") {
      await onHandled();
      return { handled: true, outcome: await runFrom(ctx, flow, run.id, node.buttons?.[Number(tap[3])]?.next) };
    }
    return { handled: false };
  }

  // 2. Respuesta a un flujo que está esperando.
  const waiting = await db
    .prepare("SELECT id, flow_id, node_id, attempts FROM flow_runs WHERE contact_id = ? AND status = 'waiting_reply' ORDER BY id DESC LIMIT 1")
    .bind(contact.id)
    .first<{ id: number; flow_id: number; node_id: string; attempts: number }>();
  if (waiting) {
    const flow = await getFlow(db, contact.tenantId, waiting.flow_id);
    const node = flow?.nodes.find((n) => n.id === waiting.node_id);
    if (flow && node?.type === "message" && node.buttons) {
      const said = normalize(input.text);
      const index = node.buttons.findIndex((b, i) => normalize(b.title) === said || String(i + 1) === said);
      if (index >= 0) {
        await onHandled();
        return { handled: true, outcome: await runFrom(ctx, flow, waiting.id, node.buttons[index].next) };
      }
    }
    if (flow && node?.type === "question" && !/[¿?]/.test(input.text)) {
      const settings = await getCrmSettings(db, contact.tenantId);
      const type = fieldTypeFor(node.saveTo, settings);
      const value = normalizeFieldValue(type, input.text);
      if (value) {
        await onHandled();
        await saveAnswer(db, contact, node.saveTo, value);
        return { handled: true, outcome: await runFrom(ctx, flow, waiting.id, node.next) };
      }
      if (waiting.attempts === 0) {
        await onHandled();
        await db.prepare("UPDATE flow_runs SET attempts = 1, updated_at = datetime('now') WHERE id = ?").bind(waiting.id).run();
        await ctx.send({ text: RETRY_TEXT[type] ?? "¿Me lo escribes de nuevo?" });
        return { handled: true, outcome: { kind: "stop" } };
      }
    }
    await saveRun(db, waiting.id, "interrupted", waiting.node_id);
  }

  // 3. Palabra clave (los de bienvenida también pueden tener, ej. "menú").
  const [keywordFlows, welcomeFlows] = await Promise.all([
    listActiveFlows(db, contact.tenantId, "keyword"),
    listActiveFlows(db, contact.tenantId, "welcome"),
  ]);
  const byKeyword = [...keywordFlows, ...welcomeFlows].find((f) => matchesKeyword(input.text, f.triggerConfig.keywords));
  // 4. Primer contacto.
  const flow = byKeyword ?? (input.isNewContact ? welcomeFlows.find((f) => !f.triggerConfig.greetingOnly || isGreeting(input.text)) : undefined);
  if (!flow?.startNode) return { handled: false };
  await onHandled();
  return { handled: true, outcome: await startFlow(ctx, flow) };
}
