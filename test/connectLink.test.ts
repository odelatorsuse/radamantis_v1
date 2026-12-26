import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { adminApp } from "../src/admin/routes";
import { createSessionToken } from "../src/client/session";
import { connectApp } from "../src/connectLink";
import { createOAuthState } from "../src/session";
import { createRealD1, seedTenant } from "./realD1";

const SECRET = "secreto-de-prueba";
let db: D1Database;
let dispose: () => Promise<void>;
let n = 0;
let tenant: string;
let calls: { path: string; body: any }[];

beforeAll(async () => {
  ({ db, dispose } = await createRealD1());
  await db.prepare("UPDATE platform_settings SET meta_app_id = 'app', meta_app_secret = 'sec', meta_whatsapp_config_id = 'cfg'").run();
}, 60_000);
afterAll(() => dispose());
beforeEach(async () => {
  tenant = `c${++n}`;
  await seedTenant(db, tenant, "veterinaria", "Vet Prueba", "telegram", `tok${n}`);
  calls = [];
  const phone = { display_phone_number: "+52 55 1111 2222", verified_name: "Vet" };
  const routes: Record<string, unknown> = {
    "/oauth/access_token": { access_token: "nuevo" },
    "/me": { client_business_id: "b1" },
    "/b1/system_user_access_tokens": { access_token: "permanente" },
    "/debug_token": { data: { granular_scopes: [{ scope: "whatsapp_business_management", target_ids: ["777"] }] } },
    "/777/phone_numbers": { data: [{ id: `1${n}`, ...phone }, { id: `2${n}`, ...phone, is_on_biz_app: true }] },
  };
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace(/^\/v[\d.]+/, "");
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
    return Response.json(routes[path] ?? { success: true });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const env = () => ({ DB: db, ADMIN_SESSION_SECRET: SECRET, ADMIN_API_KEY: "llave" }) as any;
async function makeLink(id = tenant) {
  const res = await adminApp.request(`https://app.mx/tenants/${id}/connect-link`, { method: "POST", headers: { Authorization: "Bearer llave" } }, env());
  return { status: res.status, json: (await res.json()) as any };
}
async function open(token: string, body?: unknown) {
  const res = await connectApp.request(
    `https://app.mx/${body ? "whatsapp" : ""}`,
    { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) },
    env(),
  );
  return { status: res.status, json: (await res.json()) as any };
}
const tokenOf = async () => (await makeLink()).json.url.split("#")[1] as string;

describe("enlace para conectar WhatsApp", () => {
  it("da enlace y QR solo a quien administra, con el token fuera de la ruta", async () => {
    const { json } = await makeLink();
    expect(json).toMatchObject({ ready: true, url: expect.stringMatching(/^https:\/\/app\.mx\/conectar\/#\S+$/), qrSvg: expect.stringMatching(/^<svg/) });
    expect((await makeLink("no-existe")).status).toBe(404);
    expect((await adminApp.request(`/tenants/${tenant}/connect-link`, { method: "POST" }, env())).status).toBe(401);
  });

  it("conecta el número de la app sin volver a registrarlo, y pide la sincronización", async () => {
    const token = await tokenOf();
    expect((await open(token)).json).toMatchObject({ name: "Vet Prueba", connected: false, available: true });
    const res = await open(token, { code: "c", wabaId: "777" });
    expect(res.json).toEqual({ label: "Vet · +52 55 1111 2222", problem: null });
    // Entre dos números, el que sigue en el teléfono.
    expect(await db.prepare("SELECT route_key FROM channel_bindings WHERE tenant_id = ? AND channel = 'whatsapp'").bind(tenant).first()).toEqual({ route_key: `2${n}` });
    expect(calls.some((c) => c.path.endsWith("/register"))).toBe(false);
    expect(calls.filter((c) => c.path === `/2${n}/smb_app_data`).map((c) => c.body.sync_type)).toEqual(["smb_app_state_sync", "history"]);
  });

  it("no cambia un WhatsApp que funciona, pero sí uno con problema", async () => {
    const token = await tokenOf();
    await open(token, { code: "c" });
    expect((await open(token, { code: "c" })).status).toBe(409);
    await db.prepare("UPDATE channel_bindings SET last_error = 'x' WHERE tenant_id = ? AND channel = 'whatsapp'").bind(tenant).run();
    expect((await open(token, { code: "c" })).status).toBe(200);
  });

  it("rechaza tokens vencidos, alterados o de otra superficie", async () => {
    const token = await tokenOf();
    for (const bad of ["", "x.y", `${token}a`, await createSessionToken(SECRET, tenant, 1), await createOAuthState(SECRET, tenant)]) {
      expect((await open(bad)).status).toBe(401);
    }
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31 * 86_400_000);
    expect((await open(token)).status).toBe(401);
    vi.restoreAllMocks();
  });
});
