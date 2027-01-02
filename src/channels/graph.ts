// Una sola versión de la Graph API para todo lo de Meta. v21.0 deja de
// funcionar el 21 de enero de 2027; v25.0 está disponible hasta julio de 2028.
export const GRAPH_API_VERSION = "v25.0";
export const GRAPH_URL = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

// Un número conectado por Kapso usa las mismas rutas de Meta, pero en su
// dirección (solo v24.0) y con su llave. El prefijo del token lo distingue.
const KAPSO_GRAPH_URL = "https://api.kapso.ai/meta/whatsapp/v24.0";
export const KAPSO_TOKEN_PREFIX = "kapso:";
export const kapsoKeyOf = (token: string | null): string | null => (token?.startsWith(KAPSO_TOKEN_PREFIX) ? token.slice(KAPSO_TOKEN_PREFIX.length) : null);

// Errores que el dueño del negocio sí puede resolver, en su idioma. El resto
// se muestra con el mensaje original de Meta.
const ERROR_TEXT: Record<number, string> = {
  190: "WhatsApp perdió el permiso para usar tu cuenta. Vuelve a conectarla en Canales",
  368: "Meta suspendió temporalmente tu cuenta por incumplir sus políticas",
  130429: "Se alcanzó el límite de mensajes por segundo de tu número",
  130472: "WhatsApp no entregó esta promoción porque la persona está en un grupo de prueba de Meta",
  130497: "Meta no permite que tu cuenta escriba a personas de ese país",
  131026: "Ese número no puede recibir el mensaje: no tiene WhatsApp o no lo ha actualizado",
  131031: "Meta bloqueó tu cuenta de WhatsApp. Revísala en el Administrador de WhatsApp",
  131042: "Falta un método de pago válido en tu cuenta de WhatsApp",
  131047: "Pasaron más de 24 h desde su último mensaje y no hay plantilla aprobada",
  131048: "WhatsApp limitó tu número porque varias personas bloquearon o reportaron tus mensajes",
  131049: "WhatsApp limitó las promociones que recibe esta persona. Espera al menos 24 h",
  131050: "Pidió en WhatsApp no recibir promociones de tu negocio",
  132001: "La plantilla no existe o todavía no está aprobada",
  132015: "WhatsApp pausó la plantilla por baja calidad",
  132016: "WhatsApp desactivó la plantilla por baja calidad",
  133005: "El PIN de verificación en dos pasos no coincide",
  133006: "El número todavía no está verificado",
  133010: "El número no está registrado en la API de WhatsApp",
};

// Errores que detienen al canal completo, no a un solo mensaje.
export const ACCOUNT_ERRORS = new Set([190, 368, 131031, 131042, 133010]);
export const OPTED_OUT_ERROR = 131050;

export const graphErrorText = (code: number | undefined, fallback: string): string => (code !== undefined && ERROR_TEXT[code]) || fallback;

export class GraphError extends Error {
  constructor(
    message: string,
    readonly code: number | undefined,
    readonly httpStatus: number,
  ) {
    super(message);
  }
}

interface GraphErrorBody {
  // Los errores propios de Kapso son un texto; los de Meta, un objeto.
  error?: string | { message?: string; code?: number; error_user_msg?: string; error_data?: { details?: string } };
}

// token va siempre en el encabezado, nunca en la URL.
export async function graph<T>(path: string, token: string | null, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const kapsoKey = kapsoKeyOf(token);
  const res = await fetch(`${kapsoKey ? KAPSO_GRAPH_URL : GRAPH_URL}${path}`, {
    method: init.method ?? "GET",
    headers: {
      ...(kapsoKey ? { "X-API-Key": kapsoKey } : token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const data = (await res.json().catch(() => null)) as (T & GraphErrorBody) | null;
  if (!res.ok || !data || data.error) {
    const err: Exclude<GraphErrorBody["error"], string> = typeof data?.error === "string" ? { message: data.error } : data?.error;
    const detail = err?.error_user_msg ?? err?.error_data?.details ?? err?.message ?? `Meta respondió ${res.status}`;
    throw new GraphError(graphErrorText(err?.code, detail), err?.code, res.status);
  }
  return data;
}
