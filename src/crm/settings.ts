import { getVerticalIdForTenant } from "../tenants";
import { getKit } from "./kits";
import { parseJson, type FieldDef, type Stage, type WaTemplate } from "./types";

export interface CrmSettings {
  stages: Stage[];
  fields: FieldDef[];
  remindersEnabled: boolean;
  reminderHours: number[];
  reminderText: string | null;
  reminderTemplate: WaTemplate | null;
  followupTemplate: WaTemplate | null;
}

// Etapas que el sistema mueve solo (cita agendada, asistió). Se pueden
// renombrar pero no quitar; las demás son libres.
export const SYSTEM_STAGES = ["nuevo", "agendado", "cliente"];

interface SettingsRow {
  stages: string | null;
  fields: string | null;
  reminders_enabled: number;
  reminder_hours: string;
  reminder_text: string | null;
  reminder_template: string | null;
  followup_template: string | null;
}

export async function getCrmSettings(db: D1Database, tenantId: string): Promise<CrmSettings> {
  const [row, verticalId] = await Promise.all([
    db
      .prepare(
        "SELECT stages, fields, reminders_enabled, reminder_hours, reminder_text, reminder_template, followup_template FROM crm_settings WHERE tenant_id = ?",
      )
      .bind(tenantId)
      .first<SettingsRow>(),
    getVerticalIdForTenant(db, tenantId),
  ]);
  const kit = getKit(verticalId ?? "");
  return {
    stages: parseJson(row?.stages, kit.stages),
    fields: parseJson(row?.fields, kit.fields),
    remindersEnabled: row?.reminders_enabled === 1,
    reminderHours: parseJson(row?.reminder_hours, [24]),
    reminderText: row?.reminder_text ?? null,
    reminderTemplate: parseJson<WaTemplate | null>(row?.reminder_template, null),
    followupTemplate: parseJson<WaTemplate | null>(row?.followup_template, null),
  };
}

export async function saveCrmSettings(db: D1Database, tenantId: string, s: CrmSettings): Promise<void> {
  await db
    .prepare(
      `INSERT INTO crm_settings (tenant_id, stages, fields, reminders_enabled, reminder_hours, reminder_text, reminder_template, followup_template)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tenant_id) DO UPDATE SET stages = excluded.stages, fields = excluded.fields,
         reminders_enabled = excluded.reminders_enabled, reminder_hours = excluded.reminder_hours, reminder_text = excluded.reminder_text,
         reminder_template = excluded.reminder_template, followup_template = excluded.followup_template, updated_at = datetime('now')`,
    )
    .bind(
      tenantId,
      JSON.stringify(s.stages),
      JSON.stringify(s.fields),
      s.remindersEnabled ? 1 : 0,
      JSON.stringify(s.reminderHours),
      s.reminderText,
      s.reminderTemplate ? JSON.stringify(s.reminderTemplate) : null,
      s.followupTemplate ? JSON.stringify(s.followupTemplate) : null,
    )
    .run();
}

export async function getBusinessName(db: D1Database, tenantId: string): Promise<string> {
  const row = await db
    .prepare("SELECT COALESCE(s.brand_name, t.name) AS name FROM tenants t LEFT JOIN tenant_settings s ON s.tenant_id = t.id WHERE t.id = ?")
    .bind(tenantId)
    .first<{ name: string }>();
  return row?.name ?? tenantId;
}
