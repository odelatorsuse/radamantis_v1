import { describe, expect, it } from "vitest";
import { RateLimitedError, SendLimiter } from "../src/rateLimit.js";

describe("SendLimiter", () => {
  it("deja pasar 20 envíos por minuto sin esperar y luego hace esperar al 21", () => {
    let now = 1_000_000;
    const limiter = new SendLimiter(20, 65_000, () => now);
    for (let i = 0; i < 20; i++) expect(limiter.reserve("a")).toBe(0);
    expect(limiter.reserve("a")).toBe(60_000);
    now += 30_000;
    // El 22 toca después del segundo envío del primer minuto: 30 s más.
    expect(limiter.reserve("a")).toBe(30_000);
  });

  it("rechaza con 429 si el turno queda a más de 65 s", () => {
    const now = 0;
    const limiter = new SendLimiter(2, 65_000, () => now);
    limiter.reserve("a");
    limiter.reserve("a");
    expect(limiter.reserve("a")).toBe(60_000);
    expect(limiter.reserve("a")).toBe(60_000);
    expect(() => limiter.reserve("a")).toThrow(RateLimitedError);
  });

  it("cada línea tiene su propio límite", () => {
    const limiter = new SendLimiter(1, 65_000, () => 0);
    expect(limiter.reserve("a")).toBe(0);
    expect(limiter.reserve("b")).toBe(0);
  });
});
