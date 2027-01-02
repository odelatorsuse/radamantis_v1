import { afterEach, describe, expect, it, vi } from "vitest";
import { adminApp } from "../src/admin/routes";
import { verifyOAuthState } from "../src/session";
import { createAdminSessionToken } from "../src/admin/session";
import { readLoginState } from "../src/admin/googleLogin";

vi.mock("../src/rag/embeddings", () => ({
  embedText: vi.fn().mockResolvedValue({ embedding: [0.1, 0.2, 0.3], totalTokens: 5 }),
}));

const SESSION_SECRET = "test-admin-session-secret";

function mockEnv(overrides?: Record<string, unknown>) {
  const first = vi.fn().mockResolvedValue(null);
  const all = vi.fn().mockResolvedValue({ results: [] });
  const run = vi.fn().mockResolvedValue({ success: true });
  const bind = vi.fn().mockReturnValue({ all, first, run });
  const prepare = vi.fn().mockReturnValue({ bind, all });
  const batch = vi.fn().mockResolvedValue([]);
  const db = { prepare, batch } as unknown as D1Database;
  return {
    DB: db,
    ADMIN_API_KEY: "test-admin-key",
    ADMIN_SESSION_SECRET: SESSION_SECRET,
    OPENAI_API_KEY: "fake-openai-key",
    TELEGRAM_WEBHOOK_SECRET: "webhook-secret",
    VECTORIZE: { upsert: vi.fn().mockResolvedValue({}) } as unknown as VectorizeIndex,
    __first: first,
    __run: run,
    __bind: bind,
    ...overrides,
  };
}

describe("adminApp auth", () => {
  it("rechaza sin Authorization header (401)", async () => {
    const res = await adminApp.request("/tenants", {}, mockEnv());
    expect(res.status).toBe(401);
  });

  it("rechaza con una key incorrecta (401)", async () => {
    const res = await adminApp.request("/tenants", { headers: { Authorization: "Bearer key-equivocada" } }, mockEnv());
    expect(res.status).toBe(401);
  });

  it("acepta con la key correcta (200)", async () => {
    const res = await adminApp.request("/tenants", { headers: { Authorization: "Bearer test-admin-key" } }, mockEnv());
    expect(res.status).toBe(200);
  });

  it("nunca acepta Basic Auth como sustituto (D10)", async () => {
    const res = await adminApp.request(
      "/tenants",
      { headers: { Authorization: "Basic dGVzdDp0ZXN0" } },
      mockEnv(),
    );
    expect(res.status).toBe(401);
  });
});

describe("adminApp tenant detail + settings", () => {
  it("GET /tenants/:id devuelve 404 si no existe", async () => {
    const res = await adminApp.request(
      "/tenants/no-existe",
      { headers: { Authorization: "Bearer test-admin-key" } },
      mockEnv(),
    );
    expect(res.status).toBe(404);
  });

  it("GET /tenants/:id/flow devuelve 404 si no existe (Agencia)", async () => {
    const res = await adminApp.request(
      "/tenants/no-existe/flow",
      { headers: { Authorization: "Bearer test-admin-key" } },
      mockEnv(),
    );
    expect(res.status).toBe(404);
  });

  it("PUT /tenants/:id/settings acepta con auth correcta", async () => {
    const res = await adminApp.request(
      "/tenants/vet-ch/settings",
      {
        method: "PUT",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({ tone: "formal", language: "en", currency: "USD" }),
      },
      mockEnv(),
    );
    expect(res.status).toBe(200);
  });

  it("PUT /tenants/:id/settings rechaza sin auth (401)", async () => {
    const res = await adminApp.request(
      "/tenants/vet-ch/settings",
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
      mockEnv(),
    );
    expect(res.status).toBe(401);
  });
});

describe("adminApp GET /tenants/:id/users (Agencia — UI de 'Acceso a consola')", () => {
  it("devuelve la lista de usuarios del tenant", async () => {
    const all = vi.fn().mockResolvedValue({ results: [{ id: 1, email: "a@b.com", created_at: "2026-08-31" }] });
    const env = mockEnv({ DB: { prepare: vi.fn().mockReturnValue({ bind: () => ({ all }) }) } as unknown as D1Database });
    const res = await adminApp.request("/tenants/vet-ch/users", { headers: { Authorization: "Bearer test-admin-key" } }, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ users: [{ id: 1, email: "a@b.com", createdAt: "2026-08-31" }] });
  });
});

describe("adminApp PUT /tenants/:id/staff-members (Agencia — preguntas mínimas de alta)", () => {
  it("guarda el staff vía setStaffMembers, preservando el resto de settings", async () => {
    const run = vi.fn().mockResolvedValue({ success: true });
    const first = vi.fn().mockResolvedValue(null); // getTenantSettings -> defaults (sin fila)
    const bind = vi.fn().mockReturnValue({ first, run });
    const env = mockEnv({ DB: { prepare: vi.fn().mockReturnValue({ bind }) } as unknown as D1Database });

    const res = await adminApp.request(
      "/tenants/vet-ch/staff-members",
      {
        method: "PUT",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({ staffMembers: ["Ana", "Carlos"] }),
      },
      env,
    );
    expect(res.status).toBe(200);
    // 2 escrituras: upsertTenantSettings (staff) + logAdminAction (auditoría).
    expect(run).toHaveBeenCalledTimes(2);
    const staffCall = bind.mock.calls.find((call) => call.includes(JSON.stringify(["Ana", "Carlos"])));
    expect(staffCall).toBeDefined();
  });

  it("rechaza sin auth (401)", async () => {
    const res = await adminApp.request(
      "/tenants/vet-ch/staff-members",
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ staffMembers: [] }) },
      mockEnv(),
    );
    expect(res.status).toBe(401);
  });
});

// Backlog de Agencia (ronda de canchas + parejas): mismo criterio que
// staff-members arriba — el onboarding de /admin escribe la modalidad por
// defecto (reta/pareja) durante el alta de un cliente tipo padel.
describe("adminApp PUT /tenants/:id/padel-settings (Agencia — onboarding de padel)", () => {
  it("guarda la modalidad por defecto vía upsertPadelSettings", async () => {
    const run = vi.fn().mockResolvedValue({ success: true });
    const bind = vi.fn().mockReturnValue({ run });
    const env = mockEnv({ DB: { prepare: vi.fn().mockReturnValue({ bind }) } as unknown as D1Database });

    const res = await adminApp.request(
      "/tenants/qa-padel/padel-settings",
      {
        method: "PUT",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({ defaultRegistrationMode: "pareja" }),
      },
      env,
    );
    expect(res.status).toBe(200);
    // 2 escrituras: upsertPadelSettings + logAdminAction (auditoría).
    expect(run).toHaveBeenCalledTimes(2);
    const settingsCall = bind.mock.calls.find((call) => call.includes("pareja"));
    expect(settingsCall).toBeDefined();
  });

  it("rechaza sin auth (401)", async () => {
    const res = await adminApp.request(
      "/tenants/qa-padel/padel-settings",
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ defaultRegistrationMode: "individual" }) },
      mockEnv(),
    );
    expect(res.status).toBe(401);
  });
});

// Backlog de Agencia: tablero Kanban de modificaciones pendientes a
// Radamantis mismo (no de un tenant) — Oscar pidió poder anotar tareas
// aquí para que una sesión autónoma las recoja después.
describe("adminApp /backlog (tablero Kanban)", () => {
  it("GET devuelve la lista de tareas", async () => {
    const all = vi.fn().mockResolvedValue({ results: [{ id: 1, title: "T", description: null, status: "pendiente", created_by: null, result_notes: null, created_at: "t1", updated_at: "t1" }] });
    const env = mockEnv({ DB: { prepare: vi.fn().mockReturnValue({ all }) } as unknown as D1Database });
    const res = await adminApp.request("/backlog", { headers: { Authorization: "Bearer test-admin-key" } }, env);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toEqual([{ id: 1, title: "T", description: null, status: "pendiente", createdBy: null, resultNotes: null, createdAt: "t1", updatedAt: "t1" }]);
  });

  it("POST crea una tarea nueva con el actor real", async () => {
    const run = vi.fn().mockResolvedValue({ success: true, meta: { last_row_id: 5 } });
    const bind = vi.fn().mockReturnValue({ run });
    const env = mockEnv({ DB: { prepare: vi.fn().mockReturnValue({ bind }) } as unknown as D1Database });
    const res = await adminApp.request(
      "/backlog",
      { method: "POST", headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" }, body: JSON.stringify({ title: "Agregar SMS", description: "recordatorios" }) },
      env,
    );
    expect(res.status).toBe(201);
    expect(bind).toHaveBeenCalledWith("Agregar SMS", "recordatorios", "api-key");
  });

  it("POST rechaza sin title", async () => {
    const res = await adminApp.request(
      "/backlog",
      { method: "POST", headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" }, body: JSON.stringify({}) },
      mockEnv(),
    );
    expect(res.status).toBe(400);
  });

  it("PUT rechaza un status inválido", async () => {
    const res = await adminApp.request(
      "/backlog/1",
      { method: "PUT", headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" }, body: JSON.stringify({ status: "en-la-luna" }) },
      mockEnv(),
    );
    expect(res.status).toBe(400);
  });

  it("PUT cambia el status vía drag-and-drop", async () => {
    const run = vi.fn().mockResolvedValue({ success: true });
    const bind = vi.fn().mockReturnValue({ run });
    const env = mockEnv({ DB: { prepare: vi.fn().mockReturnValue({ bind }) } as unknown as D1Database });
    const res = await adminApp.request(
      "/backlog/1",
      { method: "PUT", headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" }, body: JSON.stringify({ status: "en_progreso" }) },
      env,
    );
    expect(res.status).toBe(200);
    expect(run).toHaveBeenCalledTimes(2); // updateBacklogItem + logAdminAction
  });

  // Backlog de Agencia: Oscar confirmó explícitamente que mover una
  // tarjeta a 'aprobado' es la señal real de "empieza a trabajar en
  // esto" — no basta con crearla en 'pendiente'.
  it("PUT acepta 'aprobado' (dispara que se empiece a trabajar en la tarea)", async () => {
    const run = vi.fn().mockResolvedValue({ success: true });
    const bind = vi.fn().mockReturnValue({ run });
    const env = mockEnv({ DB: { prepare: vi.fn().mockReturnValue({ bind }) } as unknown as D1Database });
    const res = await adminApp.request(
      "/backlog/1",
      { method: "PUT", headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" }, body: JSON.stringify({ status: "aprobado" }) },
      env,
    );
    expect(res.status).toBe(200);
  });

  it("PUT acepta 'test' (código listo, esperando aprobación de deploy)", async () => {
    const run = vi.fn().mockResolvedValue({ success: true });
    const bind = vi.fn().mockReturnValue({ run });
    const env = mockEnv({ DB: { prepare: vi.fn().mockReturnValue({ bind }) } as unknown as D1Database });
    const res = await adminApp.request(
      "/backlog/1",
      { method: "PUT", headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" }, body: JSON.stringify({ status: "test", resultNotes: "Implementado y probado, listo para revisar." }) },
      env,
    );
    expect(res.status).toBe(200);
  });

  it("PUT acepta 'en_espera' (pausada a propósito, no cancelada)", async () => {
    const run = vi.fn().mockResolvedValue({ success: true });
    const bind = vi.fn().mockReturnValue({ run });
    const env = mockEnv({ DB: { prepare: vi.fn().mockReturnValue({ bind }) } as unknown as D1Database });
    const res = await adminApp.request(
      "/backlog/1",
      { method: "PUT", headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" }, body: JSON.stringify({ status: "en_espera" }) },
      env,
    );
    expect(res.status).toBe(200);
  });

  it("DELETE borra la tarea", async () => {
    const run = vi.fn().mockResolvedValue({ success: true });
    const bind = vi.fn().mockReturnValue({ run });
    const env = mockEnv({ DB: { prepare: vi.fn().mockReturnValue({ bind }) } as unknown as D1Database });
    const res = await adminApp.request("/backlog/1", { method: "DELETE", headers: { Authorization: "Bearer test-admin-key" } }, env);
    expect(res.status).toBe(200);
    expect(bind).toHaveBeenCalledWith(1);
  });

  it("rechaza sin auth (401) en todas las rutas", async () => {
    const getRes = await adminApp.request("/backlog", {}, mockEnv());
    expect(getRes.status).toBe(401);
    const postRes = await adminApp.request("/backlog", { method: "POST", body: JSON.stringify({ title: "x" }) }, mockEnv());
    expect(postRes.status).toBe(401);
  });
});

// Compartido por "Borrar cliente" y "Ver consola" — ambos dependen de
// getTenantDetail, que hace varias consultas encadenadas (tenant, settings,
// canales, contadores).
function mockDeletableTenantEnv() {
  const batch = vi.fn().mockResolvedValue([]);
  const db = {
    prepare: vi.fn((sql: string) => {
      if (sql.includes("FROM tenants")) {
        return { bind: () => ({ first: async () => ({ id: "vet-ch", name: "Dr. Vet CH", vertical_id: "veterinaria", created_at: "2026-01-01" }) }) };
      }
      if (sql.includes("FROM kb_documents")) {
        return { bind: () => ({ all: async () => ({ results: [] }) }) };
      }
      if (sql.includes("FROM tenant_settings")) {
        return { bind: () => ({ first: async () => null }) };
      }
      if (sql.includes("FROM channel_bindings")) {
        return { bind: () => ({ all: async () => ({ results: [] }) }) };
      }
      if (sql.includes("INSERT INTO admin_actions")) {
        return { bind: () => ({ run: async () => ({ success: true }) }) };
      }
      return { bind: () => ({ first: async () => ({ messages_in: 0, messages_out: 0, conversations: 0, open_handoffs: 0 }) }) };
    }),
    batch,
  } as unknown as D1Database;
  return {
    DB: db,
    ADMIN_API_KEY: "test-admin-key",
    ADMIN_SESSION_SECRET: SESSION_SECRET,
    CLIENT_SESSION_SECRET: "test-client-session-secret",
    OPENAI_API_KEY: "fake-openai-key",
    TELEGRAM_WEBHOOK_SECRET: "webhook-secret",
    VECTORIZE: { deleteByIds: vi.fn().mockResolvedValue({}) } as unknown as VectorizeIndex,
    __batch: batch,
  };
}

describe("adminApp POST /tenants/:id/console-preview-token (Agencia — ver consola sin cambiar de ventana)", () => {
  it("devuelve 404 si el tenant no existe", async () => {
    const res = await adminApp.request(
      "/tenants/no-existe/console-preview-token",
      { method: "POST", headers: { Authorization: "Bearer test-admin-key" } },
      mockEnv(),
    );
    expect(res.status).toBe(404);
  });

  it("rechaza sin auth (401)", async () => {
    const res = await adminApp.request(
      "/tenants/vet-ch/console-preview-token",
      { method: "POST" },
      mockDeletableTenantEnv(),
    );
    expect(res.status).toBe(401);
  });

  it("devuelve un token de impersonación y el tenantId (200, solo rol admin)", async () => {
    const res = await adminApp.request(
      "/tenants/vet-ch/console-preview-token",
      { method: "POST", headers: { Authorization: "Bearer test-admin-key" } },
      mockDeletableTenantEnv(),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.tenantId).toBe("vet-ch");
    expect(typeof body.token).toBe("string");
    expect(body.token.split(".")).toHaveLength(2); // formato de session.ts: body.firma
  });
});

describe("adminApp DELETE /tenants/:id ('Borrar cliente')", () => {
  it("rechaza si confirmId no coincide exactamente con el id del tenant (400)", async () => {
    const res = await adminApp.request(
      "/tenants/vet-ch",
      { method: "DELETE", headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" }, body: JSON.stringify({ confirmId: "otro-id" }) },
      mockDeletableTenantEnv(),
    );
    expect(res.status).toBe(400);
  });

  it("devuelve 404 si el tenant no existe", async () => {
    const res = await adminApp.request(
      "/tenants/no-existe",
      { method: "DELETE", headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" }, body: JSON.stringify({ confirmId: "no-existe" }) },
      mockEnv(),
    );
    expect(res.status).toBe(404);
  });

  it("borra el tenant cuando confirmId coincide, y registra la auditoría con tenantId null", async () => {
    const env = mockDeletableTenantEnv();
    const res = await adminApp.request(
      "/tenants/vet-ch",
      { method: "DELETE", headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" }, body: JSON.stringify({ confirmId: "vet-ch" }) },
      env,
    );
    expect(res.status).toBe(200);
    expect(env.__batch).toHaveBeenCalled();
  });
});

describe("adminApp channels (Etapa 9 — auto-registro de webhook)", () => {
  // vi.restoreAllMocks() también limpiaba el mock de embedText definido a
  // nivel de módulo (vi.mock arriba), rompiendo tests de OTROS describe
  // blocks más adelante en este archivo — solo hace falta deshacer los
  // vi.stubGlobal("fetch", ...) de este bloque, no todos los mocks.
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POST /tenants/:id/channels registra el webhook automáticamente para telegram", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);

    const res = await adminApp.request(
      "/tenants/vet-norte/channels",
      {
        method: "POST",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "telegram", externalId: "bot-token-vet-norte" }),
      },
      mockEnv(),
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toEqual({ ok: true, webhookRegistered: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.telegram.org/botbot-token-vet-norte/setWebhook",
      expect.anything(),
    );
  });

  it("POST /tenants/:id/channels reporta el error si Telegram rechaza el webhook, sin fallar la alta", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: false, description: "token inválido" }) }),
    );

    const res = await adminApp.request(
      "/tenants/vet-norte/channels",
      {
        method: "POST",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "telegram", externalId: "bot-malo" }),
      },
      mockEnv(),
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toEqual({ ok: true, webhookRegistered: false, webhookError: "token inválido" });
  });

  it("PUT /tenants/:id/channels/:channel rota el token y re-registra el webhook", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);

    const res = await adminApp.request(
      "/tenants/vet-ch/channels/telegram",
      {
        method: "PUT",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({ externalId: "token-nuevo" }),
      },
      mockEnv(),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, webhookRegistered: true });
    expect(fetchMock).toHaveBeenCalledWith("https://api.telegram.org/bottoken-nuevo/setWebhook", expect.anything());
  });

  it("PUT /tenants/:id/channels/:channel rechaza sin externalId (400)", async () => {
    const res = await adminApp.request(
      "/tenants/vet-ch/channels/telegram",
      {
        method: "PUT",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
      mockEnv(),
    );
    expect(res.status).toBe(400);
  });

  // Backlog de Agencia (WhatsApp, "tan fácil como Telegram"): a diferencia
  // de los demás canales, el dashboard manda 3 campos separados
  // (phoneNumberId/accessToken/wabaId) que esta ruta combina en el
  // externalId compuesto que espera whatsappChannelProvider.
  it("POST /tenants/:id/channels combina phoneNumberId/accessToken/wabaId en el externalId compuesto para whatsapp", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    vi.stubGlobal("fetch", fetchMock);
    const env = mockEnv();

    const res = await adminApp.request(
      "/tenants/vet-ch/channels",
      {
        method: "POST",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "whatsapp", phoneNumberId: "pnid-1", accessToken: "token-1", wabaId: "waba-1" }),
      },
      env,
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toEqual({ ok: true, webhookRegistered: true });
    // La suscripción real fue al WABA, con el token — confirma que se
    // combinaron los 3 campos correctamente antes de llegar al provider.
    expect(fetchMock).toHaveBeenCalledWith("https://graph.facebook.com/v25.0/waba-1/subscribed_apps", expect.objectContaining({ method: "POST" }));
    const calls = (env.__bind as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls.some((args) => args.includes("pnid-1|token-1|waba-1"))).toBe(true);
  });

  it("POST /tenants/:id/channels rechaza whatsapp sin los 3 campos (400)", async () => {
    const res = await adminApp.request(
      "/tenants/vet-ch/channels",
      {
        method: "POST",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "whatsapp", phoneNumberId: "pnid-1" }),
      },
      mockEnv(),
    );
    expect(res.status).toBe(400);
  });

  it("PUT /tenants/:id/channels/whatsapp también combina los 3 campos al rotar", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) }));
    const env = mockEnv();

    const res = await adminApp.request(
      "/tenants/vet-ch/channels/whatsapp",
      {
        method: "PUT",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({ phoneNumberId: "pnid-2", accessToken: "token-2", wabaId: "waba-2" }),
      },
      env,
    );

    expect(res.status).toBe(200);
    const calls = (env.__bind as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls.some((args) => args.includes("pnid-2|token-2|waba-2"))).toBe(true);
  });
});

describe("adminApp channels/supported (Etapa 10 — multi-canal)", () => {
  it("GET /channels/supported devuelve el catálogo de canales con adaptador real", async () => {
    const res = await adminApp.request("/channels/supported", { headers: { Authorization: "Bearer test-admin-key" } }, mockEnv());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      channels: [
        { channel: "telegram", displayName: "Telegram" },
        { channel: "web", displayName: "Sitio web" },
        { channel: "facebook", displayName: "Facebook Messenger" },
        { channel: "instagram", displayName: "Instagram" },
        { channel: "whatsapp", displayName: "WhatsApp" },
        { channel: "whatsapp_qr", displayName: "WhatsApp por QR (prueba)" },
      ],
    });
  });
});

function mockPlatformSettingsDb(row: { meta_app_id: string | null; meta_app_secret: string | null; meta_verify_token: string | null } | null) {
  const first = vi.fn().mockResolvedValue(row);
  const run = vi.fn().mockResolvedValue({ success: true });
  const bind = vi.fn().mockReturnValue({ first, run });
  const prepare = vi.fn().mockReturnValue({ bind, first, run });
  return { prepare, batch: vi.fn() } as unknown as D1Database;
}

describe("adminApp platform-settings (Agencia — conectores Meta, autoservicio)", () => {
  it("GET /platform-settings devuelve null en todo si no se ha configurado nada", async () => {
    const res = await adminApp.request(
      "/platform-settings",
      { headers: { Authorization: "Bearer test-admin-key" } },
      mockEnv({ DB: mockPlatformSettingsDb(null) }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ metaAppId: null, metaAppSecret: null, metaVerifyToken: null, metaWhatsappConfigId: null, metaPagesConfigId: null, kapsoReady: false });
  });

  it("PUT /platform-settings guarda App ID/Secret/Verify Token", async () => {
    const res = await adminApp.request(
      "/platform-settings",
      { method: "PUT", headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" }, body: JSON.stringify({ metaAppId: "app-1", metaAppSecret: "secret-1" }) },
      mockEnv({ DB: mockPlatformSettingsDb(null) }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("GET /tenants/:id/channels/meta/connect-url devuelve 400 si falta el App ID", async () => {
    const res = await adminApp.request(
      "/tenants/vet-ch/channels/meta/connect-url",
      { headers: { Authorization: "Bearer test-admin-key" } },
      mockEnv({ DB: mockPlatformSettingsDb(null) }),
    );
    expect(res.status).toBe(400);
  });

  it("GET /tenants/:id/channels/meta/connect-url arma la URL cuando el App ID ya está guardado", async () => {
    const res = await adminApp.request(
      "/tenants/vet-ch/channels/meta/connect-url",
      { headers: { Authorization: "Bearer test-admin-key" } },
      mockEnv({ DB: mockPlatformSettingsDb({ meta_app_id: "app-123", meta_app_secret: "s", meta_verify_token: "v" }) }),
    );
    expect(res.status).toBe(200);
    const body = await res.json<{ url: string }>();
    expect(body.url).toContain("client_id=app-123");
    const state = new URL(body.url).searchParams.get("state")!;
    expect(await verifyOAuthState("test-admin-session-secret", state)).toBe("vet-ch");
  });
});

describe("adminApp KB ingestion (Etapa 9)", () => {
  it("POST /tenants/:id/kb hace upsert de los docs recibidos", async () => {
    const upsert = vi.fn().mockResolvedValue({});
    const res = await adminApp.request(
      "/tenants/vet-norte/kb",
      {
        method: "POST",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({ docs: [{ id: "horario", content: "9 a 18" }] }),
      },
      mockEnv({ VECTORIZE: { upsert } as unknown as VectorizeIndex }),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, count: 1 });
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("POST /tenants/:id/kb rechaza sin docs (400)", async () => {
    const res = await adminApp.request(
      "/tenants/vet-norte/kb",
      {
        method: "POST",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
      mockEnv(),
    );
    expect(res.status).toBe(400);
  });
});

describe("GET /google/start (entrar con Google)", () => {
  it("es público y redirige a Google con openid email y un state firmado", async () => {
    const res = await adminApp.request("https://panel.test/google/start", {}, mockEnv({ GOOGLE_OAUTH_CLIENT_ID: "cid" }));
    expect(res.status).toBe(302);
    const url = new URL(res.headers.get("Location")!);
    expect(url.host).toBe("accounts.google.com");
    expect(url.searchParams.get("scope")).toBe("openid email");
    expect(url.searchParams.get("redirect_uri")).toBe("https://panel.test/oauth/google/callback");
    expect(await readLoginState(SESSION_SECRET, url.searchParams.get("state")!)).toBe("admin");
  });
});

describe("auth por sesión de equipo + gating por rol (Etapa Agencia)", () => {
  async function loginAs(_env: ReturnType<typeof mockEnv>, role: "admin" | "operador") {
    return createAdminSessionToken(SESSION_SECRET, 1, "persona@x.com", role);
  }

  it("un token de sesión válido da acceso a rutas normales (GET /tenants)", async () => {
    const env = mockEnv();
    const token = await loginAs(env, "operador");
    const res = await adminApp.request("/tenants", { headers: { Authorization: `Bearer ${token}` } }, env);
    expect(res.status).toBe(200);
  });

  it("un token con secreto distinto (otra sesión) es rechazado", async () => {
    const env = mockEnv();
    const res = await adminApp.request(
      "/tenants",
      { headers: { Authorization: "Bearer no-es-un-token-valido" } },
      env,
    );
    expect(res.status).toBe(401);
  });

  it("rol operador recibe 403 en POST /tenants (crear tenant es solo admin)", async () => {
    const env = mockEnv();
    const token = await loginAs(env, "operador");
    const res = await adminApp.request(
      "/tenants",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ id: "x", name: "X", verticalId: "veterinaria" }),
      },
      env,
    );
    expect(res.status).toBe(403);
  });

  it("rol operador recibe 403 en PUT /tenants/:id/channels/:channel (rotar token es solo admin)", async () => {
    const env = mockEnv();
    const token = await loginAs(env, "operador");
    const res = await adminApp.request(
      "/tenants/vet-ch/channels/telegram",
      {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ externalId: "nuevo-token" }),
      },
      env,
    );
    expect(res.status).toBe(403);
  });

  it("rol operador recibe 403 en GET /usage (ver costos es solo admin)", async () => {
    const env = mockEnv();
    const token = await loginAs(env, "operador");
    const res = await adminApp.request("/usage", { headers: { Authorization: `Bearer ${token}` } }, env);
    expect(res.status).toBe(403);
  });

  it("rol admin (vía sesión, no API key) sí puede crear tenants", async () => {
    const env = mockEnv();
    const token = await loginAs(env, "admin");
    const res = await adminApp.request(
      "/tenants",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ id: "x", name: "X", verticalId: "veterinaria" }),
      },
      env,
    );
    expect(res.status).toBe(201);
  });

  it("la llave maestra ADMIN_API_KEY sigue teniendo acceso total (rol admin implícito)", async () => {
    const env = mockEnv();
    const res = await adminApp.request("/usage", { headers: { Authorization: "Bearer test-admin-key" } }, env);
    expect(res.status).toBe(200);
  });
});

describe("acceso a /console por correo", () => {
  const auth = { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" };

  it("POST /tenants/:id/users solo pide el correo y lo guarda en minúsculas sin contraseña", async () => {
    const env = mockEnv();
    (env.__first as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ id: "vet-ch", name: "Vet", vertical_id: "veterinaria", created_at: "x" }).mockResolvedValueOnce(null);
    const res = await adminApp.request("/tenants/vet-ch/users", { method: "POST", headers: auth, body: JSON.stringify({ email: " Duena@Negocio.com " }) }, env);
    expect(res.status).toBe(201);
    expect(env.__bind).toHaveBeenCalledWith("vet-ch", "duena@negocio.com", "");
  });

  it("rechaza un correo inválido", async () => {
    const res = await adminApp.request("/tenants/vet-ch/users", { method: "POST", headers: auth, body: JSON.stringify({ email: "no-es-correo" }) }, mockEnv());
    expect(res.status).toBe(400);
  });

  it("ya no existe restablecer contraseña", async () => {
    const res = await adminApp.request("/tenants/vet-ch/users/password", { method: "PUT", headers: auth, body: JSON.stringify({ email: "a@b.com", newPassword: "x" }) }, mockEnv());
    expect(res.status).toBe(404);
  });
});

describe("gestión de equipo /admin-users (Etapa Agencia)", () => {
  it("rechaza sin auth (401)", async () => {
    const res = await adminApp.request("/admin-users", {}, mockEnv());
    expect(res.status).toBe(401);
  });

  it("POST /admin-users crea un usuario nuevo con la llave maestra", async () => {
    const res = await adminApp.request(
      "/admin-users",
      {
        method: "POST",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({ email: "socio@radamantis.dev", role: "admin" }),
      },
      mockEnv(),
    );
    expect(res.status).toBe(201);
  });

  it("POST /admin-users rechaza un role inválido (400)", async () => {
    const res = await adminApp.request(
      "/admin-users",
      {
        method: "POST",
        headers: { Authorization: "Bearer test-admin-key", "Content-Type": "application/json" },
        body: JSON.stringify({ email: "x@x.com", password: "clave-de-8-o-mas", role: "superusuario" }),
      },
      mockEnv(),
    );
    expect(res.status).toBe(400);
  });

  it("GET /admin-users lista el equipo", async () => {
    const env = mockEnv();
    (env.DB.prepare("").bind().all as ReturnType<typeof vi.fn>).mockResolvedValue({
      results: [{ id: 1, email: "a@b.com", role: "admin", created_at: "2026-01-01" }],
    });
    const res = await adminApp.request("/admin-users", { headers: { Authorization: "Bearer test-admin-key" } }, env);
    expect(res.status).toBe(200);
    const body = await res.json<{ users: unknown[] }>();
    expect(body.users).toHaveLength(1);
  });

  it("DELETE /admin-users/:id revoca el acceso", async () => {
    const res = await adminApp.request(
      "/admin-users/1",
      { method: "DELETE", headers: { Authorization: "Bearer test-admin-key" } },
      mockEnv(),
    );
    expect(res.status).toBe(200);
  });
});
