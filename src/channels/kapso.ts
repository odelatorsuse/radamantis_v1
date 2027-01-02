import { graph, GraphError, KAPSO_TOKEN_PREFIX } from "./graph";
import type { WebhookRegistrationResult } from "./provider";
import type { PhoneNumber } from "./whatsappApi";

// Kapso conecta el número de cada negocio con su propia app de Meta. Aquí
// está lo que no es igual que en Meta: clientes, enlaces de conexión, números
// y avisos. Enviar, plantillas y archivos pasan por graph() como siempre.
// Documentación: https://docs.kapso.ai/llms.txt

const PLATFORM_URL = "https://api.kapso.ai/platform/v1";

// Lo que se guarda en channel_bindings en lugar de un token. La llave es de
// toda la plataforma: vive en platform_settings y se pone al leer el canal.
export const KAPSO_MARK = "kapso";
export const kapsoToken = (apiKey: string): string => `${KAPSO_TOKEN_PREFIX}${apiKey}`;
export const fillKapsoKey = (externalId: string, apiKey: string): string => externalId.replace(`|${KAPSO_MARK}|`, () => `|${kapsoToken(apiKey)}|`);
export const usesKapso = (externalId: string): boolean => externalId.includes(`|${KAPSO_MARK}|`) || externalId.includes(`|${KAPSO_TOKEN_PREFIX}`);

async function kapso<T>(apiKey: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${PLATFORM_URL}${path}`, {
    method: init.method ?? "GET",
    headers: { "X-API-Key": apiKey, ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: unknown }) | null;
  if (!res.ok) {
    const detail = typeof data?.error === "string" ? data.error : `respondió ${res.status}`;
    throw new GraphError(res.status === 401 ? "Kapso no aceptó la llave. Revísala en Plataforma" : `Kapso: ${detail}`, undefined, res.status);
  }
  return data as T;
}

export const checkKapsoKey = (apiKey: string): Promise<unknown> => kapso(apiKey, "/customers?per_page=1");

const findCustomer = async (apiKey: string, tenantId: string): Promise<string | null> =>
  (await kapso<{ data: { id: string; external_customer_id?: string | null }[] }>(apiKey, `/customers?external_customer_id=${encodeURIComponent(tenantId)}`)).data.find(
    (c) => c.external_customer_id === tenantId,
  )?.id ?? null;

export interface KapsoNumber extends PhoneNumber {
  phone_number_id: string;
  business_account_id: string;
  display_phone_number_normalized?: string;
}

// Los números que este negocio ya conectó, del más reciente al más viejo.
export async function listKapsoNumbers(apiKey: string, tenantId: string): Promise<KapsoNumber[]> {
  const customerId = await findCustomer(apiKey, tenantId);
  if (!customerId) return [];
  return (await kapso<{ data: KapsoNumber[] }>(apiKey, `/whatsapp/phone_numbers?customer_id=${encodeURIComponent(customerId)}`)).data;
}

export const getKapsoNumber = async (apiKey: string, phoneNumberId: string): Promise<PhoneNumber> =>
  (await kapso<{ data: PhoneNumber }>(apiKey, `/whatsapp/phone_numbers/${encodeURIComponent(phoneNumberId)}`)).data;

export const deleteKapsoNumber = (apiKey: string, phoneNumberId: string): Promise<unknown> =>
  kapso(apiKey, `/whatsapp/phone_numbers/${encodeURIComponent(phoneNumberId)}`, { method: "DELETE" });

// Página donde el dueño conecta el número que ya usa en WhatsApp Business.
// Con brokenNumberId renueva el permiso de ese mismo número.
export async function createKapsoSetupLink(apiKey: string, tenant: { id: string; name: string }, returnUrl: string, brokenNumberId?: string): Promise<string> {
  const customerId =
    (await findCustomer(apiKey, tenant.id)) ??
    (await kapso<{ data: { id: string } }>(apiKey, "/customers", { method: "POST", body: { customer: { name: tenant.name, external_customer_id: tenant.id } } })).data.id;
  const broken = brokenNumberId ? (await listKapsoNumbers(apiKey, tenant.id)).find((n) => n.phone_number_id === brokenNumberId) : undefined;
  const { data } = await kapso<{ data: { url: string } }>(apiKey, `/customers/${encodeURIComponent(customerId)}/setup_links`, {
    method: "POST",
    body: {
      setup_link: {
        success_redirect_url: returnUrl,
        failure_redirect_url: returnUrl,
        language: "es",
        // Al renovar, Kapso exige el tipo que el número ya tenía.
        ...(broken?.display_phone_number_normalized ? { reconnect_phone_number: `+${broken.display_phone_number_normalized}` } : { allowed_connection_types: ["coexistence"] }),
      },
    },
  });
  return data.url;
}

// Kapso reenvía los avisos de Meta sin cambiarlos y admite un destino por
// número: si ya hay uno, se actualiza.
export async function registerKapsoWebhook(apiKey: string, phoneNumberId: string, url: string, secret: string): Promise<WebhookRegistrationResult> {
  const base = `/whatsapp/phone_numbers/${encodeURIComponent(phoneNumberId)}/webhooks`;
  const body = { whatsapp_webhook: { kind: "meta", url, secret_key: secret, active: true } };
  try {
    const { data } = await kapso<{ data: { id: string }[] }>(apiKey, `${base}?kind=meta`);
    if (data[0]) await kapso(apiKey, `${base}/${encodeURIComponent(data[0].id)}`, { method: "PATCH", body });
    else await kapso(apiKey, base, { method: "POST", body });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

// El archivo se baja de una dirección temporal que ya trae su permiso.
export async function kapsoMediaUrl(token: string, phoneNumberId: string, mediaId: string): Promise<{ url: string; mimeType?: string }> {
  const media = await graph<{ download_url?: string; mime_type?: string }>(`/${encodeURIComponent(mediaId)}?phone_number_id=${encodeURIComponent(phoneNumberId)}`, token);
  if (!media.download_url) throw new Error("Kapso no dio la dirección del archivo");
  return { url: media.download_url, mimeType: media.mime_type };
}

export async function verifyKapsoSignature(secret: string, rawBody: string, signature: string | undefined): Promise<boolean> {
  if (!secret || !signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const bytes = Uint8Array.from(signature.match(/../g)!, (b) => parseInt(b, 16));
  return crypto.subtle.verify("HMAC", key, bytes, enc.encode(rawBody));
}

