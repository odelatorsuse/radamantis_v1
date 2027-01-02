import { describe, expect, it } from "vitest";
import { maskChannelBinding } from "../src/admin/routes";
import { gatewayStatusMessage } from "../src/channels/whatsappQr";

describe("maskChannelBinding", () => {
  it("oculta el token y deja solo el final", () => {
    const out = maskChannelBinding({ channel: "telegram", external_id: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ", route_key: null });
    expect(out.external_id).toBe("…WXYZ");
    expect(out.external_id_masked).toBe(true);
    expect(JSON.stringify(out)).not.toContain("ABCDEFGH");
  });
  it("no deja ver nada de un valor corto", () => {
    expect(maskChannelBinding({ channel: "facebook", external_id: "corto" }).external_id).toBe("");
  });
  it("muestra el dominio del sitio web", () => {
    expect(maskChannelBinding({ channel: "web", external_id: "https://minegocio.com" })).toEqual({ channel: "web", external_id: "https://minegocio.com", external_id_masked: false });
  });
});

describe("gatewayStatusMessage", () => {
  it("explica en palabras un túnel caído", () => {
    for (const s of [502, 503, 504, 530]) expect(gatewayStatusMessage(s)).toMatch(/encendida/);
  });
  it("deja el código para los demás casos", () => {
    expect(gatewayStatusMessage(500)).toBe("El gateway respondió 500");
  });
});
