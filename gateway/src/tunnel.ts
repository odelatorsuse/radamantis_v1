import type { Config } from "./config.js";
import { logger } from "./log.js";
import { SIGNATURE_HEADER, sign } from "./signing.js";

// Le dice al Worker en qué dirección pública está el gateway. Con el túnel
// rápido de Cloudflare (sin dominio) la dirección cambia en cada reinicio;
// el gateway la lee de las métricas de cloudflared y la anuncia sola.

export async function discoverPublicUrl(config: Pick<Config, "publicUrl" | "quickTunnelMetricsUrl">, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (config.publicUrl) return config.publicUrl;
  if (!config.quickTunnelMetricsUrl) return null;
  try {
    const res = await fetchImpl(`${config.quickTunnelMetricsUrl.replace(/\/+$/, "")}/quicktunnel`, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) return null;
    const { hostname } = (await res.json()) as { hostname?: string };
    return hostname ? `https://${hostname}` : null;
  } catch {
    return null;
  }
}

export async function announce(
  config: Pick<Config, "workerUrl" | "webhookSecret" | "publicUrl" | "quickTunnelMetricsUrl">,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  if (!config.workerUrl || !config.webhookSecret) return null;
  const url = await discoverPublicUrl(config, fetchImpl);
  if (!url) return null;
  const body = JSON.stringify({ event: "gateway.online", sessionId: "", data: { url }, timestamp: Math.floor(Date.now() / 1000) });
  try {
    const res = await fetchImpl(`${config.workerUrl}/webhook/whatsapp-qr`, {
      method: "POST",
      headers: { "Content-Type": "application/json", [SIGNATURE_HEADER]: sign(config.webhookSecret, body) },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, "El Worker no aceptó la dirección del gateway");
      return null;
    }
    return url;
  } catch (err) {
    logger.warn({ err: (err as Error).message }, "No se pudo avisar al Worker la dirección del gateway");
    return null;
  }
}

// Reintenta hasta que el túnel tenga dirección, y vuelve a anunciar si cambia.
export function keepAnnouncing(config: Parameters<typeof announce>[0], intervalMs = 60_000): void {
  let last: string | null = null;
  const tick = async () => {
    const current = await discoverPublicUrl(config);
    if (current && current === last) return;
    const done = await announce(config);
    if (done) {
      last = done;
      logger.info({ url: done }, "Dirección del gateway anunciada al Worker");
    }
  };
  void tick();
  const fast = setInterval(() => {
    if (last) return clearInterval(fast);
    void tick();
  }, 5_000);
  fast.unref();
  setInterval(() => void tick(), intervalMs).unref();
}
