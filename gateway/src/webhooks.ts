import type { Pool } from "./db.js";
import { logger } from "./log.js";
import { SIGNATURE_HEADER, sign } from "./signing.js";

// Avisos al Worker. Si el Worker falla (red, timeout, 429 o 5xx), el aviso va
// a webhook_outbox y se reintenta con espera creciente (5 s hasta 5 min), en
// orden por sesión, por un máximo de 24 h. El Worker descarta duplicados.

export type WebhookEvent =
  | { event: "message.received"; sessionId: string; data: IncomingMessage }
  | { event: "connection.status"; sessionId: string; data: { status: "connected" | "disconnected" | "logged_out"; phoneNumber: string | null } }
  | { event: "gateway.online"; sessionId: string; data: { url: string } };

export interface IncomingMessage {
  messageId: string;
  // Número del cliente (solo dígitos) si se conoce; si no, su jid de WhatsApp.
  from: string;
  fromAlt: string | null;
  pushName: string | null;
  text: string;
  timestamp: number;
  media?: { kind: "audio" | "image"; mimeType: string; dataBase64: string };
}

type Outcome = "ok" | "retry" | "drop";

const FIRST_RETRY_MS = 5_000;
const MAX_RETRY_MS = 5 * 60_000;
const MAX_AGE_MS = 24 * 60 * 60_000;
const TIMEOUT_MS = 10_000;

export const retryDelay = (attempts: number): number => Math.min(FIRST_RETRY_MS * 2 ** Math.max(attempts - 1, 0), MAX_RETRY_MS);

interface OutboxRow {
  id: string;
  session_id: string;
  url: string;
  secret: string;
  payload: string;
  attempts: number;
  next_attempt_at: Date;
  created_at: Date;
}

export class WebhookSender {
  private readonly chains = new Map<string, Promise<void>>();
  private timer: NodeJS.Timeout | null = null;
  private draining = false;

  constructor(
    private readonly pool: Pool,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  // Los envíos de una misma sesión salen uno tras otro, en orden.
  send(sessionId: string, url: string, secret: string, event: WebhookEvent): Promise<void> {
    const prev = this.chains.get(sessionId) ?? Promise.resolve();
    const next = prev.then(() => this.deliver(sessionId, url, secret, event)).catch((err) => logger.error({ err, sessionId }, "No se pudo registrar el aviso"));
    this.chains.set(sessionId, next);
    void next.finally(() => {
      if (this.chains.get(sessionId) === next) this.chains.delete(sessionId);
    });
    return next;
  }

  private async deliver(sessionId: string, url: string, secret: string, event: WebhookEvent): Promise<void> {
    const payload = JSON.stringify({ ...event, timestamp: Math.floor(this.now() / 1000) });
    const pending = await this.pool.query("SELECT 1 FROM webhook_outbox WHERE session_id = $1 LIMIT 1", [sessionId]);
    if (pending.rowCount === 0) {
      const outcome = await this.attempt(url, secret, payload);
      if (outcome !== "retry") return;
    }
    await this.pool.query("INSERT INTO webhook_outbox (session_id, url, secret, payload, attempts, next_attempt_at) VALUES ($1, $2, $3, $4, $5, $6)", [
      sessionId,
      url,
      secret,
      payload,
      pending.rowCount === 0 ? 1 : 0,
      new Date(this.now() + (pending.rowCount === 0 ? FIRST_RETRY_MS : 0)),
    ]);
  }

  async attempt(url: string, secret: string, payload: string): Promise<Outcome> {
    try {
      const res = await this.fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", [SIGNATURE_HEADER]: sign(secret, payload, Math.floor(this.now() / 1000)) },
        body: payload,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) return "ok";
      if (res.status === 429 || res.status >= 500) return "retry";
      logger.warn({ status: res.status }, "El Worker rechazó un aviso; no se reintenta");
      return "drop";
    } catch (err) {
      logger.warn({ err: (err as Error).message }, "No se pudo entregar un aviso al Worker; se reintentará");
      return "retry";
    }
  }

  // Atiende el primer aviso pendiente de cada sesión.
  async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      const heads = await this.pool.query<OutboxRow>("SELECT DISTINCT ON (session_id) * FROM webhook_outbox ORDER BY session_id, id");
      const now = this.now();
      for (const row of heads.rows) {
        if (now - row.created_at.getTime() > MAX_AGE_MS) {
          logger.warn({ sessionId: row.session_id }, "Se descartó un aviso con más de 24 h sin entregarse");
          await this.pool.query("DELETE FROM webhook_outbox WHERE id = $1", [row.id]);
          continue;
        }
        if (row.next_attempt_at.getTime() > now) continue;
        const outcome = await this.attempt(row.url, row.secret, row.payload);
        if (outcome === "retry") {
          const attempts = row.attempts + 1;
          await this.pool.query("UPDATE webhook_outbox SET attempts = $2, next_attempt_at = $3 WHERE id = $1", [row.id, attempts, new Date(now + retryDelay(attempts))]);
        } else {
          await this.pool.query("DELETE FROM webhook_outbox WHERE id = $1", [row.id]);
        }
      }
    } catch (err) {
      logger.error({ err }, "Error al reintentar avisos");
    } finally {
      this.draining = false;
    }
  }

  start(intervalMs = 2_000): void {
    this.timer = setInterval(() => void this.drain(), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
