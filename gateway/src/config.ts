// Toda la configuración llega por variables de entorno (.env). Ver .env.example.
export interface Config {
  port: number;
  databaseUrl: string;
  apiKey: string;
  // Aviso "gateway.online" al Worker: dónde y con qué firma. Opcionales.
  workerUrl: string | null;
  webhookSecret: string | null;
  // Dirección pública fija (túnel con nombre). Sin ella se busca la del túnel rápido.
  publicUrl: string | null;
  quickTunnelMetricsUrl: string | null;
  alertTelegramBotToken: string | null;
  alertTelegramChatId: string | null;
  sendsPerMinute: number;
  maxSendWaitMs: number;
  qrTimeoutMs: number;
}

const optional = (v: string | undefined): string | null => (v && v.trim() ? v.trim() : null);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiKey = optional(env.API_KEY);
  const databaseUrl = optional(env.DATABASE_URL);
  if (!apiKey || apiKey.length < 32) throw new Error("Falta API_KEY (mínimo 32 caracteres, genera una con: openssl rand -hex 32)");
  if (!databaseUrl) throw new Error("Falta DATABASE_URL");
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl,
    apiKey,
    workerUrl: optional(env.WORKER_URL)?.replace(/\/+$/, "") ?? null,
    webhookSecret: optional(env.WEBHOOK_SECRET),
    publicUrl: optional(env.PUBLIC_URL)?.replace(/\/+$/, "") ?? null,
    quickTunnelMetricsUrl: optional(env.QUICK_TUNNEL_METRICS_URL),
    alertTelegramBotToken: optional(env.ALERT_TELEGRAM_BOT_TOKEN),
    alertTelegramChatId: optional(env.ALERT_TELEGRAM_CHAT_ID),
    sendsPerMinute: Number(env.SENDS_PER_MINUTE ?? 20),
    maxSendWaitMs: Number(env.MAX_SEND_WAIT_MS ?? 65_000),
    qrTimeoutMs: Number(env.QR_TIMEOUT_MS ?? 180_000),
  };
}
