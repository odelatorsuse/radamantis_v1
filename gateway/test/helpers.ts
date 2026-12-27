import { EventEmitter } from "node:events";
import pg from "pg";
import { migrate } from "../src/db.js";

export const DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";

export async function freshPool(): Promise<pg.Pool> {
  const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 5 });
  await pool.query("DROP TABLE IF EXISTS sessions, auth_files, webhook_outbox, settings");
  await migrate(pool);
  return pool;
}

// Socket falso con la misma forma que usa SessionManager.
export class FakeSocket {
  readonly emitter = new EventEmitter();
  readonly ev = { on: (event: string, fn: (...args: unknown[]) => void) => this.emitter.on(event, fn) };
  user: { id: string } | undefined;
  ended = false;
  loggedOut = false;
  sent: { jid: string; content: unknown }[] = [];
  constructor(readonly config: { auth: { creds: Record<string, unknown> } }) {}
  emit(event: string, payload: unknown) {
    this.emitter.emit(event, payload);
  }
  end() {
    this.ended = true;
  }
  async logout() {
    this.loggedOut = true;
  }
  async sendMessage(jid: string, content: unknown) {
    this.sent.push({ jid, content });
    return { key: { id: `MSG${this.sent.length}` } };
  }
  updateMediaMessage = async () => undefined;
}

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 2_000): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeoutMs) throw new Error("Tiempo agotado esperando la condición");
    await tick(10);
  }
}
