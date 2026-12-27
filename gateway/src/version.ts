import { fetchLatestWaWebVersion, type WAVersion } from "baileys";
import { getSetting, setSetting, type Pool } from "./db.js";
import { logger } from "./log.js";

// Si falla la consulta de la última versión de WhatsApp Web, Baileys usa una
// vieja y WhatsApp corta con error 405. Se guarda la última buena en la base
// y se revisa cada hora.
const KEY = "wa_web_version";
const REFRESH_MS = 60 * 60_000;

let current: WAVersion | null = null;

export function currentVersion(): WAVersion | null {
  return current;
}

const valid = (v: unknown): v is WAVersion => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isInteger(n) && n >= 0);

export async function refreshVersion(pool: Pool, fetchLatest = fetchLatestWaWebVersion): Promise<WAVersion | null> {
  try {
    const result = await fetchLatest();
    if (!result.error && valid(result.version)) {
      current = result.version;
      await setSetting(pool, KEY, JSON.stringify(current));
      return current;
    }
    logger.warn({ err: result.error }, "No se pudo consultar la versión de WhatsApp Web; se usa la última buena");
  } catch (err) {
    logger.warn({ err }, "No se pudo consultar la versión de WhatsApp Web; se usa la última buena");
  }
  if (!current) {
    const saved = await getSetting(pool, KEY).catch(() => null);
    const parsed = saved ? (JSON.parse(saved) as unknown) : null;
    if (valid(parsed)) current = parsed;
  }
  return current;
}

export function startVersionRefresh(pool: Pool): NodeJS.Timeout {
  const timer = setInterval(() => void refreshVersion(pool), REFRESH_MS);
  timer.unref();
  return timer;
}
