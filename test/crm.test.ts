import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationAgent } from "../src/agent";
import { clientApp } from "../src/client/routes";
import { createSessionToken } from "../src/client/session";
import { cancelBroadcast, createBroadcast, listBroadcasts, previewAudience, runBroadcasts } from "../src/crm/broadcasts";
import { addTag, getContactByRef, getFields, getTags, importContacts, listContacts, normalizeFieldValue, setField, toWhatsAppId, touchInbound } from "../src/crm/contacts";
import { isGreeting, matchesKeyword } from "../src/crm/engine";
import { createFlow, getFlow, validateFlow, type FlowInput } from "../src/crm/flows";
import { getKit } from "../src/crm/kits";
import { runReminders } from "../src/crm/reminders";
import { getCrmSettings, saveCrmSettings } from "../src/crm/settings";
import { resumeDueRuns } from "../src/crm/tick";
import { enqueueDateFlows } from "../src/crm/triggers";
import { sqlTime, type FlowNode } from "../src/crm/types";
import { deleteTenant } from "../src/admin/repository";
import { runNoShowSweep } from "../src/noShowSweep";
import { createOAuthState, verifyOAuthState, verifySignedToken } from "../src/session";
import { FOCUS_VERTICALS, listVerticalTemplates } from "../src/verticals/registry";
import { appendMessage } from "../src/messages";
import { widgetApp } from "../src/widget";
import { createRealD1, seedTenant, stubNetwork, type SentCall } from "./realD1";

let db: D1Database;
let dispose: () => Promise<void>;
let n = 0;
let tenant: string;
const SECRET = "secreto-de-prueba";

beforeAll(async () => {
  ({ db, dispose } = await createRealD1());
}, 60_000);
afterAll(() => dispose());
beforeEach(async () => {
  // Un tenant nuevo por prueba: aísla sin tener que limpiar tablas.
  tenant = `t${++n}`;
  await seedTenant(db, tenant, "veterinaria", "Vet Prueba");
});
afterEach(async () => {
  vi.unstubAllGlobals();
  // Los barridos son globales; lo que dejó pendiente una prueba no debe
  // aparecer en la siguiente.
  await db.batch([
    db.prepare("DELETE FROM flow_runs"),
    db.prepare("DELETE FROM flows"),
    db.prepare("DELETE FROM broadcasts"),
    db.prepare("DELETE FROM crm_settings"),
    db.prepare("DELETE FROM appointments"),
  ]);
});

function agent() {
  const env = {
    DB: db,
    OPENAI_API_KEY: "k",
    VECTORIZE: { query: vi.fn().mockResolvedValue({ matches: [] }) },
  };
  // El embedding también va por fetch; el RAG no es lo que se prueba aquí.
  const state = { storage: { get: async () => undefined, put: async () => {}, delete: async () => {}, setAlarm: async () => {} } };
  const instance = new ConversationAgent(state as never, env as never);
  return async (text: string, extra: Record<string, unknown> = {}) => {
    const res = await instance.fetch(
      new Request("https://a/reply", {
        method: "POST",
        body: JSON.stringify({ tenantId: tenant, channel: "telegram", chatId: "100", userText: text, verticalId: "veterinaria", profileName: "Ana López", ...extra }),
      }),
    );
    return (await res.json()) as { replyText: string | null; replies?: { text: string; buttons?: { id: string; title: string }[] }[] };
  };
}

vi.mock("../src/rag/embeddings", () => ({ embedText: vi.fn().mockResolvedValue({ embedding: [0.1], totalTokens: 1 }) }));

const telegram = (calls: SentCall[]) => calls.filter((c) => c.url.includes("api.telegram.org"));
const openai = (calls: SentCall[]) => calls.filter((c) => c.url.includes("api.openai.com"));
const buttonsOf = (call: SentCall) => (call.body.reply_markup.inline_keyboard as { text: string; callback_data: string }[][]).flat();
const ref = (chatId = "100", channel = "telegram") => ({ tenantId: tenant, channel, chatId });

const flow = (over: Partial<FlowInput>): FlowInput => ({ name: "Prueba", active: true, triggerType: "keyword", triggerConfig: { keywords: ["promo"] }, startNode: "a", nodes: [], ...over });

async function book(startMs: number, opts: { chatId?: string; channel?: string; createdMs?: number } = {}): Promise<number> {
  const start = new Date(startMs);
  const row = await db
    .prepare(
      `INSERT INTO appointments (tenant_id, channel, chat_id, start_utc, end_utc, summary, attendee_name, attendee_contact, created_at)
       VALUES (?, ?, ?, ?, ?, 'Consulta', 'Ana', '5551112222', ?) RETURNING id`,
    )
    .bind(tenant, opts.channel ?? "telegram", opts.chatId ?? "100", start.toISOString(), new Date(startMs + 30 * 60_000).toISOString(), sqlTime(new Date(opts.createdMs ?? startMs - 5 * 86_400_000)))
    .first<{ id: number }>();
  return row!.id;
}

describe("contactos", () => {
  it("registra a la persona una sola vez y no pisa el nombre que ya tenía", async () => {
    expect((await touchInbound(db, ref(), "Ana")).isNew).toBe(true);
    const again = await touchInbound(db, ref(), "Otro Nombre");
    expect(again.isNew).toBe(false);
    expect(again.contact.name).toBe("Ana");
  });

  it("filtra por etiquetas, etapa y campo; nunca devuelve contactos de otro negocio", async () => {
    const other = `${tenant}-b`;
    await seedTenant(db, other, "clinica", "Otra");
    const { contact: ana } = await touchInbound(db, ref("1"), "Ana");
    const { contact: beto } = await touchInbound(db, ref("2"), "Beto");
    await touchInbound(db, { ...ref("1"), tenantId: other }, "Ajena");
    await addTag(db, tenant, ana.id, " VIP ");
    await addTag(db, tenant, ana.id, "perro");
    await addTag(db, tenant, beto.id, "perro");
    await setField(db, tenant, ana.id, "mascota", "Firulais");

    const names = async (s: object) => (await listContacts(db, tenant, s)).contacts.map((c) => c.name).sort();
    expect(await names({})).toEqual(["Ana", "Beto"]);
    expect(await names({ tags: ["vip", "perro"] })).toEqual(["Ana"]);
    expect(await names({ tags: ["perro"], excludeTags: ["vip"] })).toEqual(["Beto"]);
    expect(await names({ fieldKey: "mascota", fieldValue: "firulais" })).toEqual(["Ana"]);
    expect(await names({ search: "bet" })).toEqual(["Beto"]);
    expect(await names({ stages: ["cliente"] })).toEqual([]);
  });

  it("entiende fechas en español y rechaza las imposibles", () => {
    expect(normalizeFieldValue("date", "15/03/2027")).toBe("2027-03-15");
    expect(normalizeFieldValue("date", "es el 3 de abril de 2027")).toBe("2027-04-03");
    expect(normalizeFieldValue("date", "31/02/2027")).toBeNull();
    expect(normalizeFieldValue("phone", "55 1234")).toBeNull();
  });

  it("importa sin duplicar y con el formato que WhatsApp usa al contestar", async () => {
    expect(toWhatsAppId("55 1234 5678")).toBe("5215512345678");
    const rows = [{ name: "Ana", phone: "55 1234 5678" }, { name: "Ana 2", phone: "+52 55 1234 5678" }, { name: "Mal", phone: "123" }];
    expect(await importContacts(db, tenant, rows, "Lista")).toEqual({ created: 1, existing: 0, invalid: 1 });
    expect(await importContacts(db, tenant, rows, "Lista")).toEqual({ created: 0, existing: 1, invalid: 1 });
    const c = await getContactByRef(db, ref("5215512345678", "whatsapp"));
    expect(await getTags(db, c!.id)).toEqual(["lista"]);
  });
});

describe("kits por giro", () => {
  it("todos los flujos de todos los giros se pueden activar tal cual", () => {
    for (const id of [...listVerticalTemplates().map((t) => t.verticalId), "otro"]) {
      for (const f of getKit(id).flows) expect([id, f.name, validateFlow({ ...f, active: true })]).toEqual([id, f.name, null]);
      for (const f of getKit(id).flows) expect(f.active).toBe(false);
    }
  });
});

describe("palabras clave y saludos", () => {
  it("compara palabras completas, sin acentos", () => {
    expect(matchesKeyword("Quiero la PROMOCIÓN", ["promocion"])).toBe(true);
    expect(matchesKeyword("quiero solicitar algo", ["cita"])).toBe(false);
  });
  it("una pregunta concreta no es un saludo", () => {
    expect(isGreeting("¡Hola, buenas tardes!")).toBe(true);
    expect(isGreeting("hola, ¿cuánto cuesta la consulta?")).toBe(false);
  });
});

describe("flujos dentro de la conversación", () => {
  it("saluda con menú, el botón llega a la IA y el historial queda completo", async () => {
    const calls = stubNetwork();
    const kitWelcome = getKit("veterinaria").flows[0];
    await createFlow(db, tenant, { ...kitWelcome, active: true });
    const say = agent();

    expect((await say("Hola")).replyText).toBeNull();
    const [menu] = telegram(calls);
    expect(menu.body.text).toContain("Hola Ana");
    expect(menu.body.text).toContain("Vet Prueba");
    expect(openai(calls)).toHaveLength(0);

    const vacunas = buttonsOf(menu).find((b) => b.text === "Vacunas")!;
    const res = await say("Vacunas", { payload: vacunas.callback_data });
    expect(res.replyText).toBe("Respuesta de la IA");
    expect(openai(calls)[0].body.messages.at(-1).content).toContain("información sobre vacunas");

    const { results } = await db.prepare("SELECT role, content FROM messages WHERE tenant_id = ? ORDER BY id").bind(tenant).all<{ role: string; content: string }>();
    expect(results.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(results[2].content).toBe("Vacunas");
  });

  it("una pregunta concreta como primer mensaje la contesta la IA, no el menú", async () => {
    const calls = stubNetwork();
    await createFlow(db, tenant, { ...getKit("veterinaria").flows[0], active: true });
    expect((await agent()("Hola, ¿cuánto cuesta una consulta?")).replyText).toBe("Respuesta de la IA");
    expect(telegram(calls)).toHaveLength(0);
  });

  it("pregunta, valida, reintenta una vez, guarda y sigue", async () => {
    const calls = stubNetwork();
    const nodes: FlowNode[] = [
      { id: "a", type: "question", text: "¿Cuándo le toca vacuna?", saveTo: "proxima_vacuna", next: "b" },
      { id: "b", type: "action", action: "add_tag", value: "Vacuna", next: "c" },
      { id: "c", type: "message", text: "Anotado: {{proxima_vacuna}}" },
    ];
    await createFlow(db, tenant, flow({ nodes }));
    const say = agent();
    await say("quiero la promo");
    await say("pronto");
    expect(telegram(calls).at(-1)!.body.text).toContain("No entendí la fecha");
    await say("15/03/2027");
    expect(telegram(calls).at(-1)!.body.text).toBe("Anotado: 2027-03-15");
    const contact = (await getContactByRef(db, ref()))!;
    expect(await getFields(db, contact.id)).toEqual({ proxima_vacuna: "2027-03-15" });
    expect(await getTags(db, contact.id)).toEqual(["vacuna"]);
  });

  it("si el cliente cambia de tema en vez de contestar, responde la IA", async () => {
    stubNetwork();
    await createFlow(db, tenant, flow({ nodes: [{ id: "a", type: "question", text: "¿Tu nombre?", saveTo: "nombre", next: null }] }));
    const say = agent();
    await say("promo");
    expect((await say("¿a qué hora abren?")).replyText).toBe("Respuesta de la IA");
    expect((await getContactByRef(db, ref()))!.name).toBe("Ana López");
  });

  it("un botón de otra persona no ejecuta nada en mi conversación", async () => {
    const calls = stubNetwork();
    await createFlow(db, tenant, flow({ nodes: [{ id: "a", type: "message", text: "Elige", buttons: [{ title: "Sí", next: "b" }] }, { id: "b", type: "message", text: "secreto" }] }));
    const say = agent();
    await say("promo");
    const id = buttonsOf(telegram(calls)[0])[0].callback_data;
    await say("Sí", { payload: id, chatId: "200" });
    expect(telegram(calls).some((c) => c.body.text === "secreto")).toBe(false);
  });

  it("un ciclo sin espera se detiene y queda como fallido", async () => {
    stubNetwork();
    const id = await createFlow(db, tenant, flow({ nodes: [{ id: "a", type: "action", action: "add_tag", value: "x", next: "b" }, { id: "b", type: "action", action: "remove_tag", value: "x", next: "a" }] }));
    await agent()("promo");
    const run = await db.prepare("SELECT status, error FROM flow_runs WHERE flow_id = ?").bind(id).first<{ status: string; error: string }>();
    expect(run!.status).toBe("failed");
    expect(run!.error).toContain("da vueltas");
  });

  it("en el widget los mensajes y botones viajan en la respuesta", async () => {
    stubNetwork();
    await createFlow(db, tenant, { ...getKit("veterinaria").flows[0], active: true });
    const res = await agent()("hola", { channel: "web", profileName: undefined });
    expect(res.replies![0].buttons!.map((b) => b.title)).toContain("Agendar cita");
    expect(res.replyText).toContain("1. Agendar cita");
  });

  it("en un grupo no crea ficha ni dispara flujos", async () => {
    stubNetwork();
    await createFlow(db, tenant, { ...getKit("veterinaria").flows[0], active: true });
    await agent()("hola", { chatId: "-500", senderId: "9" });
    expect(await getContactByRef(db, ref("-500"))).toBeNull();
  });

  it("la IA guarda datos en la ficha y conserva la agenda en el mismo turno", async () => {
    let turn = 0;
    const calls = stubNetwork(() => {
      turn += 1;
      if (turn > 1) return { content: "Listo" };
      return { content: null, tool_calls: [{ id: "1", type: "function", function: { name: "saveContactInfo", arguments: JSON.stringify({ name: "Ana Ruiz", campo_mascota: "Luna", interested: true }) } }] };
    });
    expect((await agent()("Soy Ana Ruiz, mi perrita es Luna")).replyText).toBe("Listo");
    const contact = (await getContactByRef(db, ref()))!;
    expect(contact).toMatchObject({ name: "Ana Ruiz", stage: "interesado" });
    expect(await getFields(db, contact.id)).toEqual({ mascota: "Luna" });
    expect(openai(calls)[1].body.tools?.length).toBeGreaterThan(0);
  });

  it("si el CRM falla (tablas sin migrar), el bot contesta igual", async () => {
    stubNetwork();
    const broken = new Proxy(db, {
      get: (t, k) =>
        k === "prepare"
          ? (sql: string) => {
              if (/contacts|flows|flow_runs|crm_settings/.test(sql)) throw new Error("no such table");
              return t.prepare(sql);
            }
          : Reflect.get(t, k),
    });
    const original = db;
    db = broken;
    try {
      expect((await agent()("Hola")).replyText).toBe("Respuesta de la IA");
    } finally {
      db = original;
    }
  });
});

describe("esperas, etiquetas y fechas", () => {
  it("una etiqueta arranca el flujo, la espera se respeta y sigue a su hora", async () => {
    const calls = stubNetwork();
    await createFlow(db, tenant, flow({ triggerType: "tag_added", triggerConfig: { tag: "VIP" }, nodes: [{ id: "a", type: "wait", amount: 2, unit: "days", next: "b" }, { id: "b", type: "message", text: "Hola {{nombre}}" }] }));
    const { contact } = await touchInbound(db, ref(), "Ana López");
    await addTag(db, tenant, contact.id, "vip");
    await resumeDueRuns(db);
    await resumeDueRuns(db);
    expect(telegram(calls)).toHaveLength(0);
    // Mediodía en México, tres días después.
    const later = new Date(Date.now() + 3 * 86_400_000);
    later.setUTCHours(18, 0, 0, 0);
    expect(await resumeDueRuns(db, later)).toBe(1);
    expect(telegram(calls).map((c) => c.body.text)).toEqual(["Hola Ana"]);
    expect(await resumeDueRuns(db, later)).toBe(0);
  });

  it("de noche no escribe: lo pospone", async () => {
    const calls = stubNetwork();
    await createFlow(db, tenant, flow({ triggerType: "tag_added", triggerConfig: { tag: "vip" }, nodes: [{ id: "a", type: "message", text: "Hola" }] }));
    const { contact } = await touchInbound(db, ref(), "Ana");
    await addTag(db, tenant, contact.id, "vip");
    const night = new Date(Date.now() + 2 * 86_400_000);
    night.setUTCHours(8, 0, 0, 0);
    await resumeDueRuns(db, night);
    expect(telegram(calls)).toHaveLength(0);
  });

  it("avisa la vacuna 7 días antes y una sola vez", async () => {
    stubNetwork();
    const aviso = getKit("veterinaria").flows.find((f) => f.name.startsWith("Aviso de vacuna"))!;
    await createFlow(db, tenant, { ...aviso, active: true });
    const { contact } = await touchInbound(db, ref(), "Ana");
    await setField(db, tenant, contact.id, "proxima_vacuna", "2027-03-15");
    expect(await enqueueDateFlows(db, new Date("2027-03-07T18:00:00Z"))).toBe(0);
    expect(await enqueueDateFlows(db, new Date("2027-03-08T12:00:00Z"))).toBe(0); // 6:00 en México
    expect(await enqueueDateFlows(db, new Date("2027-03-08T18:00:00Z"))).toBe(1);
    expect(await enqueueDateFlows(db, new Date("2027-03-08T18:30:00Z"))).toBe(0);
    await db.prepare("UPDATE flow_runs SET status = 'done'").run();
    expect(await enqueueDateFlows(db, new Date("2027-03-08T19:00:00Z"))).toBe(0);
  });
});

describe("recordatorios de cita", () => {
  const noon = new Date("2027-05-10T18:00:00Z").getTime();
  const enable = async (hours = [24, 2]) => saveCrmSettings(db, tenant, { ...(await getCrmSettings(db, tenant)), remindersEnabled: true, reminderHours: hours });

  it("apagados por defecto", async () => {
    const calls = stubNetwork();
    await touchInbound(db, ref(), "Ana");
    await book(noon + 5 * 3600_000);
    await runReminders(db, new Date(noon));
    expect(calls).toHaveLength(0);
  });

  it("manda uno, no lo repite, y el cliente confirma con el botón", async () => {
    const calls = stubNetwork();
    await enable();
    await touchInbound(db, ref(), "Ana");
    const id = await book(noon + 20 * 3600_000);
    expect((await runReminders(db, new Date(noon))).sent).toBe(1);
    expect((await runReminders(db, new Date(noon + 60_000))).sent).toBe(0);
    const [msg] = telegram(calls);
    expect(msg.body.text).toContain("martes 11 de mayo a las 08:00");
    const confirm = buttonsOf(msg)[0];
    expect(confirm.callback_data).toBe(`a:${id}:ok`);

    await db.prepare("UPDATE appointments SET start_utc = ? WHERE id = ?").bind(new Date(Date.now() + 86_400_000).toISOString(), id).run();
    await agent()("Confirmo", { payload: confirm.callback_data });
    expect((await db.prepare("SELECT confirmed_at FROM appointments WHERE id = ?").bind(id).first<{ confirmed_at: string }>())!.confirmed_at).toBeTruthy();
    expect(openai(calls)).toHaveLength(0);
  });

  it("si coinciden dos avisos solo sale el más cercano, y no avisa citas recién agendadas", async () => {
    stubNetwork();
    await enable();
    await touchInbound(db, ref(), "Ana");
    await book(noon + 1.5 * 3600_000);
    expect(await runReminders(db, new Date(noon))).toMatchObject({ sent: 1, skipped: 1 });
    await book(noon + 1.5 * 3600_000, { createdMs: noon - 60_000 });
    expect((await runReminders(db, new Date(noon))).sent).toBe(0);
  });

  it("un «sí» sin recordatorio de por medio no confirma nada", async () => {
    const calls = stubNetwork();
    await touchInbound(db, ref(), "Ana");
    await book(Date.now() + 86_400_000);
    await agent()("sí");
    expect(openai(calls)).toHaveLength(1);
  });

  it("WhatsApp fuera de las 24 h usa la plantilla aprobada, o lo reporta si no hay", async () => {
    const calls = stubNetwork();
    await db.prepare("UPDATE channel_bindings SET channel = 'whatsapp', external_id = ? WHERE tenant_id = ?").bind(`111|tok-${tenant}|222`, tenant).run();
    await touchInbound(db, ref("5215511112222", "whatsapp"), "Ana");
    await db.prepare("UPDATE contacts SET last_inbound_at = datetime('now', '-3 days') WHERE tenant_id = ?").bind(tenant).run();
    await enable([24]);
    await book(noon + 20 * 3600_000, { channel: "whatsapp", chatId: "5215511112222" });
    expect((await runReminders(db, new Date(noon))).errors[0].error).toContain("no hay plantilla");
    await saveCrmSettings(db, tenant, { ...(await getCrmSettings(db, tenant)), reminderTemplate: { name: "recordatorio", language: "es_MX", params: ["{{nombre}}", "{{fecha}}"] } });
    await book(noon + 21 * 3600_000, { channel: "whatsapp", chatId: "5215511112222" });
    expect((await runReminders(db, new Date(noon))).sent).toBe(1);
    expect(calls.at(-1)!.body).toMatchObject({ type: "template", template: { name: "recordatorio" } });
  });

  it("el seguimiento de no-shows también respeta la ventana de WhatsApp", async () => {
    const calls = stubNetwork();
    await db.prepare("UPDATE channel_bindings SET channel = 'whatsapp', external_id = ? WHERE tenant_id = ?").bind(`111|tok-${tenant}|222`, tenant).run();
    await touchInbound(db, ref("5215511112222", "whatsapp"), "Ana");
    await db.prepare("UPDATE contacts SET last_inbound_at = datetime('now', '-3 days') WHERE tenant_id = ?").bind(tenant).run();
    await book(Date.now() - 3 * 3600_000, { channel: "whatsapp", chatId: "5215511112222" });
    const res = await runNoShowSweep(db);
    expect(res.sent).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe("difusiones", () => {
  const now = () => sqlTime(new Date(Date.now() - 1000));
  const base = { name: "Promo", message: "Hola {{nombre}}", photoUrl: null, segment: {}, whatsappTemplate: null };

  it("respeta bajas y segmento, no duplica y mide respuestas", async () => {
    const calls = stubNetwork();
    const { contact: ana } = await touchInbound(db, ref("1"), "Ana");
    const { contact: beto } = await touchInbound(db, ref("2"), "Beto");
    await touchInbound(db, ref("3"), "Carla");
    await addTag(db, tenant, ana.id, "vip");
    await addTag(db, tenant, beto.id, "vip");
    await agent()("BAJA", { chatId: "2" });
    calls.length = 0;

    const segment = { tags: ["vip"] };
    expect(await previewAudience(db, tenant, segment)).toMatchObject({ total: 2, reachable: 1, optedOut: 1 });
    await createBroadcast(db, tenant, { ...base, segment, scheduledAt: now() });
    expect(await runBroadcasts(db)).toEqual({ sent: 1, skipped: 1, failed: 0 });
    await runBroadcasts(db);
    expect(telegram(calls).map((c) => [String(c.body.chat_id), c.body.text])).toEqual([["1", "Hola Ana"]]);

    await db.prepare("INSERT INTO messages (tenant_id, channel, chat_id, role, content, created_at) VALUES (?, 'telegram', '1', 'user', 'me interesa', datetime('now', '+1 minute'))").bind(tenant).run();
    const [b] = await listBroadcasts(db, tenant);
    expect(b).toMatchObject({ status: "enviada", stats: { sent: 1, skipped: 1, replied: 1 } });
  });

  it("ALTA revierte la baja", async () => {
    stubNetwork();
    const say = agent();
    await say("baja");
    expect((await getContactByRef(db, ref()))!.optedOutAt).toBeTruthy();
    await say("ALTA");
    expect((await getContactByRef(db, ref()))!.optedOutAt).toBeNull();
  });

  it("programada no sale antes de tiempo y se puede cancelar", async () => {
    const calls = stubNetwork();
    await touchInbound(db, ref("1"), "Ana");
    const id = await createBroadcast(db, tenant, { ...base, scheduledAt: sqlTime(new Date(Date.now() + 3600_000)) });
    await runBroadcasts(db);
    expect(calls).toHaveLength(0);
    expect(await cancelBroadcast(db, tenant, id)).toBe(true);
    expect(await cancelBroadcast(db, tenant, id)).toBe(false);
  });

  it("manda de 20 en 20", async () => {
    stubNetwork();
    for (let i = 0; i < 25; i += 1) await touchInbound(db, ref(`m${i}`), `P${i}`);
    await createBroadcast(db, tenant, { ...base, scheduledAt: now() });
    expect((await runBroadcasts(db)).sent).toBe(20);
    expect((await runBroadcasts(db)).sent).toBe(5);
  });
});

describe("API /api/client/crm", () => {
  const call = async (method: string, path: string, body?: unknown, as = tenant) => {
    const token = await createSessionToken(SECRET, as, 1);
    const res = await clientApp.request(`/crm${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }, { DB: db, CLIENT_SESSION_SECRET: SECRET } as never);
    return { status: res.status, json: (await res.json()) as any };
  };

  it("exige sesión", async () => {
    expect((await clientApp.request("/crm/overview", {}, { DB: db, CLIENT_SESSION_SECRET: SECRET } as never)).status).toBe(401);
  });

  it("un negocio no puede leer, editar ni borrar nada de otro", async () => {
    stubNetwork();
    const other = `${tenant}-b`;
    await seedTenant(db, other, "clinica", "Otra");
    const { contact } = await touchInbound(db, ref(), "Ana");
    const flowId = await createFlow(db, tenant, flow({ nodes: [{ id: "a", type: "message", text: "x" }] }));
    const appt = await book(Date.now() + 1000);
    const bc = await createBroadcast(db, tenant, { name: "x", message: "x", photoUrl: null, segment: {}, whatsappTemplate: null, scheduledAt: "2999-01-01 00:00:00" });
    const attempts: [string, string, unknown?][] = [
      ["GET", `/contacts/${contact.id}`],
      ["PUT", `/contacts/${contact.id}`, { name: "Hack" }],
      ["DELETE", `/contacts/${contact.id}`],
      ["POST", `/contacts/${contact.id}/notes`, { body: "x" }],
      ["POST", `/contacts/${contact.id}/run-flow`, { flowId }],
      ["PUT", `/flows/${flowId}`, { name: "Hack", nodes: [] }],
      ["PUT", `/appointments/${appt}`, { attended: true }],
    ];
    for (const [m, p, b] of attempts) expect([p, (await call(m, p, b, other)).status]).toEqual([p, 404]);
    expect((await call("POST", `/broadcasts/${bc}/cancel`, {}, other)).status).toBe(409);
    await call("DELETE", `/flows/${flowId}`, undefined, other);
    expect(await getFlow(db, tenant, flowId)).not.toBeNull();
    expect((await call("POST", "/contacts/search", {}, other)).json.total).toBe(0);
  });

  it("edita la ficha con validación, y un dato malo no guarda nada", async () => {
    stubNetwork();
    const { contact } = await touchInbound(db, ref(), "Ana");
    expect((await call("PUT", `/contacts/${contact.id}`, { name: "Otra", fields: { proxima_vacuna: "ayer" } })).status).toBe(400);
    expect((await getContactByRef(db, ref()))!.name).toBe("Ana");
    expect((await call("PUT", `/contacts/${contact.id}`, { stage: "cliente", addTags: ["VIP"], fields: { mascota: "Luna" } })).status).toBe(200);
    const { json } = await call("GET", `/contacts/${contact.id}`);
    expect(json.contact).toMatchObject({ stage: "cliente", tags: ["vip"], fields: { mascota: "Luna" } });
    const overview = (await call("GET", "/overview")).json;
    expect(overview.funnel.find((s: any) => s.id === "cliente").count).toBe(1);
  });

  it("protege las etapas del sistema y reacomoda a quien estaba en una eliminada", async () => {
    stubNetwork();
    const { contact } = await touchInbound(db, ref(), "Ana");
    await call("PUT", `/contacts/${contact.id}`, { stage: "interesado" });
    expect((await call("PUT", "/settings", { stages: [{ label: "Única" }] })).status).toBe(400);
    const stages = [{ id: "nuevo", label: "Nuevo" }, { id: "agendado", label: "Con cita" }, { label: "En tratamiento" }, { id: "cliente", label: "Paciente" }];
    expect((await call("PUT", "/settings", { stages })).status).toBe(200);
    expect((await call("GET", "/settings")).json.stages.map((s: any) => s.id)).toEqual(["nuevo", "agendado", "en_tratamiento", "cliente"]);
    expect((await getContactByRef(db, ref()))!.stage).toBe("nuevo");
  });

  it("no deja activar un flujo incompleto ni importar sin consentimiento", async () => {
    expect((await call("POST", "/flows", { name: "x", active: true, triggerType: "keyword", nodes: [] })).status).toBe(400);
    expect((await call("POST", "/flows", { name: "x", active: false, triggerType: "keyword", nodes: [] })).status).toBe(201);
    expect((await call("POST", "/contacts/import", { rows: [{ phone: "5512345678" }] })).status).toBe(400);
    expect((await call("POST", "/contacts/import", { rows: [{ phone: "5512345678" }], consent: true })).json.created).toBe(1);
  });

  it("programa difusiones en la hora local del negocio", async () => {
    await touchInbound(db, ref(), "Ana");
    expect((await call("POST", "/broadcasts", { name: "x", message: "y", scheduledAt: "2020-01-01T10:00" })).status).toBe(400);
    expect((await call("POST", "/broadcasts", { name: "x", message: "y", scheduledAt: "2099-01-01T10:00" })).status).toBe(201);
    const { broadcasts } = (await call("GET", "/broadcasts")).json;
    expect(broadcasts[0].scheduledAt).toBe("2099-01-01 16:00:00");
    expect(broadcasts[0].scheduledAtLocal).toContain("10:00");
  });

  it("borrar un contacto borra también su conversación y sus citas", async () => {
    stubNetwork();
    await agent()("hola");
    await book(Date.now() + 1000);
    const contact = (await getContactByRef(db, ref()))!;
    expect((await call("DELETE", `/contacts/${contact.id}`)).status).toBe(200);
    for (const table of ["contacts", "messages", "appointments"]) {
      expect((await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ?`).bind(tenant).first<{ n: number }>())!.n).toBe(0);
    }
  });
});

it("borrar un cliente en /admin no deja rastro en ninguna tabla con tenant_id", async () => {
  stubNetwork();
  const { contact } = await touchInbound(db, ref(), "Ana");
  await addTag(db, tenant, contact.id, "vip");
  await setField(db, tenant, contact.id, "mascota", "Luna");
  await createFlow(db, tenant, flow({ nodes: [{ id: "a", type: "message", text: "x" }] }));
  await saveCrmSettings(db, tenant, await getCrmSettings(db, tenant));
  await deleteTenant(db, { deleteByIds: vi.fn() } as never, tenant);
  const { results } = await db.prepare("SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c ON c.name = 'tenant_id' WHERE m.type = 'table'").all<{ name: string }>();
  expect(results.length).toBeGreaterThan(20);
  for (const { name } of results) {
    expect([name, (await db.prepare(`SELECT COUNT(*) AS n FROM ${name} WHERE tenant_id = ?`).bind(tenant).first<{ n: number }>())!.n]).toEqual([name, 0]);
  }
});

describe("widget: respuestas de una persona", () => {
  it("solo las ve el sitio autorizado y no repite las ya entregadas", async () => {
    await db.prepare("INSERT INTO channel_bindings (channel, external_id, tenant_id) VALUES ('web', 'https://mivet.mx', ?)").bind(tenant).run();
    const key = { tenantId: tenant, channel: "web", chatId: "v-abc" };
    await appendMessage(db, key, { role: "assistant", content: "Respuesta del asistente" });
    await appendMessage(db, key, { role: "assistant", content: "Soy Laura", sentBy: "human" });
    const get = (after: number, origin: string) =>
      widgetApp.request(`/${tenant}/messages?visitorId=v-abc&after=${after}`, { headers: { Origin: origin } }, { DB: db } as never);

    expect((await get(0, "https://otro.mx")).status).toBe(403);
    const { messages } = (await (await get(0, "https://mivet.mx")).json()) as { messages: { id: number; text: string }[] };
    expect(messages.map((m) => m.text)).toEqual(["Soy Laura"]);
    expect(await (await get(messages[0].id, "https://mivet.mx")).json()).toEqual({ messages: [] });
  });
});

describe("giros del mercado objetivo", () => {
  it("todos existen y pueden agendar", () => {
    const byId = new Map(listVerticalTemplates().map((v) => [v.verticalId, v]));
    for (const id of FOCUS_VERTICALS) expect(byId.get(id)?.toolsEnabled, id).toContain("bookAppointment");
  });
});

describe("state de OAuth", () => {
  it("solo acepta el que firmó el panel, y nunca sirve como sesión", async () => {
    const state = await createOAuthState(SECRET, "vet-ch");
    expect(await verifyOAuthState(SECRET, state)).toBe("vet-ch");
    for (const bad of ["vet-ch", `${state}x`, "a.b", "%%.%%"]) expect(await verifyOAuthState(SECRET, bad)).toBeNull();
    expect(await verifySignedToken(SECRET, state)).toBeNull();
  });
});
