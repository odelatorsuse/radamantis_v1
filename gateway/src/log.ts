import pino from "pino";

export const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });
// Baileys habla mucho; solo advertencias y errores.
export const baileysLogger = logger.child({ module: "baileys" }, { level: process.env.BAILEYS_LOG_LEVEL ?? "warn" });

// libsignal imprime sesiones completas (con llaves privadas) con console.*.
// Esas líneas nunca deben llegar al log.
const SECRET_PATTERNS = [/SessionEntry/, /privKey/, /Closing session/, /Closing open session/, /Removing old closed session/, /_chains/, /ephemeralKeyPair/, /rootKey/];

export function looksSecret(args: unknown[]): boolean {
  return args.some((a) => {
    const text = typeof a === "string" ? a : a && typeof a === "object" ? a.constructor?.name ?? "" : "";
    if (text === "SessionEntry" || text === "SessionRecord") return true;
    return typeof a === "string" && SECRET_PATTERNS.some((p) => p.test(a));
  });
}

export function silenceSignalLogs(): void {
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      if (!looksSecret(args)) original(...args);
    };
  }
}
