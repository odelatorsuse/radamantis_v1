// Revisa producción antes de publicar (lo usa .github/workflows/deploy.yml).
// Solo lee, salvo con --registrar (ver baseline). Falla si el token no llega a la cuenta de wrangler.toml, si falta
// el Worker o la base, o si el historial de migraciones no cuadra con el repo.
// Los registros de Actions son públicos: aquí no se
// imprimen datos de clientes ni el correo de quien publicó.
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const API = "https://api.cloudflare.com/client/v4";

export function readConfig(toml) {
  const get = (key) => {
    const match = toml.match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, "m"));
    if (!match) throw new Error(`wrangler.toml no tiene ${key}.`);
    return match[1];
  };
  return {
    worker: get("name"),
    accountId: get("CLOUDFLARE_ACCOUNT_ID"),
    databaseName: get("database_name"),
    databaseId: get("database_id"),
  };
}

/** Migraciones por aplicar; lanza error si aplicarlas sería inseguro. */
export function pendingMigrations(files, applied) {
  const local = [...files].sort();
  const done = new Set(applied);
  if (done.size === 0) {
    throw new Error("La base no tiene historial de migraciones: se volverían a aplicar todas.");
  }
  const unknown = applied.filter((name) => !local.includes(name));
  if (unknown.length > 0) {
    throw new Error(`Producción tiene migraciones que no están en el repositorio: ${unknown.join(", ")}. Falta subir ese código.`);
  }
  const pending = local.filter((name) => !done.has(name));
  const last = [...applied].sort().at(-1);
  const skipped = pending.filter((name) => name < last);
  if (skipped.length > 0) {
    throw new Error(`Hay migraciones anteriores sin registrar: ${skipped.join(", ")}. Revisa la base antes de publicar.`);
  }
  return pending;
}

const SCHEMA_SQL = "SELECT type, name, sql FROM sqlite_master WHERE type IN ('table', 'index') AND sql IS NOT NULL";
const isInternal = (name) => /^(sqlite_|_cf_|d1_)/.test(name);

/** "tabla.columna tipo..." e índices: comparable aunque el SQL original tenga otro formato. */
function describeSchema(db) {
  const out = new Set();
  for (const { type, name, sql } of db.prepare(SCHEMA_SQL).all()) {
    if (isInternal(name)) continue;
    if (type === "index") {
      out.add(`índice ${sql.replace(/\s+/g, " ").replace(/IF NOT EXISTS /i, "")}`);
      continue;
    }
    for (const c of db.prepare(`PRAGMA table_info("${name}")`).all()) {
      out.add(`${name}.${c.name} ${c.type} notnull=${c.notnull} default=${c.dflt_value} pk=${c.pk}`);
    }
  }
  return out;
}

/**
 * Producción se migró a mano y wrangler no guardó el historial. Reconstruye el
 * esquema migración por migración y devuelve las que ya están aplicadas: solo
 * si la base es idéntica a uno de esos puntos.
 */
export function baseline(migrations, productionSchema) {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  const prod = new DatabaseSync(":memory:");
  const rows = productionSchema.filter((r) => !isInternal(r.name));
  for (const type of ["table", "index"]) {
    for (const row of rows.filter((r) => r.type === type)) prod.exec(row.sql);
  }
  const actual = describeSchema(prod);

  const repo = new DatabaseSync(":memory:");
  const applied = [];
  let best = null;
  for (const { name, sql } of [...migrations].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    repo.exec(sql);
    applied.push(name);
    const expected = describeSchema(repo);
    const missing = [...expected].filter((x) => !actual.has(x));
    const extra = [...actual].filter((x) => !expected.has(x));
    if (missing.length + extra.length === 0) return applied;
    if (!best || missing.length + extra.length <= best.missing.length + best.extra.length) best = { name, missing, extra };
  }
  throw new Error(
    `la base no coincide con ninguna migración. La más parecida es ${best.name}.\n` +
      `  Falta en producción: ${best.missing.join("; ") || "nada"}\n  Sobra en producción: ${best.extra.join("; ") || "nada"}`,
  );
}

async function call(token, path, init = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.success) {
    const detail = body?.errors?.map((e) => `${e.code} ${e.message}`).join("; ") || `HTTP ${res.status}`;
    throw new Error(detail);
  }
  return body.result;
}

async function step(label, hint, run) {
  try {
    const result = await run();
    console.log(`✓ ${label}`);
    return result;
  } catch (err) {
    throw new Error(`${label}: ${err.message}\n  ${hint}`);
  }
}

async function main() {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) throw new Error("Falta el secreto CLOUDFLARE_DEPLOY_TOKEN en GitHub (Settings, Secrets and variables, Actions).");
  const cfg = readConfig(readFileSync("wrangler.toml", "utf8"));
  const account = `/accounts/${cfg.accountId}`;

  await step(
    `El Worker "${cfg.worker}" existe en la cuenta ${cfg.accountId}`,
    "El token debe ser de esa cuenta y tener permiso Workers Scripts: Edit.",
    async () => {
      const scripts = await call(token, `${account}/workers/scripts`);
      if (!scripts.some((s) => s.id === cfg.worker)) throw new Error("no aparece en la cuenta");
    },
  );
  await step(
    `La base "${cfg.databaseName}" es la de wrangler.toml`,
    "El token necesita también el permiso D1: Edit.",
    async () => {
      const db = await call(token, `${account}/d1/database/${cfg.databaseId}`);
      if (db.name !== cfg.databaseName) throw new Error("el nombre no coincide");
    },
  );
  const pending = await step("El historial de migraciones cuadra con el repositorio", "No se cambió nada.", async () => {
    const query = async (sql, params) =>
      (await call(token, `${account}/d1/database/${cfg.databaseId}/query`, {
        method: "POST",
        body: JSON.stringify({ sql, params }),
      }))[0].results;
    const files = readdirSync("migrations").filter((f) => f.endsWith(".sql"));
    const applied = (await query("SELECT name FROM d1_migrations ORDER BY id")).map((r) => r.name);
    if (applied.length > 0) return pendingMigrations(files, applied);

    const migrations = files.map((name) => ({ name, sql: readFileSync(`migrations/${name}`, "utf8") }));
    const done = baseline(migrations, await query(SCHEMA_SQL));
    console.log(`  Sin historial, pero la base es idéntica a la de ${done.at(-1)}.`);
    if (process.argv.includes("--registrar")) {
      await query(`INSERT INTO d1_migrations (name) VALUES ${done.map(() => "(?)").join(", ")}`, done);
      console.log(`  Registradas como ya aplicadas: ${done.length}.`);
    }
    return pendingMigrations(files, done);
  });
  await step("Versión publicada ahora, por si hay que volver atrás", "No se cambió nada.", async () => {
    const { deployments } = await call(token, `${account}/workers/scripts/${cfg.worker}/deployments`);
    const current = deployments?.[0];
    if (!current) throw new Error("el Worker no tiene ninguna versión publicada");
    console.log(`  ${current.versions.map((v) => v.version_id).join(", ")} (${current.created_on})`);
  });
  console.log(pending.length ? `Migraciones por aplicar: ${pending.join(", ")}` : "No hay migraciones por aplicar.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`✗ ${err.message}`);
    process.exitCode = 1;
  });
}
