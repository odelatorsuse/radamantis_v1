// Revisa producción antes de publicar (lo usa .github/workflows/deploy.yml).
// Solo lee. Falla si el token no llega a la cuenta de wrangler.toml, si falta
// el Worker o la base, o si el historial de migraciones no cuadra con el repo.
// Los registros de Actions son públicos: aquí no se
// imprimen datos de clientes ni el correo de quien publicó.
import { readFileSync, readdirSync } from "node:fs";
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
    const [query] = await call(token, `${account}/d1/database/${cfg.databaseId}/query`, {
      method: "POST",
      body: JSON.stringify({ sql: "SELECT name FROM d1_migrations ORDER BY id" }),
    });
    const files = readdirSync("migrations").filter((f) => f.endsWith(".sql"));
    return pendingMigrations(files, query.results.map((r) => r.name));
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
