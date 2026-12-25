export interface Stage {
  id: string;
  label: string;
}

export type FieldType = "text" | "date" | "number";

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
}

export interface Contact {
  id: number;
  tenantId: string;
  channel: string;
  chatId: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  stage: string;
  source: string;
  optedOutAt: string | null;
  // Permiso para promociones: cuándo y por qué medio lo dio.
  optInAt: string | null;
  optInSource: string | null;
  lastInboundAt: string | null;
  createdAt: string;
}

// Plantilla de WhatsApp aprobada por Meta. params aceptan variables del CRM
// ("{{nombre}}") y se mandan en orden como {{1}}, {{2}}...
export interface WaTemplate {
  name: string;
  language: string;
  params: string[];
  // Títulos de sus botones de respuesta, en orden.
  buttons?: string[];
}

export interface OutButton {
  id: string;
  title: string;
}

export interface OutMessage {
  text: string;
  buttons?: OutButton[];
  photoUrl?: string | null;
  template?: WaTemplate | null;
  // Texto con las {{variables}} sin llenar. Si hay una plantilla aprobada con
  // este mismo texto, se usa cuando la ventana de 24 h está cerrada.
  source?: string;
}

export interface FlowButton {
  title: string;
  next: string | null;
}

export type ConditionOperator = "has_tag" | "not_has_tag" | "stage_is" | "field_is" | "field_filled";
export type ActionKind = "add_tag" | "remove_tag" | "set_field" | "set_stage" | "handoff" | "notify_owner" | "opt_in";

interface NodeBase {
  id: string;
  // Posición en el lienzo del editor; el motor no la usa.
  x?: number;
  y?: number;
}

export type FlowNode = NodeBase &
  (
    | { type: "message"; text: string; photoUrl?: string | null; buttons?: FlowButton[]; next?: string | null; template?: WaTemplate | null }
    | { type: "question"; text: string; saveTo: string; next?: string | null }
    | { type: "condition"; operator: ConditionOperator; key: string; value?: string; yes?: string | null; no?: string | null }
    | { type: "action"; action: ActionKind; key?: string; value?: string; next?: string | null }
    | { type: "wait"; amount: number; unit: "minutes" | "hours" | "days"; next?: string | null }
    | { type: "ai"; prompt?: string }
  );

export type TriggerType = "keyword" | "welcome" | "tag_added" | "appointment_booked" | "date_field" | "manual";

export interface TriggerConfig {
  // keyword
  keywords?: string[];
  // welcome: true = solo si el primer mensaje es un saludo; una pregunta
  // concreta la contesta la IA en vez de recibir un menú.
  greetingOnly?: boolean;
  // tag_added
  tag?: string;
  // date_field: offsetDays negativo = días antes de la fecha.
  field?: string;
  offsetDays?: number;
  yearly?: boolean;
  // Posición del disparador en el lienzo del editor.
  sx?: number;
  sy?: number;
}

export interface Flow {
  id: number;
  tenantId: string;
  name: string;
  active: boolean;
  triggerType: TriggerType;
  triggerConfig: TriggerConfig;
  startNode: string | null;
  nodes: FlowNode[];
}

export interface Segment {
  tags?: string[];
  excludeTags?: string[];
  stages?: string[];
  channels?: string[];
  fieldKey?: string;
  fieldValue?: string;
  inactiveDays?: number;
  search?: string;
}

// Mismo formato que datetime('now') de SQLite, para que las comparaciones de
// texto dentro de D1 sean válidas (mezclarlo con ISO ya causó bugs aquí).
export function sqlTime(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

export function parseSqlTime(value: string): Date {
  return new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
}

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
