import { DropAlerts } from "./alerts.js";
import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db.js";
import { logger, silenceSignalLogs } from "./log.js";
import { SendLimiter } from "./rateLimit.js";
import { buildServer } from "./server.js";
import { postgresLocks, SessionManager } from "./sessions.js";
import { keepAnnouncing } from "./tunnel.js";
import { refreshVersion, startVersionRefresh } from "./version.js";
import { WebhookSender } from "./webhooks.js";

silenceSignalLogs();

// Una excepción suelta se registra, pero no tumba el proceso: tumbaría todas las líneas.
process.on("unhandledRejection", (err) => logger.error({ err }, "Promesa rechazada sin manejar"));
process.on("uncaughtException", (err) => logger.error({ err }, "Excepción sin manejar"));

const config = loadConfig();
const pool = createPool(config.databaseUrl);
await migrate(pool);
await refreshVersion(pool);
startVersionRefresh(pool);

const webhooks = new WebhookSender(pool);
webhooks.start();
const sessions = new SessionManager({
  pool,
  webhooks,
  alerts: new DropAlerts(config.alertTelegramBotToken, config.alertTelegramChatId),
  limiter: new SendLimiter(config.sendsPerMinute, config.maxSendWaitMs),
  locks: postgresLocks(config.databaseUrl),
  qrTimeoutMs: config.qrTimeoutMs,
});

const app = buildServer({ config, pool, sessions });
await app.listen({ host: "0.0.0.0", port: config.port });
logger.info({ port: config.port }, "Gateway escuchando");

await sessions.resumeAll();
keepAnnouncing(config);

const stop = async (signal: string) => {
  logger.info({ signal }, "Deteniendo el gateway");
  webhooks.stop();
  await app.close().catch(() => undefined);
  await sessions.closeAll().catch(() => undefined);
  await pool.end().catch(() => undefined);
  process.exit(0);
};
process.on("SIGTERM", () => void stop("SIGTERM"));
process.on("SIGINT", () => void stop("SIGINT"));
