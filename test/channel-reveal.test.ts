import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminApp } from "../src/admin/routes";
import { createRealD1, seedTenant } from "./realD1";

let db: D1Database;
let dispose: () => Promise<void>;
const token = "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ";

beforeAll(async () => {
  ({ db, dispose } = await createRealD1());
  await seedTenant(db, "vet", "veterinaria", "Vet");
  await db.prepare("UPDATE channel_bindings SET external_id = ? WHERE tenant_id = 'vet' AND channel = 'telegram'").bind(token).run();
}, 60_000);
afterAll(() => dispose());

const env = () => ({ DB: db, ADMIN_SESSION_SECRET: "s", ADMIN_API_KEY: "llave" }) as any;
const admin = (path: string) => adminApp.request(`https://app.mx${path}`, { headers: { Authorization: "Bearer llave" } }, env());

describe("token de canal en el panel", () => {
  it("el detalle solo trae el final del token", async () => {
    const body = await (await admin("/tenants/vet")).text();
    expect(body).not.toContain("ABCDEFGH");
    expect(body).toContain("…WXYZ");
  });

  it("«Mostrar» devuelve el token completo y lo registra", async () => {
    const res = await admin("/tenants/vet/channels/telegram/secret");
    expect(await res.json()).toEqual({ externalId: token });
    const log = await db.prepare("SELECT action FROM admin_actions WHERE tenant_id = 'vet' AND action = 'reveal_channel_token'").first();
    expect(log).not.toBeNull();
  });

  it("404 si el canal no existe", async () => {
    expect((await admin("/tenants/vet/channels/facebook/secret")).status).toBe(404);
  });
});
