import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Miniflare } from "miniflare";
import { vi } from "vitest";

// D1 de verdad (workerd/SQLite) con todas las migraciones aplicadas: el CRM
// depende de semántica real (ON CONFLICT, RETURNING, fechas) que un doble de
// pruebas no reproduce.
export async function createRealD1(): Promise<{ db: D1Database; dispose: () => Promise<void> }> {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok') } }", d1Databases: ["DB"] });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = join(__dirname, "../migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) await applySql(db, readFileSync(join(dir, file), "utf8"));
  return { db, dispose: () => mf.dispose() };
}

export async function applySql(db: D1Database, sql: string): Promise<void> {
  const statements = sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const statement of statements) await db.prepare(statement).run();
}

export async function seedTenant(db: D1Database, id: string, verticalId: string, name: string, channel = "telegram", token = `token-${id}`): Promise<void> {
  await db.batch([
    db.prepare("INSERT INTO tenants (id, name, vertical_id) VALUES (?, ?, ?)").bind(id, name, verticalId),
    db.prepare("INSERT INTO channel_bindings (tenant_id, channel, external_id) VALUES (?, ?, ?)").bind(id, channel, token),
  ]);
}

export interface SentCall {
  url: string;
  body: Record<string, any>;
}

// Captura lo que sale a Telegram/Meta/OpenAI sin tocar la red.
export function stubNetwork(llm: (body: any) => unknown = () => ({ content: "Respuesta de la IA" })): SentCall[] {
  const calls: SentCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      calls.push({ url, body });
      if (url.includes("api.openai.com")) {
        return Response.json({ choices: [{ message: llm(body) }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
      }
      return Response.json({ ok: true, result: {}, messages: [{ id: "x" }] });
    }),
  );
  return calls;
}
