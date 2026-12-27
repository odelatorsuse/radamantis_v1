import { logger } from "./log.js";

// Si una línea se cae, aviso por Telegram. Si se caen varias a la vez
// (reinicio, falla de red), un solo aviso con todas.
const WINDOW_MS = 60_000;

export class DropAlerts {
  private pending: string[] = [];
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly botToken: string | null,
    private readonly chatId: string | null,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly windowMs = WINDOW_MS,
  ) {}

  lineDown(sessionId: string, reason: string): void {
    if (!this.botToken || !this.chatId) return;
    this.pending.push(`${sessionId} (${reason})`);
    this.timer ??= setTimeout(() => void this.flush(), this.windowMs);
  }

  async flush(): Promise<void> {
    this.timer = null;
    const lines = this.pending;
    this.pending = [];
    if (lines.length === 0 || !this.botToken || !this.chatId) return;
    const text =
      lines.length === 1
        ? `WhatsApp por QR: se cayó la línea ${lines[0]}.`
        : `WhatsApp por QR: se cayeron ${lines.length} líneas a la vez:\n${lines.map((l) => `• ${l}`).join("\n")}`;
    try {
      await this.fetchImpl(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: this.chatId, text }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      logger.warn({ err: (err as Error).message }, "No se pudo mandar la alerta por Telegram");
    }
  }
}
