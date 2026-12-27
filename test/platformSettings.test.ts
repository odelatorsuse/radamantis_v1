import { describe, expect, it, vi } from "vitest";
import { getPlatformSettings, upsertPlatformSettings } from "../src/platformSettings";

function mockDb(row: { meta_app_id: string | null; meta_app_secret: string | null; meta_verify_token: string | null; meta_whatsapp_config_id?: string; meta_pages_config_id?: string } | null) {
  const first = vi.fn().mockResolvedValue(row);
  const run = vi.fn().mockResolvedValue({ success: true });
  const bind = vi.fn().mockReturnValue({ first, run });
  const prepare = vi.fn().mockReturnValue({ bind, first, run });
  return { db: { prepare } as unknown as D1Database, prepare, bind, first, run };
}

describe("getPlatformSettings", () => {
  it("devuelve los valores guardados", async () => {
    const { db } = mockDb({ meta_app_id: "app-1", meta_app_secret: "secret-1", meta_verify_token: "verify-1", meta_whatsapp_config_id: "wa-1", meta_pages_config_id: "pg-1" });
    expect(await getPlatformSettings(db)).toEqual({ metaAppId: "app-1", metaAppSecret: "secret-1", metaVerifyToken: "verify-1", metaWhatsappConfigId: "wa-1", metaPagesConfigId: "pg-1", kapsoApiKey: null, kapsoWebhookSecret: null });
  });

  it("devuelve null en todos los campos si no hay fila todavía", async () => {
    const { db } = mockDb(null);
    expect(await getPlatformSettings(db)).toEqual({ metaAppId: null, metaAppSecret: null, metaVerifyToken: null, metaWhatsappConfigId: null, metaPagesConfigId: null, kapsoApiKey: null, kapsoWebhookSecret: null });
  });
});

describe("upsertPlatformSettings", () => {
  it("solo pisa los campos recibidos, preservando el resto", async () => {
    const { db, bind } = mockDb({ meta_app_id: null, meta_app_secret: null, meta_verify_token: "verify-existente" });
    await upsertPlatformSettings(db, { metaAppId: "app-nuevo" });
    expect(bind).toHaveBeenCalledWith("app-nuevo", null, "verify-existente", null, null, null, null);
  });

  it("guarda los tres campos cuando se pasan todos", async () => {
    const { db, bind } = mockDb({ meta_app_id: null, meta_app_secret: null, meta_verify_token: null });
    await upsertPlatformSettings(db, { metaAppId: "app-1", metaAppSecret: "secret-1", metaVerifyToken: "verify-1" });
    expect(bind).toHaveBeenCalledWith("app-1", "secret-1", "verify-1", null, null, null, null);
  });
});
