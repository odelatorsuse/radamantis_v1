import { afterEach, describe, expect, it, vi } from "vitest";
import { buildWhatsAppExternalId, parseWhatsAppExternalId, whatsappChannelProvider } from "../src/channels/whatsapp";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("buildWhatsAppExternalId / parseWhatsAppExternalId", () => {
  it("hace round-trip de los 3 valores reales", () => {
    const creds = { phoneNumberId: "pnid-1", accessToken: "system-user-token", wabaId: "waba-1" };
    expect(parseWhatsAppExternalId(buildWhatsAppExternalId(creds))).toEqual(creds);
  });
});

describe("whatsappChannelProvider.sendMessage", () => {
  it("separa phoneNumberId/accessToken del externalId compuesto y llama al Send API real", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ messages: [{ id: "wamid.1" }] }) });
    vi.stubGlobal("fetch", fetchMock);

    const externalId = buildWhatsAppExternalId({ phoneNumberId: "pnid-1", accessToken: "token-1", wabaId: "waba-1" });
    await whatsappChannelProvider.sendMessage(externalId, "5215500001111", "hola");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/pnid-1/messages");
    expect(init.headers.Authorization).toBe("Bearer token-1");
    expect(JSON.parse(init.body as string).to).toBe("5215500001111");
  });
});

describe("whatsappChannelProvider.sendPhoto", () => {
  it("usa el mismo externalId compuesto para mandar una imagen", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ messages: [{ id: "wamid.1" }] }) });
    vi.stubGlobal("fetch", fetchMock);

    const externalId = buildWhatsAppExternalId({ phoneNumberId: "pnid-1", accessToken: "token-1", wabaId: "waba-1" });
    await whatsappChannelProvider.sendPhoto!(externalId, "521", "https://x.com/a.jpg");

    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init.body as string).type).toBe("image");
  });
});

describe("whatsappChannelProvider.registerWebhook", () => {
  it("suscribe el WABA (no el número) al App, con el access token", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    vi.stubGlobal("fetch", fetchMock);

    const externalId = buildWhatsAppExternalId({ phoneNumberId: "pnid-1", accessToken: "token-1", wabaId: "waba-77" });
    const result = await whatsappChannelProvider.registerWebhook!("https://radamantis.example", externalId, "unused");

    expect(result).toEqual({ ok: true });
    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain("/waba-77/subscribed_apps");
  });

  it("falla con un mensaje claro si el externalId no trae wabaId", async () => {
    const result = await whatsappChannelProvider.registerWebhook!("https://radamantis.example", "pnid-1|token-1", "unused");
    expect(result.ok).toBe(false);
  });
});

describe("requestPermanentSignupToken", () => {
  it("pide a Meta un token del usuario del sistema sin vencimiento, con appsecret_proof", async () => {
    const { requestPermanentSignupToken, appSecretProof } = await import("../src/channels/whatsappApi");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ client_business_id: "biz-9", id: "x" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "permanent-token" }) });
    vi.stubGlobal("fetch", fetchMock);

    await expect(requestPermanentSignupToken("secret", "signup-token")).resolves.toBe("permanent-token");

    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toContain("/biz-9/system_user_access_tokens?appsecret_proof=");
    expect(url).toContain(await appSecretProof("secret", "signup-token"));
    expect(url).not.toContain("set_token_expires_in_60_days");
    expect(url).not.toContain("signup-token");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer signup-token");
  });

  it("devuelve null si Meta lo rechaza, para seguir con el token original", async () => {
    const { requestPermanentSignupToken } = await import("../src/channels/whatsappApi");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 403, json: async () => ({ error: { message: "Falta business_management", code: 200 } }) }),
    );
    await expect(requestPermanentSignupToken("secret", "signup-token")).resolves.toBeNull();
  });
});

describe("appSecretProof", () => {
  it("es el HMAC-SHA256 en hexadecimal", async () => {
    const { appSecretProof } = await import("../src/channels/whatsappApi");
    // HMAC-SHA256(key="key", "The quick brown fox jumps over the lazy dog")
    await expect(appSecretProof("key", "The quick brown fox jumps over the lazy dog")).resolves.toBe(
      "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
    );
  });
});
