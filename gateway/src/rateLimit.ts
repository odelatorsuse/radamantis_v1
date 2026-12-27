// Límite de envíos por línea (unos 20 por minuto). Cada envío reserva su
// turno; si el turno queda a más de maxWaitMs, no se manda y se rechaza, para
// que la app lo registre como fallido en lugar de que salga tarde sin registro.
export class RateLimitedError extends Error {
  constructor(readonly waitMs: number) {
    super("Demasiados envíos en esta línea; inténtalo en un momento");
  }
}

export class SendLimiter {
  private readonly slots = new Map<string, number[]>();

  constructor(
    private readonly perMinute: number,
    private readonly maxWaitMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  // Devuelve cuántos ms esperar antes de mandar; lanza RateLimitedError si es demasiado.
  reserve(sessionId: string): number {
    const now = this.now();
    const list = (this.slots.get(sessionId) ?? []).filter((t) => t > now - 60_000);
    let at = now;
    if (list.length >= this.perMinute) at = Math.max(now, list[list.length - this.perMinute] + 60_000);
    const wait = at - now;
    if (wait > this.maxWaitMs) {
      this.slots.set(sessionId, list);
      throw new RateLimitedError(wait);
    }
    list.push(at);
    this.slots.set(sessionId, list);
    return wait;
  }

  forget(sessionId: string): void {
    this.slots.delete(sessionId);
  }
}
