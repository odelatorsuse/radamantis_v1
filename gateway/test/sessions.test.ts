import { DisconnectReason } from "baileys";
import type pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DropAlerts } from "../src/alerts.js";
import { SendLimiter } from "../src/rateLimit.js";
import { SessionManager, type LockProvider } from "../src/sessions.js";
import { DATABASE_URL, FakeSocket, freshPool, tick, waitFor } from "./helpers.js";

const closeWith = (statusCode: number) => ({ connection: "close", lastDisconnect: { error: { output: { statusCode } }, date: new Date() } });
const SECRET = "s".repeat(64);

describe.skipIf(!DATABASE_URL)("SessionManager", () => {
  let pool: pg.Pool;
  let sockets: FakeSocket[];
  let sent: { event: string; data: unknown }[];
  let held: Set<string>;
  let alerts: DropAlerts;

  const locks: LockProvider = async (id) => {
    if (held.has(id)) return null;
    held.add(id);
    return { release: async () => void held.delete(id) };
  };

  function manager(qrTimeoutMs = 60_000) {
    const webhooks = { send: vi.fn(async (_id: string, _u: string, _s: string, e: { event: string; data: unknown }) => void sent.push(e)) };
    return new SessionManager({
      pool,
      webhooks: webhooks as never,
      alerts,
      limiter: new SendLimiter(20, 65_000),
      locks,
      qrTimeoutMs,
      socketFactory: ((config: never) => {
        const s = new FakeSocket(config);
        sockets.push(s);
        return s;
      }) as never,
    });
  }

  beforeEach(async () => {
    pool ??= await freshPool();
    await pool.query("TRUNCATE sessions, auth_files, webhook_outbox, settings");
    sockets = [];
    sent = [];
    held = new Set();
    alerts = new DropAlerts(null, null);
    vi.spyOn(alerts, "lineDown");
  });
  afterAll(async () => pool?.end());

  it("empareja: QR, conexión, mensajes reenviados y envío", async () => {
    const m = manager();
    await m.create("vet", "https://w.dev/h", SECRET);
    const s = sockets[0];
    s.emit("connection.update", { qr: "2@qr" });
    expect(await m.view("vet")).toEqual({ status: "qr", qr: "2@qr", phoneNumber: null });

    s.config.auth.creds.me = { id: "5215511112222:3@s.whatsapp.net" };
    s.user = { id: "5215511112222:3@s.whatsapp.net" };
    s.emit("connection.update", { connection: "open" });
    await waitFor(async () => (await m.view("vet"))?.status === "connected");
    expect((await m.view("vet"))?.phoneNumber).toBe("5215511112222");
    await waitFor(() => sent.some((e) => e.event === "connection.status"));
    expect(sent).toContainEqual({ event: "connection.status", sessionId: "vet", data: { status: "connected", phoneNumber: "5215511112222" } });

    s.emit("messages.upsert", {
      type: "notify",
      messages: [
        { key: { id: "A1", remoteJid: "123@lid", remoteJidAlt: "5215599998888@s.whatsapp.net", fromMe: false }, pushName: "Ana", message: { conversation: "hola" }, messageTimestamp: 1 },
        { key: { id: "A2", remoteJid: "999@g.us", fromMe: false }, message: { conversation: "grupo" } },
        { key: { id: "A3", remoteJid: "5215599998888@s.whatsapp.net", fromMe: true }, message: { conversation: "mío" } },
      ],
    });
    await waitFor(() => sent.some((e) => e.event === "message.received"));
    const received = sent.filter((e) => e.event === "message.received");
    expect(received).toHaveLength(1);
    expect(received[0].data).toMatchObject({ messageId: "A1", from: "5215599998888", fromAlt: "123@lid", pushName: "Ana", text: "hola" });

    expect(await m.sendText("vet", "5215599998888", "respuesta")).toBe("MSG1");
    expect(s.sent[0]).toEqual({ jid: "5215599998888@s.whatsapp.net", content: { text: "respuesta" } });
  });

  it("si el QR vence sin escanear queda disconnected y no muestra QR", async () => {
    const m = manager(50);
    await m.create("vet", "https://w.dev/h", SECRET);
    sockets[0].emit("connection.update", { qr: "2@qr" });
    await tick(120);
    expect(await m.view("vet")).toEqual({ status: "disconnected", qr: null, phoneNumber: null });
    expect(sockets[0].ended).toBe(true);
    expect(held.has("vet")).toBe(false);
  });

  it("sin QR (sin red) deja de reintentar al vencer el plazo", async () => {
    const m = manager(80);
    await m.create("vet", "https://w.dev/h", SECRET);
    sockets[0].emit("connection.update", closeWith(DisconnectReason.connectionLost));
    await tick(1_100);
    expect(sockets).toHaveLength(2);
    sockets[1].emit("connection.update", closeWith(DisconnectReason.connectionLost));
    await waitFor(async () => (await m.view("vet"))?.status === "disconnected");
    await tick(1_100);
    expect(sockets).toHaveLength(2);
  });

  it("reinicio requerido tras escanear: reconecta con un socket nuevo", async () => {
    const m = manager();
    await m.create("vet", "https://w.dev/h", SECRET);
    sockets[0].emit("connection.update", { qr: "2@qr" });
    sockets[0].config.auth.creds.me = { id: "1:1@s.whatsapp.net" };
    sockets[0].emit("connection.update", closeWith(DisconnectReason.restartRequired));
    await waitFor(() => sockets.length === 2);
  });

  it("cierre de sesión desde el teléfono: logged_out, sin reconectar, llaves borradas, alerta", async () => {
    const m = manager();
    await m.create("vet", "https://w.dev/h", SECRET);
    const s = sockets[0];
    s.config.auth.creds.me = { id: "1:1@s.whatsapp.net" };
    s.user = { id: "1:1@s.whatsapp.net" };
    s.emit("connection.update", { connection: "open" });
    await waitFor(async () => (await m.view("vet"))?.status === "connected");
    s.emit("creds.update", {});
    await waitFor(async () => (await pool.query("SELECT 1 FROM auth_files WHERE session_id = 'vet'")).rowCount! > 0);
    s.emit("connection.update", closeWith(DisconnectReason.loggedOut));
    await waitFor(async () => (await m.view("vet"))?.status === "logged_out");
    await tick(50);
    expect(sockets).toHaveLength(1);
    expect((await pool.query("SELECT 1 FROM auth_files WHERE session_id = 'vet'")).rowCount).toBe(0);
    expect(alerts.lineDown).toHaveBeenCalled();
    expect(sent.at(-1)).toMatchObject({ event: "connection.status", data: { status: "logged_out" } });
  });

  it("una caída con la línea emparejada avisa una vez y reintenta", async () => {
    const m = manager();
    await m.create("vet", "https://w.dev/h", SECRET);
    const s = sockets[0];
    s.config.auth.creds.me = { id: "1:1@s.whatsapp.net" };
    s.user = { id: "1:1@s.whatsapp.net" };
    s.emit("connection.update", { connection: "open" });
    await waitFor(async () => (await m.view("vet"))?.status === "connected");
    s.emit("connection.update", closeWith(DisconnectReason.connectionLost));
    await waitFor(() => sockets.length === 2, 3_000);
    expect(sent.filter((e) => (e.data as { status?: string }).status === "disconnected")).toHaveLength(1);
    await expect(m.sendText("vet", "5215599998888", "x")).rejects.toThrow("no está conectada");
  });

  it("una sesión borrada o re-emparejada nunca revive", async () => {
    const m = manager();
    await m.create("vet", "https://w.dev/h", SECRET);
    const old = sockets[0];
    await m.create("vet", "https://w.dev/h", SECRET); // re-emparejar
    old.emit("connection.update", { qr: "viejo" });
    old.emit("connection.update", { connection: "open" });
    expect((await m.view("vet"))?.status).toBe("connecting");
    expect(old.ended).toBe(true);

    await m.remove("vet");
    sockets[1].emit("connection.update", closeWith(DisconnectReason.connectionLost));
    await tick(1_200);
    expect(sockets).toHaveLength(2);
    expect(await m.view("vet")).toBeNull();
  });

  it("no abre una línea que otro proceso ya maneja", async () => {
    held.add("vet");
    const m = manager();
    await expect(m.create("vet", "https://w.dev/h", SECRET)).rejects.toThrow("Otro proceso");
  });

  it("al arrancar retoma solo las líneas emparejadas", async () => {
    const first = manager();
    await first.create("vet", "https://w.dev/h", SECRET);
    sockets[0].config.auth.creds.me = { id: "1:1@s.whatsapp.net" };
    sockets[0].user = { id: "1:1@s.whatsapp.net" };
    sockets[0].emit("connection.update", { connection: "open" });
    sockets[0].emit("creds.update", {});
    await first.create("nueva", "https://w.dev/h", SECRET); // nunca escaneada
    await waitFor(async () => (await m2status()) === "connected");
    await first.closeAll();
    sockets = [];
    const second = manager();
    await second.resumeAll();
    expect(sockets).toHaveLength(1);
    expect((await second.view("vet"))?.status).toBe("connected");

    async function m2status() {
      return (await pool.query("SELECT status FROM sessions WHERE id = 'vet'")).rows[0]?.status;
    }
  });
});
