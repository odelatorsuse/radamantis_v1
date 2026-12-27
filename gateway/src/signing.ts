import { createHmac, timingSafeEqual } from "node:crypto";

// Firma de los avisos al Worker: HMAC-SHA256 de "<timestamp>.<cuerpo>". El
// timestamp deja al Worker rechazar avisos viejos repetidos.
export const SIGNATURE_HEADER = "x-radamantis-signature";

export function sign(secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${mac}`;
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
