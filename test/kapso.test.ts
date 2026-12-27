import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { adminApp } from "../src/admin/routes";
import { disconnect } from "../src/channels/connections";
import { whatsappChannelProvider } from "../src/channels/whatsapp";
import { connectApp } from "../src/connectLink";
import app from "../src/index";
import { getChannelExternalId } from "../src/tenants";
import { createRealD1, seedTenant } from "./realD1";

const KEY = "llave-kapso";
let db: D1Database;
let dispose: () => Promise<void>;
let n = 0;
let tenant: string;
let numbers: Record<string, unknown>[];
let webhooks: { id: string }[];
let calls: { method: string; url: URL; headers: Headers; body: any }[];

beforeAll(async () => {
  ({ db, dispose } = await createRealD1());
}, 60_000);
afterAll(() => dispose());
beforeEach(async () => {
  tenant = `k${++n}`;
  await seedTenant(db, tenant, "veterinaria", "Vet Prueba", "telegram", `tok${n}`);
  calls = [];
  webhooks = [];
  numbers = [{ phone_number_id: `9${n}`, business_account_id: "777", display_phone_number: "+52 55 1111 2222", display_phone_number_normalized: "525511112222", verified_name: "Vet", status: "CONNECTED" }];
  let customer: Record<string, unknown> | null = null;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, url, headers, body });
    if (url.host !== "api.kapso.ai") throw new Error(`Llamada fuera de Kapso: ${url}`);
    const path = url.pathname.replace("/platform/v1", "");
    if (path === "/meta/whatsapp/media_download") return new Response("audio");
    if (headers.get("X-API-Key") !== KEY) return Response.json({ error: "Unauthorized" }, { status: 401 });
    if (path === "/customers" && method === "POST") return Response.json({ data: (customer = { id: "c-1", ...body.customer }) }, { status: 201 });
    if (path === "/customers") return Response.json({ data: customer ? [customer] : [] });
    if (path === "/customers/c-1/setup_links") return Response.json({ data: { url: "https://setup.kapso.ai/s/abc" } }, { status: 201 });
    if (path === "/whatsapp/phone_numbers") return Response.json({ data: numbers });
    if (path.endsWith("/webhooks") && method === "GET") return Response.json({ data: webhooks });
    if (method === "DELETE") return new Response(null, { status: 204 });
    if (path.endsWith("/messages")) return Response.json({ messages: [{ id: "wamid.1" }] });
    if (path.endsWith("/media-1")) return Response.json({ url: "https://lookaside.fbsbx.com/x", download_url: "https://api.kapso.ai/meta/whatsapp/media_download?token=t", mime_type: "audio/ogg" });
    return Response.json({ data: {} });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const env = () => ({ DB: db, ADMIN_SESSION_SECRET: "s", ADMIN_API_KEY: "llave", TELEGRAM_WEBHOOK_SECRET: "t" }) as any;
const admin = async (path: string, method = "GET", body?: unknown) => {
  const res = await adminApp.request(`https://app.mx${path}`, { method, headers: { Authorization: "Bearer llave" }, ...(body ? { body: JSON.stringify(body) } : {}) }, env());
  return { status: res.status, json: (await res.json()) as any };
};
const saveKey = (apiKey = KEY) => admin("/platform-settings/kapso", "PUT", { apiKey });
async function client(path: string, method = "POST") {
  const { json } = await admin(`/tenants/${tenant}/connect-link`, "POST");
  const res = await connectApp.request(`https://app.mx${path}`, { method, headers: { Authorization: `Bearer ${json.url.split("#")[1]}` } }, env());
  return { status: res.status, json: (await res.json()) as any };
}
const binding = () => db.prepare("SELECT external_id, route_key, label, last_error FROM channel_bindings WHERE tenant_id = ? AND channel = 'whatsapp'").bind(tenant).first<any>();
const secret = async () => (await db.prepare("SELECT kapso_webhook_secret AS s FROM platform_settings").first<{ s: string }>())!.s;

async function connected() {
  await saveKey();
  await client("/kapso");
  return client("/kapso/finish");
}

describe("llave de Kapso", () => {
  it("se prueba antes de guardar, no se muestra y conserva el secreto al cambiarla", async () => {
    expect((await saveKey("mala")).status).toBe(400);
    expect((await saveKey("con espacio")).status).toBe(400);
    expect((await saveKey()).status).toBe(200);
    const before = await secret();
    await saveKey();
    expect(await secret()).toBe(before);
    const { json } = await admin("/platform-settings");
    expect(json.kapsoReady).toBe(true);
    expect(JSON.stringify(json)).not.toContain(KEY);
    expect(JSON.stringify(json)).not.toContain(before);
  });

  it("la ruta general no puede cambiarla", async () => {
    await saveKey();
    await admin("/platform-settings", "PUT", { kapsoApiKey: "otra", metaAppId: "1" });
    expect(await db.prepare("SELECT kapso_api_key AS k, meta_app_id AS a FROM platform_settings").first()).toEqual({ k: KEY, a: "1" });
  });
});

describe("conectar WhatsApp por Kapso", () => {
  it("crea el cliente y un enlace en español para el número que ya usa", async () => {
    await saveKey();
    expect((await client("/", "GET")).json).toMatchObject({ available: true, via: "kapso" });
    expect((await client("/kapso")).json).toEqual({ url: "https://setup.kapso.ai/s/abc" });
    expect(calls.find((c) => c.url.pathname.endsWith("/customers") && c.method === "POST")!.body.customer).toEqual({ name: "Vet Prueba", external_customer_id: tenant });
    expect(calls.at(-1)!.body.setup_link).toEqual({
      success_redirect_url: "https://app.mx/conectar/",
      failure_redirect_url: "https://app.mx/conectar/",
      language: "es",
      allowed_connection_types: ["coexistence"],
    });
  });

  it("espera si todavía no hay número o no está activo", async () => {
    await saveKey();
    expect((await client("/kapso/finish")).json).toEqual({ pending: true });
    await client("/kapso");
    numbers[0].status = "PENDING";
    expect((await client("/kapso/finish")).json).toEqual({ pending: true });
    expect(await binding()).toBeNull();
  });

  it("guarda el número sin la llave y registra el aviso firmado", async () => {
    expect((await connected()).json).toEqual({ label: "Vet · +52 55 1111 2222", problem: null });
    expect(await binding()).toEqual({ external_id: `9${n}|kapso|777`, route_key: `9${n}`, label: "Vet · +52 55 1111 2222", last_error: null });
    expect(calls.at(-1)).toMatchObject({ method: "POST", body: { whatsapp_webhook: { kind: "meta", url: "https://app.mx/webhook/kapso", secret_key: await secret(), active: true } } });
    expect(JSON.stringify((await admin(`/tenants/${tenant}`)).json)).not.toContain(KEY);
    expect((await client("/kapso")).status).toBe(409);
  });

  it("actualiza el aviso si el número ya tenía uno, y renueva el mismo número si falló", async () => {
    webhooks = [{ id: "w-1" }];
    await connected();
    expect(calls.at(-1)).toMatchObject({ method: "PATCH" });
    await db.prepare("UPDATE channel_bindings SET last_error = 'x' WHERE tenant_id = ? AND channel = 'whatsapp'").bind(tenant).run();
    await client("/kapso");
    expect(calls.at(-1)!.body.setup_link).toMatchObject({ reconnect_phone_number: "+525511112222" });
    expect(calls.at(-1)!.body.setup_link).not.toHaveProperty("allowed_connection_types");
  });

  it("envía y baja archivos con la llave, sin mandarla en la descarga", async () => {
    await connected();
    const externalId = (await getChannelExternalId(db, tenant, "whatsapp"))!;
    expect(await whatsappChannelProvider.sendMessage(externalId, "5215500001111", "hola")).toEqual({ id: "wamid.1" });
    expect(calls.at(-1)!.url.href).toBe(`https://api.kapso.ai/meta/whatsapp/v24.0/9${n}/messages`);
    expect(calls.at(-1)!.headers.get("Authorization")).toBeNull();
    const file = await whatsappChannelProvider.fetchMedia!(externalId, "media-1");
    expect(file.mimeType).toBe("audio/ogg");
    expect(calls.at(-2)!.url.searchParams.get("phone_number_id")).toBe(`9${n}`);
    expect(calls.at(-1)!.headers.get("X-API-Key")).toBeNull();
  });

  it("libera el número al desconectar", async () => {
    await connected();
    expect(await disconnect(db, tenant, "whatsapp")).toBe(true);
    expect(calls.at(-1)).toMatchObject({ method: "DELETE" });
    expect(calls.at(-1)!.url.pathname).toBe(`/platform/v1/whatsapp/phone_numbers/9${n}`);
  });
});

describe("avisos de Kapso", () => {
  const sign = async (body: string, key: string) => {
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return Buffer.from(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(body))).toString("hex");
  };
  const post = (body: string, signature: string, agent: unknown) =>
    app.fetch(new Request("https://app.mx/webhook/kapso", { method: "POST", headers: { "X-Webhook-Signature": signature }, body }), { ...env(), AGENT: agent }, { waitUntil() {}, passThroughOnException() {} } as any);

  it("rechaza firmas ajenas y entrega los mensajes al asistente del negocio", async () => {
    await connected();
    const seen: any[] = [];
    const agent = { idFromName: (x: string) => x, get: () => ({ fetch: async (_: string, init: RequestInit) => (seen.push(JSON.parse(String(init.body))), Response.json({ replyText: "Hola" })) }) };
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{ id: "777", changes: [{ field: "messages", value: { metadata: { phone_number_id: `9${n}` }, messages: [{ id: `wamid.in${n}`, from: "5215500001111", type: "text", text: { body: "¿Abren hoy?" } }] } }] }],
    });
    expect((await post(body, await sign(body, "otro"), agent)).status).toBe(401);
    expect((await post(body, "", agent)).status).toBe(401);
    expect(seen).toHaveLength(0);
    expect((await post(body, await sign(body, await secret()), agent)).status).toBe(200);
    expect(seen).toMatchObject([{ tenantId: tenant, channel: "whatsapp", userText: "¿Abren hoy?" }]);
    expect(calls.at(-1)!.body).toMatchObject({ to: "5215500001111", text: { body: "Hola" } });
  });
});
