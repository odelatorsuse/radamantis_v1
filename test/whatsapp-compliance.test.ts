import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { savePendingPages, takePendingPage } from "../src/channels/connections";
import { clientApp } from "../src/client/routes";
import { createSessionToken } from "../src/client/session";
import { createBroadcast, listBroadcasts, previewAudience, runBroadcasts } from "../src/crm/broadcasts";
import { getContactByRef, importContacts, touchInbound, updateContact } from "../src/crm/contacts";
import { runReminders } from "../src/crm/reminders";
import { getCrmSettings, saveCrmSettings } from "../src/crm/settings";
import { applyTemplateUpdate, compileTemplate, listPresets, listTemplates } from "../src/crm/templates";
import { getKit } from "../src/crm/kits";
import { isPaused } from "../src/handoff";
import { handleMetaWebhook } from "../src/metaWebhook";
import { getTranscript } from "../src/messages";
import { sqlTime } from "../src/crm/types";
import { FOCUS_VERTICALS } from "../src/verticals/registry";
import { createRealD1, seedTenant } from "./realD1";

let db: D1Database;
let dispose: () => Promise<void>;
let n = 0;
let tenant: string;
let phoneId: string;
let waba: string;
const SECRET = "secreto-de-prueba";

beforeAll(async () => {
  ({ db, dispose } = await createRealD1());
}, 60_000);
afterAll(() => dispose());
beforeEach(async () => {
  n += 1;
  [tenant, phoneId, waba] = [`w${n}`, `10${n}`, `20${n}`];
  await seedTenant(db, tenant, "veterinaria", "Vet Prueba", "whatsapp", `${phoneId}|tok|${waba}`);
  await db.prepare("UPDATE channel_bindings SET route_key = ? WHERE tenant_id = ?").bind(phoneId, tenant).run();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await db.batch([db.prepare("DELETE FROM broadcasts"), db.prepare("DELETE FROM crm_settings"), db.prepare("DELETE FROM appointments")]);
});

type Call = { method: string; path: string; body: any };
// Meta de mentira: cada ruta contesta lo que diga la prueba.
function meta(routes: Record<string, unknown> = {}): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\/v[\d.]+/, "");
      const method = init?.method ?? "GET";
      calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : null });
      const found = routes[`${method} ${path}`];
      const result = found instanceof Response ? found.clone() : Response.json(found ?? { success: true, messages: [{ id: `wamid.${calls.length}` }] });
      return result;
    }),
  );
  return calls;
}
const sends = (calls: Call[]) => calls.filter((c) => c.path.endsWith("/messages"));
const graphError = (code: number, message = "error") => Response.json({ error: { code, message } }, { status: 400 });

async function api(method: string, path: string, body?: unknown, as = tenant) {
  const token = await createSessionToken(SECRET, as, 1);
  const env = { DB: db, CLIENT_SESSION_SECRET: SECRET, ADMIN_SESSION_SECRET: "otro", TELEGRAM_WEBHOOK_SECRET: "tg", GOOGLE_OAUTH_CLIENT_ID: "g" };
  const res = await clientApp.request(path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
  return { status: res.status, json: (await res.json()) as any };
}

const agentCalls: any[] = [];
function env() {
  agentCalls.length = 0;
  const stub = {
    fetch: async (_: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      agentCalls.push(body);
      await touchInbound(db, { tenantId: body.tenantId, channel: body.channel, chatId: body.chatId }, body.profileName);
      return Response.json({ replyText: "hola" });
    },
  };
  return { DB: db, OPENAI_API_KEY: "k", AGENT: { idFromName: (s: string) => s, get: () => stub } as never };
}
const hook = (value: object, field = "messages") => ({ object: "whatsapp_business_account", entry: [{ id: waba, changes: [{ field, value: { metadata: { phone_number_id: phoneId }, ...value } }] }] });

const addTemplate = (text: string, over: Record<string, unknown> = {}) => {
  const row = { status: "APPROVED", category: "MARKETING", name: `p${Math.random().toString(36).slice(2)}`, params: '["{{nombre}}"]', buttons: "[]", ...over };
  return db
    .prepare("INSERT INTO wa_templates (tenant_id, waba_id, name, language, category, status, body, buttons, param_count, source_text, params) VALUES (?, ?, ?, 'es_MX', ?, ?, 'x {{1}} x', ?, 1, ?, ?)")
    .bind(tenant, waba, row.name, row.category, row.status, row.buttons, text, row.params)
    .run()
    .then(() => row.name as string);
};

describe("formato de plantillas", () => {
  const compile = (text: string, category: "UTILITY" | "MARKETING" = "UTILITY", buttons?: string[]) => compileTemplate({ title: "x", category, text, buttons }, [{ key: "mascota", label: "Mascota", type: "text" }], "Vet Prueba");

  it("numera los datos, pone ejemplos y escribe el negocio tal cual", () => {
    const c = compile("Hola {{nombre}}, en {{negocio}} esperamos a {{mascota|tu mascota}} mañana.");
    expect(c.body).toBe("Hola {{1}}, en Vet Prueba esperamos a {{2}} mañana.");
    expect(c.params).toEqual(["{{nombre}}", "{{mascota|tu mascota}}"]);
    expect(c.components[0]).toMatchObject({ type: "BODY", example: { body_text: [["Ana", "Luna"]] } });
  });

  it("toda promoción lleva cómo darse de baja", () => {
    const c = compile("Hola {{nombre}}, tenemos descuento en baños esta semana.", "MARKETING", ["Me interesa"]);
    expect(c.footer).toMatch(/BAJA/);
    expect(c.buttons).toEqual(["Me interesa", "No más promociones"]);
    expect(compile("Hola {{nombre}}, tu cita es mañana a las diez.").footer).toBeNull();
  });

  it.each([
    ["{{nombre}}, te esperamos mañana en la clínica", /empiece o termine/],
    ["Te esperamos mañana en la clínica, {{nombre}}!", /empiece o termine/],
    ["Hola {{nombre}} {{mascota}} los esperamos mañana aquí", /palabra entre/],
    ["Hola {{nombre}} y {{mascota}} hoy", /demasiados datos/],
    ["Hola {{apodo}}, te esperamos mañana", /No existe el dato/],
    ["Escríbenos hoy mismo a https://wa.me/5255 para agendar", /enlaces/],
  ])("rechaza antes de mandar: %s", (text, reason) => {
    expect(() => compile(text)).toThrow(reason);
  });

  it("las plantillas sugeridas de todos los giros cumplen el formato", async () => {
    for (const vertical of FOCUS_VERTICALS) {
      const id = `${tenant}-${vertical}`;
      await seedTenant(db, id, vertical, "Negocio", "telegram", id);
      const presets = await listPresets(db, id, true);
      expect(presets.length).toBeGreaterThan(2);
      for (const p of presets) expect(() => compileTemplate(p, getKit(vertical).fields, "Negocio"), `${vertical}: ${p.title}`).not.toThrow();
    }
  });
});

describe("plantillas contra Meta", () => {
  it("crea, sincroniza y borra; el negocio nunca ve las de otro", async () => {
    const calls = meta({
      [`POST /${waba}/message_templates`]: { id: "1", status: "PENDING", category: "MARKETING" },
      [`GET /${waba}/message_templates`]: { data: [{ name: "vieja", language: "es", category: "UTILITY", status: "APPROVED", components: [{ type: "BODY", text: "Hola {{1}}, tu pedido está listo" }] }] },
    });
    const created = await api("POST", "/crm/whatsapp-templates", { title: "Aviso de vacuna", category: "MARKETING", text: "Hola {{nombre}}, le toca vacuna a {{mascota|tu mascota}} esta semana.", buttons: ["Agendar"] });
    expect(created.status).toBe(201);
    expect(calls[0].body).toMatchObject({ language: "es_MX", category: "MARKETING" });
    expect(calls[0].body.name).toMatch(/^aviso_de_vacuna_/);

    const list = await api("GET", "/crm/whatsapp-templates");
    expect(list.json.templates.map((t: any) => t.status).sort()).toEqual(["APPROVED", "PENDING"]);
    await seedTenant(db, `${tenant}-b`, "clinica", "Otra", "telegram", `${tenant}-b`);
    expect((await api("DELETE", `/crm/whatsapp-templates/${created.json.template.id}`, undefined, `${tenant}-b`)).status).toBe(404);
    expect((await api("DELETE", `/crm/whatsapp-templates/${created.json.template.id}`)).status).toBe(200);
    expect(await listTemplates(db, tenant)).toHaveLength(1);
  });

  it("explica el rechazo de Meta en vez de dar un error genérico", async () => {
    meta({ [`POST /${waba}/message_templates`]: graphError(131042) });
    const res = await api("POST", "/crm/whatsapp-templates", { title: "x", category: "UTILITY", text: "Hola {{nombre}}, tu cita es mañana temprano." });
    expect(res.status).toBe(400);
    expect(res.json.error).toMatch(/método de pago/);
  });

  it("el aviso de Meta cambia el estado solo en su cuenta", async () => {
    const name = await addTemplate("t", { status: "PENDING" });
    await applyTemplateUpdate(db, { wabaId: "999", name, language: "es_MX", status: "REJECTED" });
    expect((await listTemplates(db, tenant))[0].status).toBe("PENDING");
    await handleMetaWebhook(env(), hook({ event: "REJECTED", message_template_name: name, message_template_language: "es_MX", reason: "INVALID_FORMAT" }, "message_template_status_update"));
    expect((await listTemplates(db, tenant))[0]).toMatchObject({ status: "REJECTED", reason: expect.stringMatching(/formato/) });
  });
});

describe("permiso y ventana de 24 horas", () => {
  const TEXT = "Hola {{nombre}}, tenemos promo";
  async function people() {
    await touchInbound(db, { tenantId: tenant, channel: "whatsapp", chatId: "5215500000001" }, "Abierta");
    await touchInbound(db, { tenantId: tenant, channel: "whatsapp", chatId: "5215500000002" }, "SinPermiso");
    await touchInbound(db, { tenantId: tenant, channel: "whatsapp", chatId: "5215500000003" }, "ConPermiso");
    await db.prepare("UPDATE contacts SET last_inbound_at = datetime('now','-2 days') WHERE tenant_id = ? AND name <> 'Abierta'").bind(tenant).run();
    const c = await getContactByRef(db, { tenantId: tenant, channel: "whatsapp", chatId: "5215500000003" });
    await updateContact(db, tenant, c!.id, { optIn: "manual" });
  }

  it("la vista previa y el envío coinciden: sin permiso no sale, con permiso sale por plantilla", async () => {
    await people();
    const name = await addTemplate(TEXT);
    expect(await previewAudience(db, tenant, {})).toMatchObject({ total: 3, reachable: 1, needsTemplate: 1, needsConsent: 1 });
    const calls = meta();
    await createBroadcast(db, tenant, { name: "p", message: TEXT, photoUrl: null, segment: {}, whatsappTemplate: null, scheduledAt: sqlTime(new Date(Date.now() - 1000)) });
    await runBroadcasts(db);
    const out = sends(calls).map((c) => [c.body.to, c.body.type, c.body.template?.name]);
    expect(out).toEqual([["5215500000001", "text", undefined], ["5215500000003", "template", name]]);
    const [b] = await listBroadcasts(db, tenant);
    expect(b.stats).toMatchObject({ sent: 2, reasons: [{ detail: "No ha dado permiso para recibir promociones", count: 1 }] });
  });

  it("registrar permiso en bloque exige declararlo y nunca revive una baja", async () => {
    await people();
    const c = await getContactByRef(db, { tenantId: tenant, channel: "whatsapp", chatId: "5215500000002" });
    await updateContact(db, tenant, c!.id, { optedOut: true });
    expect((await api("POST", "/crm/contacts/consent", { segment: {} })).status).toBe(400);
    expect((await api("POST", "/crm/contacts/consent", { segment: {}, attest: true })).json.updated).toBe(1);
    expect(await getContactByRef(db, { tenantId: tenant, channel: "whatsapp", chatId: "5215500000002" })).toMatchObject({ optInAt: null });
  });

  it("los importados traen el permiso que declaró el negocio", async () => {
    await importContacts(db, tenant, [{ name: "Eva", phone: "5512345678" }] as never, null);
    expect(await previewAudience(db, tenant, {})).toMatchObject({ total: 1, needsTemplate: 1, needsConsent: 0 });
  });

  it("el recordatorio de cita no necesita permiso, usa la plantilla sola y sus botones confirman", async () => {
    await people();
    const settings = await getCrmSettings(db, tenant);
    await saveCrmSettings(db, tenant, { ...settings, remindersEnabled: true, reminderHours: [24], reminderText: "Hola {{nombre}}, tu cita es mañana" });
    const name = await addTemplate("Hola {{nombre}}, tu cita es mañana", { category: "UTILITY", buttons: '["Confirmo","Reagendar"]' });
    const now = new Date("2026-12-10T18:00:00Z");
    const start = new Date(now.getTime() + 23.5 * 3600_000);
    await db
      .prepare("INSERT INTO appointments (tenant_id, channel, chat_id, start_utc, end_utc, summary, attendee_name, attendee_contact, created_at) VALUES (?, 'whatsapp', '5215500000002', ?, ?, 'C', 'A', '1', ?)")
      .bind(tenant, start.toISOString(), start.toISOString(), sqlTime(new Date(now.getTime() - 5 * 86_400_000)))
      .run();
    const calls = meta();
    await runReminders(db, now);
    const [msg] = sends(calls);
    expect(msg.body.template.name).toBe(name);
    const payloads = msg.body.template.components.filter((c: any) => c.type === "button").map((c: any) => c.parameters[0].payload);
    expect(payloads).toHaveLength(2);
    expect(payloads.every((p: string) => !p.startsWith("t:"))).toBe(true);
  });

  it("la bandeja retoma un chat cerrado solo con plantilla aprobada", async () => {
    await people();
    const c = await getContactByRef(db, { tenantId: tenant, channel: "whatsapp", chatId: "5215500000003" });
    const pending = await addTemplate("a", { status: "PENDING" });
    const ok = await addTemplate("b");
    const calls = meta();
    const send = (name: string) => api("POST", `/crm/contacts/${c!.id}/send-template`, { template: { name, language: "es_MX", params: ["{{nombre}}"] } });
    expect((await send(pending)).status).toBe(400);
    expect((await send(ok)).status).toBe(200);
    expect(sends(calls)[0].body.template.components[0].parameters[0].text).toBe("ConPermiso");
  });
});

describe("avisos de WhatsApp", () => {
  const message = { from: "5215511112222", from_user_id: "MX.abc123", id: "wamid.A", type: "text", text: { body: "hola" } };

  it("un reintento de Meta no se contesta dos veces", async () => {
    const calls = meta();
    await handleMetaWebhook(env(), hook({ messages: [message] }));
    const first = agentCalls.length;
    await handleMetaWebhook(env(), hook({ messages: [message] }));
    expect([first, agentCalls.length]).toEqual([1, 0]);
    expect(sends(calls)).toHaveLength(1);
  });

  it("quien deja de compartir su teléfono sigue siendo el mismo contacto", async () => {
    const calls = meta();
    await handleMetaWebhook(env(), hook({ messages: [{ ...message, id: "wamid.B" }] }));
    await handleMetaWebhook(env(), hook({ messages: [{ from_user_id: "MX.abc123", id: "wamid.C", type: "text", text: { body: "otra vez" } }] }));
    expect(agentCalls[0].chatId).toBe("5215511112222");
    // Y a quien nunca lo compartió se le contesta por su identificador.
    await handleMetaWebhook(env(), hook({ messages: [{ from_user_id: "MX.nuevo9", id: "wamid.D", type: "text", text: { body: "hola" } }] }));
    expect(sends(calls).at(-1)!.body).toMatchObject({ recipient: "MX.nuevo9" });
    expect((await getContactByRef(db, { tenantId: tenant, channel: "whatsapp", chatId: "MX.nuevo9" }))!.phone).toBeNull();
  });

  it("contestar desde el teléfono pausa al asistente y queda en la bandeja", async () => {
    meta();
    await handleMetaWebhook(env(), hook({ message_echoes: [{ from: "1", to: "5215511112222", id: "wamid.E", type: "text", text: { body: "Yo te atiendo" } }] }, "smb_message_echoes"));
    const ref = { tenantId: tenant, channel: "whatsapp", chatId: "5215511112222" };
    expect(await isPaused(db, ref)).toBe(true);
    expect((await getTranscript(db, ref)).at(-1)).toMatchObject({ content: "Yo te atiendo", sentBy: "human" });
  });

  it("un envío aceptado que después falla se corrige, y la falta de pago se ve en Canales", async () => {
    await touchInbound(db, { tenantId: tenant, channel: "whatsapp", chatId: "5215511112222" }, "Ana");
    meta({ [`POST /${phoneId}/messages`]: { messages: [{ id: `wamid.${tenant}` }] } });
    await createBroadcast(db, tenant, { name: "p", message: "hola", photoUrl: null, segment: {}, whatsappTemplate: null, scheduledAt: sqlTime(new Date(Date.now() - 1000)) });
    await runBroadcasts(db);
    const status = (extra: object) => handleMetaWebhook(env(), hook({ statuses: [{ id: `wamid.${tenant}`, recipient_id: "5215511112222", ...extra }] }));
    await status({ status: "read" });
    await status({ status: "delivered" });
    expect((await listBroadcasts(db, tenant))[0].stats).toMatchObject({ sent: 1, delivered: 1, read: 1 });
    await status({ status: "failed", errors: [{ code: 131042 }] });
    expect((await listBroadcasts(db, tenant))[0].stats).toMatchObject({ sent: 0 });
    const card = (await api("GET", "/channels")).json.channels.find((c: any) => c.channel === "whatsapp");
    expect(card.problem).toMatch(/pago/);
  });

  it("«dejar de recibir ofertas» en WhatsApp es una baja, y se puede revertir", async () => {
    const ref = { tenantId: tenant, channel: "whatsapp", chatId: "5215511112222" };
    await touchInbound(db, ref, "Ana");
    const pref = (value: string) => handleMetaWebhook(env(), hook({ user_preferences: [{ wa_id: "5215511112222", category: "marketing_messages", value }] }, "user_preferences"));
    await pref("stop");
    expect((await getContactByRef(db, ref))!.optedOutAt).not.toBeNull();
    await pref("resume");
    expect(await getContactByRef(db, ref)).toMatchObject({ optedOutAt: null, optInSource: "whatsapp" });
  });
});

describe("conectar canales desde la consola", () => {
  const configure = () => db.prepare("UPDATE platform_settings SET meta_app_id = 'app', meta_app_secret = 'sec', meta_whatsapp_config_id = 'cfg'").run();
  const signup = (over: Record<string, unknown> = {}) => ({
    "GET /oauth/access_token": { access_token: "nuevo" },
    "GET /me": { client_business_id: "b1" },
    "POST /b1/system_user_access_tokens": { access_token: "permanente" },
    "GET /debug_token": { data: { granular_scopes: [{ scope: "whatsapp_business_management", target_ids: ["777"] }] } },
    "GET /777/phone_numbers": { data: [{ id: `88${n}`, display_phone_number: "+52 55 1111 2222", verified_name: "Vet", platform_type: "NOT_APPLICABLE", status: "PENDING" }] },
    ...over,
  });
  const binding = () => db.prepare("SELECT external_id, route_key, label, last_error, pin FROM channel_bindings WHERE tenant_id = ? AND channel = 'whatsapp'").bind(tenant).first<any>();

  it("número nuevo: guarda, suscribe y registra con PIN; nunca devuelve el token", async () => {
    await configure();
    const calls = meta(signup());
    // La cuenta que dice el navegador no cuenta si Meta no la autorizó.
    const res = await api("POST", "/channels/whatsapp/signup", { code: "c", wabaId: "999" });
    expect(res.json).toMatchObject({ label: "Vet · +52 55 1111 2222", problem: null });
    expect(JSON.stringify(res.json)).not.toContain("nuevo");
    expect(JSON.stringify(res.json)).not.toContain("permanente");
    // Se guarda el token sin vencimiento, no el de 60 días que da la plantilla de Meta.
    expect(await binding()).toMatchObject({ external_id: `88${n}|permanente|777`, route_key: `88${n}`, pin: expect.stringMatching(/^\d{6}$/) });
    expect(calls.map((c) => c.path)).toEqual(expect.arrayContaining(["/777/subscribed_apps", `/88${n}/register`]));
  });

  it("si Meta no da un token sin vencimiento, conecta con el de 60 días y lo avisa", async () => {
    await configure();
    vi.spyOn(console, "error").mockImplementation(() => {});
    meta(signup({ "POST /b1/system_user_access_tokens": graphError(200) }));
    const res = await api("POST", "/channels/whatsapp/signup", { code: "c", sharedWithApp: true });
    expect(res.json.problem).toMatch(/vence en 60 días/);
    expect(await binding()).toMatchObject({ external_id: `88${n}|nuevo|777`, last_error: expect.stringMatching(/60 días/) });
  });

  it("número compartido con el teléfono: no se vuelve a registrar", async () => {
    await configure();
    const calls = meta(signup());
    await api("POST", "/channels/whatsapp/signup", { code: "c", sharedWithApp: true });
    expect(calls.some((c) => c.path.endsWith("/register"))).toBe(false);
  });

  it("si ya tenía PIN lo pide, y al escribirlo queda activo", async () => {
    await configure();
    meta(signup({ [`POST /88${n}/register`]: graphError(133005) }));
    expect((await api("POST", "/channels/whatsapp/signup", { code: "c" })).json).toMatchObject({ needsPin: true });
    meta();
    expect((await api("POST", "/channels/whatsapp/register", { pin: "12" })).status).toBe(400);
    expect((await api("POST", "/channels/whatsapp/register", { pin: "123456" })).json.problem).toBeNull();
    expect(await binding()).toMatchObject({ pin: "123456", last_error: null });
  });

  it("no deja robar la cuenta conectada a otro negocio", async () => {
    await configure();
    const other = `${tenant}-b`;
    await seedTenant(db, other, "clinica", "Otra", "telegram", other);
    meta(signup());
    await api("POST", "/channels/whatsapp/signup", { code: "c", sharedWithApp: true });
    const res = await api("POST", "/channels/whatsapp/signup", { code: "c", sharedWithApp: true }, other);
    expect(res.status).toBe(400);
    expect(res.json.error).toMatch(/otro negocio/);
  });

  it("Telegram valida el token, y desconectar solo toca al propio negocio", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, result: { username: "vet_bot" } })));
    expect((await api("POST", "/channels/telegram", { fields: { token: "abc" } })).status).toBe(400);
    const token = `12345${n}:${"a".repeat(35)}`;
    expect((await api("POST", "/channels/telegram", { fields: { token } })).json).toEqual({ label: "@vet_bot", problem: null });
    const other = `${tenant}-b`;
    await seedTenant(db, other, "clinica", "Otra", "web", "https://otra.mx");
    expect((await api("DELETE", "/channels/telegram", undefined, other)).status).toBe(404);
    expect((await api("DELETE", "/channels/telegram")).status).toBe(200);
  });

  it("la lista nunca incluye tokens", async () => {
    const { json } = await api("GET", "/channels");
    expect(JSON.stringify(json)).not.toMatch(/\|tok\|/);
  });

  it("elegir Página sirve una sola vez", async () => {
    const pages = [{ pageId: "p1", pageName: "Uno", pageAccessToken: "a", instagramBusinessAccountId: null }];
    const id = await savePendingPages(db, tenant, pages);
    expect(await takePendingPage(db, id, "p1")).toMatchObject({ tenantId: tenant });
    expect(await takePendingPage(db, id, "p1")).toBeNull();
  });
});
