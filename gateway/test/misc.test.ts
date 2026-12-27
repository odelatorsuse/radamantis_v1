import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { DropAlerts } from "../src/alerts.js";
import { looksSecret } from "../src/log.js";
import { extractText, toJid } from "../src/sessions.js";
import { sign } from "../src/signing.js";
import { announce, discoverPublicUrl } from "../src/tunnel.js";
import { retryDelay } from "../src/webhooks.js";

describe("utilidades", () => {
  it("firma timestamp.cuerpo con HMAC-SHA256", () => {
    const expected = createHmac("sha256", "secreto").update('123.{"a":1}').digest("hex");
    expect(sign("secreto", '{"a":1}', 123)).toBe(`t=123,v1=${expected}`);
  });

  it("espera creciente de 5 s a 5 min", () => {
    expect([1, 2, 3, 4, 7, 20].map(retryDelay)).toEqual([5_000, 10_000, 20_000, 40_000, 300_000, 300_000]);
  });

  it("silencia las líneas de libsignal con llaves", () => {
    expect(looksSecret(["Closing session:", {}])).toBe(true);
    class SessionEntry {}
    expect(looksSecret(["x", new SessionEntry()])).toBe(true);
    expect(looksSecret(["Gateway escuchando"])).toBe(false);
  });

  it("convierte destinos a jid", () => {
    expect(toJid("+52 1 55 1234 5678")).toBe("5215512345678@s.whatsapp.net");
    expect(toJid("123456789@lid")).toBe("123456789@lid");
    expect(() => toJid("12")).toThrow();
    expect(() => toJid("x@g.us")).toThrow();
  });

  it("saca el texto de varios tipos de mensaje", () => {
    expect(extractText({ conversation: "hola" })).toBe("hola");
    expect(extractText({ extendedTextMessage: { text: "con enlace" } })).toBe("con enlace");
    expect(extractText({ ephemeralMessage: { message: { conversation: "temporal" } } })).toBe("temporal");
    expect(extractText({ imageMessage: { caption: "mi perro" } })).toBe("mi perro");
    expect(extractText(undefined)).toBe("");
  });

  it("agrupa varias caídas en una sola alerta", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}"));
    const alerts = new DropAlerts("bot", "chat", fetchImpl as never, 10_000);
    alerts.lineDown("a", "x");
    alerts.lineDown("b", "y");
    alerts.lineDown("c", "z");
    await alerts.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).text).toContain("se cayeron 3 líneas");
  });

  it("sin bot de alertas no hace nada", async () => {
    const fetchImpl = vi.fn();
    const alerts = new DropAlerts(null, null, fetchImpl as never);
    alerts.lineDown("a", "x");
    await alerts.flush();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("lee la dirección del túnel rápido y la anuncia firmada", async () => {
    const fetchImpl = vi.fn(async (url: string) =>
      url.endsWith("/quicktunnel") ? new Response(JSON.stringify({ hostname: "abc.trycloudflare.com" })) : new Response("ok"),
    );
    const config = { workerUrl: "https://w.dev", webhookSecret: "s".repeat(64), publicUrl: null, quickTunnelMetricsUrl: "http://tunel:2000" };
    expect(await discoverPublicUrl(config, fetchImpl as never)).toBe("https://abc.trycloudflare.com");
    expect(await announce(config, fetchImpl as never)).toBe("https://abc.trycloudflare.com");
    const [url, init] = fetchImpl.mock.calls[2] as unknown as [string, RequestInit];
    expect(url).toBe("https://w.dev/webhook/whatsapp-qr");
    expect(JSON.parse(init.body as string)).toMatchObject({ event: "gateway.online", data: { url: "https://abc.trycloudflare.com" } });
    expect((init.headers as Record<string, string>)["x-radamantis-signature"]).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
  });
});
