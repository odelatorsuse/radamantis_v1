import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error script de Node sin tipos
import { baseline, pendingMigrations, readConfig } from "../scripts/check-production.mjs";

const files = ["0002_b.sql", "0001_a.sql", "0003_c.sql"];

describe("revisión previa a publicar", () => {
  it("lee cuenta, Worker y base del wrangler.toml real", () => {
    const cfg = readConfig(readFileSync("wrangler.toml", "utf8"));
    expect(cfg.worker).toBe("radamantis");
    expect(cfg.databaseName).toBe("radamantis");
    expect(cfg.accountId).toMatch(/^[0-9a-f]{32}$/);
    expect(cfg.databaseId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("devuelve solo las migraciones nuevas, en orden", () => {
    expect(pendingMigrations(files, ["0001_a.sql"])).toEqual(["0002_b.sql", "0003_c.sql"]);
    expect(pendingMigrations(files, ["0001_a.sql", "0002_b.sql", "0003_c.sql"])).toEqual([]);
  });

  it("se detiene si la base no tiene historial", () => {
    expect(() => pendingMigrations(files, [])).toThrow(/historial/);
  });

  it("se detiene si producción tiene una migración que no está en el repositorio", () => {
    expect(() => pendingMigrations(files, ["0001_a.sql", "0002_local.sql"])).toThrow(/0002_local\.sql/);
  });

  it("se detiene si quedó un hueco", () => {
    expect(() => pendingMigrations(files, ["0001_a.sql", "0003_c.sql"])).toThrow(/0002_b\.sql/);
  });
});

describe("base migrada a mano, sin historial", () => {
  const migrations = [
    { name: "0001_a.sql", sql: "CREATE TABLE a (id INTEGER PRIMARY KEY, x TEXT NOT NULL);" },
    { name: "0002_b.sql", sql: "ALTER TABLE a ADD COLUMN y TEXT; CREATE INDEX idx_a ON a (y);" },
    { name: "0003_c.sql", sql: "CREATE TABLE c (id INTEGER);" },
  ];
  const internal = { type: "table", name: "d1_migrations", sql: "CREATE TABLE d1_migrations (id INTEGER)" };
  const a = { type: "table", name: "a", sql: "CREATE TABLE a (id INTEGER PRIMARY KEY, x TEXT NOT NULL, y TEXT)" };
  const idx = { type: "index", name: "idx_a", sql: "CREATE INDEX idx_a ON a (y)" };

  it("reconoce hasta dónde está migrada", () => {
    expect(baseline(migrations, [idx, internal, a])).toEqual(["0001_a.sql", "0002_b.sql"]);
  });

  it("se detiene y dice qué difiere si no es idéntica", () => {
    expect(() => baseline(migrations, [a])).toThrow(/0002_b\.sql[\s\S]*idx_a/);
    const extra = { type: "table", name: "z", sql: "CREATE TABLE z (id INTEGER)" };
    expect(() => baseline(migrations, [a, idx, extra])).toThrow(/z\.id/);
  });
});
