import { ConnectionError, type ChannelProvider, type ChannelStatus, type SendReceipt } from "./provider";

// WhatsApp por QR (prueba): la línea vive en un gateway propio con Baileys
// (carpeta gateway/), que se empareja como "dispositivo vinculado". NO es una
// vía oficial de Meta: va contra sus términos y el número puede ser bloqueado.
// Por eso el canal tiene las mismas reglas que la API oficial (texto libre
// solo 24 h después del último mensaje del cliente, promociones solo con
// permiso) y no manda plantillas: nunca inicia conversaciones en frío.
//
// external_id = "<sessionId>|<url del gateway>|<llave>". La llave y la
// dirección son de toda la plataforma (tabla whatsapp_qr_gateway); se copian
// aquí porque sendMessage no tiene acceso a la base, y se reescriben en todas
// las filas cuando cambian (ver src/whatsappQr.ts).
export const QR_CHANNEL = "whatsapp_qr";

export interface QrGatewayRef {
  sessionId: string;
  url: string;
  apiKey: string;
}

export const buildQrExternalId = ({ sessionId, url, apiKey }: QrGatewayRef): string => `${sessionId}|${url}|${apiKey}`;

export function parseQrExternalId(externalId: string): QrGatewayRef {
  const [sessionId = "", url = "", apiKey = ""] = externalId.split("|");
  return { sessionId, url, apiKey };
}

export class QrGatewayError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface QrSessionView {
  status: "connecting" | "qr" | "connected" | "disconnected" | "logged_out";
  qr: string | null;
  phoneNumber: string | null;
}

export async function callGateway<T>(ref: Pick<QrGatewayRef, "url" | "apiKey">, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  if (!ref.url) throw new QrGatewayError("El gateway de WhatsApp por QR no está en línea", 503);
  let res: Response;
  try {
    res = await fetch(`${ref.url}${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${ref.apiKey}`, ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(80_000),
    });
  } catch {
    throw new QrGatewayError("No hubo respuesta del gateway de WhatsApp por QR. ¿Está encendida la computadora que lo corre?", 503);
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new QrGatewayError(data?.error ?? gatewayStatusMessage(res.status), res.status);
  return data as T;
}

// 502-504 y 530 los pone Cloudflare cuando el túnel no llega a la
// computadora del gateway: casi siempre está apagada, dormida o sin Docker.
export function gatewayStatusMessage(status: number): string {
  if (status === 530 || (status >= 502 && status <= 504)) {
    return "No se pudo llegar al gateway de WhatsApp por QR. Revisa que la computadora que lo corre esté encendida, despierta y con Docker abierto; al volver se conecta solo en un minuto.";
  }
  return `El gateway respondió ${status}`;
}

const session = (sessionId: string) => `/sessions/${encodeURIComponent(sessionId)}`;

export function phoneLabelFromDigits(digits: string | null): string | null {
  return digits ? `+${digits}` : null;
}

export const whatsappQrChannelProvider: ChannelProvider = {
  channel: QR_CHANNEL,
  displayName: "WhatsApp por QR (prueba)",
  policy: { windowHours: 24, marketingOptIn: true },
  connect: {
    kind: "qr",
    steps: ["Se conecta escaneando un código QR desde el panel de tu proveedor."],
    fields: [],
    async prepare() {
      throw new ConnectionError("Este canal se conecta escaneando el QR desde /admin");
    },
  },
  async sendMessage(externalId, chatId, text): Promise<SendReceipt> {
    const ref = parseQrExternalId(externalId);
    const sent = await callGateway<{ providerMessageId?: string }>(ref, `${session(ref.sessionId)}/messages`, { method: "POST", body: { to: chatId, text } });
    return { id: sent.providerMessageId || undefined };
  },
  async sendPhoto(externalId, chatId, photoUrl, caption) {
    const ref = parseQrExternalId(externalId);
    const res = await fetch(photoUrl, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`No se pudo descargar la foto (${res.status})`);
    const contentType = (res.headers.get("Content-Type") ?? "image/jpeg").split(";")[0].trim();
    const data = await res.arrayBuffer();
    if (data.byteLength > 5 * 1024 * 1024) throw new Error("La foto pesa más de 5 MB");
    await callGateway(ref, `${session(ref.sessionId)}/media`, { method: "POST", body: { to: chatId, caption, contentType, dataBase64: toBase64(data) } });
  },
  async unregisterWebhook(externalId) {
    const ref = parseQrExternalId(externalId);
    await callGateway(ref, session(ref.sessionId), { method: "DELETE" });
  },
  async checkStatus(externalId): Promise<ChannelStatus> {
    const ref = parseQrExternalId(externalId);
    try {
      const view = await callGateway<QrSessionView>(ref, session(ref.sessionId));
      const label = phoneLabelFromDigits(view.phoneNumber) ?? undefined;
      if (view.status === "connected") return { ok: true, label, details: ["Conexión no oficial por QR (prueba)"] };
      return { ok: false, label, details: [], problem: view.status === "logged_out" ? "Se cerró la sesión en el teléfono. Vuelve a escanear el QR" : "La línea está desconectada" };
    } catch (err) {
      return { ok: false, details: [], problem: (err as Error).message };
    }
  },
};

export function toBase64(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
