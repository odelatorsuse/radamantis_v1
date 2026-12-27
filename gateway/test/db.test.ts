import { BufferJSON, initAuthCreds } from "baileys";
import type pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { usePostgresAuthState } from "../src/authState.js";
import { WebhookSender } from "../src/webhooks.js";
import { DATABASE_URL, freshPool } from "./helpers.js";

describe.skipIf(!DATABASE_URL)("con Postgres", () => {
  let pool: pg.Pool;
  beforeEach(async () => {
    pool ??= await freshPool();
    await pool.query("TRUNCATE sessions, auth_files, webhook_outbox, settings");
  });
  afterAll(async () => pool?.end());

  describe("estado de Baileys", () => {
    it("guarda llaves con Buffers y las credenciales en la misma transacción", async () => {
      const a = await usePostgresAuthState(pool, "vet");
      a.state.creds.nextPreKeyId = 42;
      await a.state.keys.set({ "pre-key": { "1": { public: Buffer.from([1, 2]), private: Buffer.from([3, 4]) } }, session: { "x.0": Buffer.from("abc") } });
      const b = await usePostgresAuthState(pool, "vet");
      expect(b.state.creds.nextPreKeyId).toBe(42);
      const keys = await b.state.keys.get("pre-key", ["1", "2"]);
      expect(Buffer.from(keys["1"].public)).toEqual(Buffer.from([1, 2]));
      expect(keys["2"]).toBeUndefined();
      await b.state.keys.set({ "pre-key": { "1": null } });
      expect(await b.state.keys.get("pre-key", ["1"])).toEqual({});
    });

    it("si falla una escritura no queda nada a medias", async () => {
      const a = await usePostgresAuthState(pool, "vet");
      const bad = { toJSON: () => { throw new Error("falla"); } };
      await expect(a.state.keys.set({ session: { ok: Buffer.from("1"), mal: bad as never } })).rejects.toThrow();
      expect(await a.state.keys.get("session", ["ok"])).toEqual({});
    });

    it("las sesiones no se mezclan", async () => {
      const a = await usePostgresAuthState(pool, "uno");
      await a.state.keys.set({ session: { s: Buffer.from("1") } });
      const b = await usePostgresAuthState(pool, "dos");
      expect(await b.state.keys.get("session", ["s"])).toEqual({});
      expect(JSON.parse(JSON.stringify(initAuthCreds(), BufferJSON.replacer))).toHaveProperty("noiseKey");
    });
  });

  describe("avisos al Worker", () => {
    it("si el Worker falla, guarda el aviso y lo reintenta en orden", async () => {
      let now = 1_000_000_000_000;
      const responses = [503, 200, 200];
      const fetchImpl = vi.fn(async () => new Response("", { status: responses.shift() ?? 200 }));
      const sender = new WebhookSender(pool, fetchImpl as never, () => now);
      await sender.send("vet", "https://w.dev/h", "s", { event: "connection.status", sessionId: "vet", data: { status: "connected", phoneNumber: "1" } });
      // El segundo aviso no salta la fila: va detrás del pendiente.
      await sender.send("vet", "https://w.dev/h", "s", { event: "connection.status", sessionId: "vet", data: { status: "disconnected", phoneNumber: "1" } });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect((await pool.query("SELECT count(*)::int AS n FROM webhook_outbox")).rows[0].n).toBe(2);

      await sender.drain(); // todavía no toca (5 s)
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      now += 5_000;
      await sender.drain();
      await sender.drain();
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      const bodies = fetchImpl.mock.calls.map((c) => JSON.parse((c as unknown as [string, RequestInit])[1].body as string).data.status);
      expect(bodies).toEqual(["connected", "connected", "disconnected"]);
      expect((await pool.query("SELECT count(*)::int AS n FROM webhook_outbox")).rows[0].n).toBe(0);
    });

    it("descarta lo que lleva más de 24 h y lo que el Worker rechaza con 4xx", async () => {
      let now = 1_000_000_000_000;
      const fetchImpl = vi.fn(async () => new Response("", { status: 400 }));
      const sender = new WebhookSender(pool, fetchImpl as never, () => now);
      await sender.send("vet", "https://w.dev/h", "s", { event: "connection.status", sessionId: "vet", data: { status: "connected", phoneNumber: null } });
      expect((await pool.query("SELECT count(*)::int AS n FROM webhook_outbox")).rows[0].n).toBe(0);

      await pool.query("INSERT INTO webhook_outbox (session_id, url, secret, payload, created_at, next_attempt_at) VALUES ('vet', 'u', 's', '{}', $1, $1)", [new Date(now - 25 * 3600_000)]);
      await sender.drain();
      expect((await pool.query("SELECT count(*)::int AS n FROM webhook_outbox")).rows[0].n).toBe(0);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
  });
});
