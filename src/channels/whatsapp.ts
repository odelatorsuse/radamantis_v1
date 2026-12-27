import { checkWhatsAppStatus, fetchWhatsAppMedia, getPhoneNumber, phoneLabel, sendWhatsAppButtons, sendWhatsAppMessage, sendWhatsAppPhoto, sendWhatsAppTemplate, subscribeWabaToApp, unsubscribeWaba } from "./whatsappApi";
import { kapsoKeyOf } from "./graph";
import { deleteKapsoNumber, registerKapsoWebhook } from "./kapso";
import { META_POLICY } from "./meta";
import { ConnectionError, type ChannelProvider, type WebhookRegistrationResult } from "./provider";

// Backlog de Agencia (WhatsApp, "listo para todos los tipos de clientes, no
// solo pádel"): a diferencia de Facebook/Instagram (external_id = un solo
// Page Access Token, obtenido vía OAuth por tenant), WhatsApp necesita DOS
// datos para mandar un mensaje — DE qué número se manda (phone_number_id) y
// CON qué token (el System User token del negocio de Oscar, que un cliente
// autoriza dándole acceso de Partner a su WABA) — y ChannelProvider.sendMessage
// solo recibe un externalId, sin un segundo parámetro. En vez de cambiar esa
// interfaz compartida (usada también por Telegram/Facebook/Instagram/Web),
// ambos valores viajan juntos en external_id separados por "|" (ninguno de
// los dos contiene ese carácter en la vida real) — el WABA ID (necesario
// solo para suscribir el número al webhook, una vez, al vincular el canal)
// va como tercer segmento. channel_bindings.route_key sigue guardando el
// phone_number_id por separado, igual que Facebook/Instagram guardan su Page
// ID / IG Business Account ID ahí — es lo que resuelve el tenant al recibir
// un webhook, ver resolveTenantByRouteKey.
export interface WhatsAppCredentials {
  phoneNumberId: string;
  accessToken: string;
  wabaId: string;
}

export function buildWhatsAppExternalId(creds: WhatsAppCredentials): string {
  return `${creds.phoneNumberId}|${creds.accessToken}|${creds.wabaId}`;
}

export function parseWhatsAppExternalId(externalId: string): WhatsAppCredentials {
  const [phoneNumberId = "", accessToken = "", wabaId = ""] = externalId.split("|");
  return { phoneNumberId, accessToken, wabaId };
}

export const whatsappChannelProvider: ChannelProvider = {
  channel: "whatsapp",
  displayName: "WhatsApp",
  policy: { ...META_POLICY, marketingOptIn: true },
  connect: {
    kind: "whatsapp_signup",
    steps: [
      "Entra a business.facebook.com, en Configuración, Cuentas, Cuentas de WhatsApp.",
      "Copia el identificador de la cuenta y el del número de teléfono (Administrador de WhatsApp, Configuración de la API).",
      "Genera un token permanente en Usuarios del sistema con los permisos whatsapp_business_messaging y whatsapp_business_management.",
    ],
    fields: [
      { key: "phoneNumberId", label: "Identificador del número (Phone Number ID)" },
      { key: "wabaId", label: "Identificador de la cuenta (WABA ID)" },
      { key: "accessToken", label: "Token permanente", secret: true },
    ],
    async prepare({ phoneNumberId = "", wabaId = "", accessToken = "" }) {
      const creds = { phoneNumberId: phoneNumberId.trim(), wabaId: wabaId.trim(), accessToken: accessToken.trim() };
      if (!/^\d+$/.test(creds.phoneNumberId) || !/^\d+$/.test(creds.wabaId) || !creds.accessToken || creds.accessToken.includes("|")) {
        throw new ConnectionError("Revisa los datos: los dos identificadores son solo números y el token no lleva espacios");
      }
      const phone = await getPhoneNumber(creds.phoneNumberId, creds.accessToken);
      return { externalId: buildWhatsAppExternalId(creds), routeKey: creds.phoneNumberId, label: phoneLabel(phone) };
    },
  },
  sendMessage(externalId, chatId, text) {
    const { phoneNumberId, accessToken } = parseWhatsAppExternalId(externalId);
    return sendWhatsAppMessage(phoneNumberId, accessToken, chatId, text);
  },
  sendButtons(externalId, chatId, text, buttons) {
    const { phoneNumberId, accessToken } = parseWhatsAppExternalId(externalId);
    return sendWhatsAppButtons(phoneNumberId, accessToken, chatId, text, buttons);
  },
  sendTemplate(externalId, chatId, template) {
    const { phoneNumberId, accessToken } = parseWhatsAppExternalId(externalId);
    return sendWhatsAppTemplate(phoneNumberId, accessToken, chatId, template);
  },
  async sendPhoto(externalId, chatId, photoUrl, caption) {
    const { phoneNumberId, accessToken } = parseWhatsAppExternalId(externalId);
    await sendWhatsAppPhoto(phoneNumberId, accessToken, chatId, photoUrl, caption);
  },
  async registerWebhook(origin, externalId, webhookSecret): Promise<WebhookRegistrationResult> {
    const { phoneNumberId, accessToken, wabaId } = parseWhatsAppExternalId(externalId);
    const kapsoKey = kapsoKeyOf(accessToken);
    if (kapsoKey) return registerKapsoWebhook(kapsoKey, phoneNumberId, `${origin}/webhook/kapso`, webhookSecret);
    if (!wabaId) return { ok: false, error: "Falta el WABA ID" };
    return subscribeWabaToApp(wabaId, accessToken);
  },
  async unregisterWebhook(externalId) {
    const { phoneNumberId, accessToken, wabaId } = parseWhatsAppExternalId(externalId);
    const kapsoKey = kapsoKeyOf(accessToken);
    // Kapso cobra por número conectado: al desconectar se libera.
    if (kapsoKey) return void (await deleteKapsoNumber(kapsoKey, phoneNumberId));
    await unsubscribeWaba(wabaId, accessToken);
  },
  checkStatus(externalId) {
    const { phoneNumberId, accessToken } = parseWhatsAppExternalId(externalId);
    return checkWhatsAppStatus(phoneNumberId, accessToken);
  },
  fetchMedia(externalId, ref) {
    const { phoneNumberId, accessToken } = parseWhatsAppExternalId(externalId);
    return fetchWhatsAppMedia(phoneNumberId, accessToken, ref);
  },
};
