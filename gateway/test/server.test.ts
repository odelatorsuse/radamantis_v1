import { describe, expect, it, vi } from "vitest";
import { RateLimitedError } from "../src/rateLimit.js";
import { buildServer } from "../src/server.js";
import { SessionError } from "../src/sessions.js";

const KEY = "k".repeat(64);

function setup(overrides: Record<string, unknown> = {}) {
  const sessions = {
    create: vi.fn(async () => ({ status: "connecting", qr: null, phoneNumber: null })),
    view: vi.fn(async (id: string) => (id === "vet" ? { status: "qr", qr: "2@abc", phoneNumber: null } : null)),
    remove: vi.fn(async () => true),
    sendText: vi.fn(async () => "MSG1"),
    sendMedia: vi.fn(async () => "MSG2"),
    ...overrides,
  };
  const pool = { query: vi.fn(async () => ({ rows: [] })) };
  return { app: buildServer({ config: { apiKey: KEY }, pool: pool as never, sessions: sessions as never }), sessions, pool };
}

const auth = { authorization: `Bearer ${KEY}` };

describe("API del gateway", () => {
  it("/health no pide llave y revisa la base", async () => {
    const { app, pool } = setup();
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(pool.query).toHaveBeenCalledWith("SELECT 1");
  });

  it("rechaza /sessions sin Bearer antes de leer el cuerpo", async () => {
    const { app, sessions } = setup();
    const res = await app.inject({ method: "POST", url: "/sessions", payload: "{no es json", headers: { "content-type": "application/json" } });
    expect(res.statusCode).toBe(401);
    expect(sessions.create).not.toHaveBeenCalled();
    expect((await app.inject({ method: "GET", url: "/sessions/vet", headers: { authorization: "Bearer otra" } })).statusCode).toBe(401);
  });

  it("crea la sesión con datos válidos y rechaza un secreto corto", async () => {
    const { app, sessions } = setup();
    const ok = await app.inject({ method: "POST", url: "/sessions", headers: auth, payload: { sessionId: "vet-ch", webhookUrl: "https://w.dev/webhook/whatsapp-qr", webhookSecret: "s".repeat(64) } });
    expect(ok.statusCode).toBe(200);
    expect(sessions.create).toHaveBeenCalledWith("vet-ch", "https://w.dev/webhook/whatsapp-qr", "s".repeat(64));
    const bad = await app.inject({ method: "POST", url: "/sessions", headers: auth, payload: { sessionId: "vet-ch", webhookUrl: "https://w.dev", webhookSecret: "corto" } });
    expect(bad.statusCode).toBe(400);
  });

  it("GET devuelve estado y QR; 404 si no existe; 400 con id inválido", async () => {
    const { app } = setup();
    expect((await app.inject({ method: "GET", url: "/sessions/vet", headers: auth })).json()).toEqual({ status: "qr", qr: "2@abc", phoneNumber: null });
    expect((await app.inject({ method: "GET", url: "/sessions/otro", headers: auth })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/sessions/a%20b", headers: auth })).statusCode).toBe(400);
  });

  it("envía texto y traduce los errores de la línea", async () => {
    const { app } = setup();
    const res = await app.inject({ method: "POST", url: "/sessions/vet/messages", headers: auth, payload: { to: "5215512345678", text: "hola" } });
    expect(res.json()).toEqual({ ok: true, providerMessageId: "MSG1" });

    const limited = setup({ sendText: vi.fn(async () => Promise.reject(new RateLimitedError(70_000))) });
    expect((await limited.app.inject({ method: "POST", url: "/sessions/vet/messages", headers: auth, payload: { to: "1", text: "x" } })).statusCode).toBe(429);

    const off = setup({ sendText: vi.fn(async () => Promise.reject(new SessionError("La línea no está conectada", 409))) });
    expect((await off.app.inject({ method: "POST", url: "/sessions/vet/messages", headers: auth, payload: { to: "1", text: "x" } })).statusCode).toBe(409);
  });

  it("envía un archivo en base64", async () => {
    const { app, sessions } = setup();
    const res = await app.inject({
      method: "POST",
      url: "/sessions/vet/media",
      headers: auth,
      payload: { to: "5215512345678", caption: "foto", contentType: "image/jpeg", fileName: "a.jpg", dataBase64: Buffer.from("abc").toString("base64") },
    });
    expect(res.statusCode).toBe(200);
    expect(sessions.sendMedia).toHaveBeenCalledWith("vet", "5215512345678", expect.objectContaining({ contentType: "image/jpeg", data: Buffer.from("abc") }));
  });
});
