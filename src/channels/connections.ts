import { getPlatformSettings, whatsappRoute } from "../platformSettings";
import { getChannelExternalId } from "../tenants";
import { createKapsoSetupLink, fillKapsoKey, KAPSO_MARK, listKapsoNumbers } from "./kapso";
import { getChannelProvider, listSupportedChannels } from "./registry";
import { ConnectionError, type ChannelField, type PreparedConnection } from "./provider";
import { buildWhatsAppExternalId, parseWhatsAppExternalId } from "./whatsapp";
import { exchangeSignupCode, listAuthorizedWabas, listPhoneNumbers, phoneLabel, registerPhoneNumber, requestAppSync, requestPermanentSignupToken } from "./whatsappApi";
import type { ConnectedPage } from "./metaOauth";

// Alta y baja de canales por el propio negocio. El tenantId viene siempre de
// la sesión o de un state firmado.

interface BindingRow {
  channel: string;
  external_id: string;
  route_key: string | null;
  label: string | null;
  last_error: string | null;
  created_at: string;
}

export interface ChannelCard {
  channel: string;
  displayName: string;
  connected: boolean;
  label: string | null;
  problem: string | null;
  connectedAt: string | null;
  kind: string;
  // false = falta que el operador configure la App de Meta en Plataforma.
  available: boolean;
  steps: string[];
  fields: ChannelField[];
}

export async function listChannelCards(db: D1Database, tenantId: string): Promise<ChannelCard[]> {
  const [{ results }, platform] = await Promise.all([
    db.prepare("SELECT channel, external_id, route_key, label, last_error, created_at FROM channel_bindings WHERE tenant_id = ?").bind(tenantId).all<BindingRow>(),
    getPlatformSettings(db),
  ]);
  const metaReady = Boolean(platform.metaAppId && platform.metaAppSecret);
  const whatsappReady = whatsappRoute(platform) !== null;
  return listSupportedChannels().flatMap((p) => {
    const row = results.find((r) => r.channel === p.channel);
    // La prueba por QR solo aparece en la consola cuando ya está conectada.
    if (p.connect.kind === "qr" && !row) return [];
    const { kind, steps, fields } = p.connect;
    return {
      channel: p.channel,
      displayName: p.displayName,
      connected: row !== undefined,
      label: row?.label ?? null,
      problem: row?.last_error ?? null,
      connectedAt: row?.created_at ?? null,
      kind,
      available: kind === "fields" || (kind === "whatsapp_signup" ? whatsappReady : kind !== "qr" && metaReady),
      steps,
      fields,
    };
  });
}

export async function saveConnection(
  db: D1Database,
  tenantId: string,
  channel: string,
  conn: PreparedConnection & { problem?: string | null; pin?: string | null },
): Promise<void> {
  const taken = await db
    .prepare("SELECT 1 FROM channel_bindings WHERE channel = ? AND tenant_id <> ? AND (external_id = ? OR (route_key IS NOT NULL AND route_key = ?))")
    .bind(channel, tenantId, conn.externalId, conn.routeKey ?? null)
    .first();
  if (taken) throw new ConnectionError("Esa cuenta ya está conectada a otro negocio. Desconéctala allá primero");
  await db.batch([
    db.prepare("DELETE FROM channel_bindings WHERE tenant_id = ? AND channel = ?").bind(tenantId, channel),
    db
      .prepare("INSERT INTO channel_bindings (channel, external_id, tenant_id, route_key, label, last_error, pin) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(channel, conn.externalId, tenantId, conn.routeKey ?? null, conn.label, conn.problem ?? null, conn.pin ?? null),
  ]);
}

export async function setConnectionProblem(db: D1Database, tenantId: string, channel: string, problem: string | null): Promise<void> {
  await db.prepare("UPDATE channel_bindings SET last_error = ? WHERE tenant_id = ? AND channel = ? AND last_error IS NOT ?").bind(problem, tenantId, channel, problem).run();
}

async function subscribe(db: D1Database, tenantId: string, channel: string, externalId: string, origin: string, webhookSecret: string): Promise<string | null> {
  const result = await getChannelProvider(channel)?.registerWebhook?.(origin, externalId, webhookSecret);
  if (!result || result.ok) return null;
  const problem = `La cuenta quedó guardada, pero no recibirá mensajes: ${result.error}`;
  await setConnectionProblem(db, tenantId, channel, problem);
  return problem;
}

export interface ConnectOutcome {
  label: string | null;
  problem: string | null;
  // El número ya tenía verificación en dos pasos: falta que escriban su PIN.
  needsPin?: boolean;
}

export async function connectWithFields(
  db: D1Database,
  tenantId: string,
  channel: string,
  fields: Record<string, string>,
  origin: string,
  webhookSecret: string,
): Promise<ConnectOutcome> {
  const provider = getChannelProvider(channel);
  if (!provider || provider.connect.fields.length === 0) throw new ConnectionError("Ese canal no se conecta de esta forma");
  const conn = await provider.connect.prepare(fields);
  await saveConnection(db, tenantId, channel, conn);
  return { label: conn.label, problem: await subscribe(db, tenantId, channel, conn.externalId, origin, webhookSecret) };
}

export async function disconnect(db: D1Database, tenantId: string, channel: string): Promise<boolean> {
  const externalId = await getChannelExternalId(db, tenantId, channel);
  if (!externalId) return false;
  await db.prepare("DELETE FROM channel_bindings WHERE tenant_id = ? AND channel = ?").bind(tenantId, channel).run();
  try {
    await getChannelProvider(channel)?.unregisterWebhook?.(externalId);
  } catch (err) {
    // Con el token ya revocado no hay nada que avisar al proveedor.
    console.error(`No se pudo avisar a ${channel} de la desconexión:`, err);
  }
  return true;
}

// --- WhatsApp: ventana de registro de Meta -------------------------------

const randomPin = (): string => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");

export interface SignupResult {
  code: string;
  wabaId?: string;
  phoneNumberId?: string;
  // El número sigue en la app de WhatsApp Business del teléfono: ya está
  // registrado y no se debe volver a registrar.
  sharedWithApp?: boolean;
}

export async function connectWhatsAppSignup(db: D1Database, tenantId: string, input: SignupResult, origin: string): Promise<ConnectOutcome> {
  const { metaAppId, metaAppSecret } = await getPlatformSettings(db);
  if (!metaAppId || !metaAppSecret) throw new ConnectionError("Falta configurar la App de Meta. Avísale a tu proveedor");
  const signupToken = await exchangeSignupCode(metaAppId, metaAppSecret, input.code);
  const authorized = await listAuthorizedWabas(metaAppId, metaAppSecret, signupToken);
  const permanentToken = await requestPermanentSignupToken(metaAppSecret, signupToken);
  const accessToken = permanentToken ?? signupToken;
  const wabaId = input.wabaId && authorized.includes(input.wabaId) ? input.wabaId : authorized[0];
  if (!wabaId) throw new ConnectionError("No autorizaste ninguna cuenta de WhatsApp. Inténtalo de nuevo y elige tu cuenta");
  const phones = await listPhoneNumbers(wabaId, accessToken);
  // Al compartir el número con la app, Meta informa la cuenta pero no siempre el número.
  const phone = phones.find((p) => p.id === input.phoneNumberId) ?? phones.find((p) => p.is_on_biz_app) ?? phones[0];
  if (!phone) throw new ConnectionError("Tu cuenta de WhatsApp todavía no tiene un número. Agrégalo y vuelve a conectar");

  // Primero se guarda: el código de Meta solo sirve una vez y lo que sigue se
  // puede reintentar.
  const externalId = buildWhatsAppExternalId({ phoneNumberId: phone.id, accessToken, wabaId });
  const label = phoneLabel(phone);
  await saveConnection(db, tenantId, "whatsapp", { externalId, routeKey: phone.id, label });
  const problem = (await subscribe(db, tenantId, "whatsapp", externalId, origin, "")) ?? (permanentToken ? null : await warnExpiringToken(db, tenantId));
  if (input.sharedWithApp || phone.is_on_biz_app) {
    await requestAppSync(phone.id, accessToken);
    return { label, problem };
  }
  if (phone.platform_type === "CLOUD_API" && phone.status === "CONNECTED") return { label, problem };
  const registration = await registerWhatsAppNumber(db, tenantId, randomPin());
  return { label, ...registration, problem: registration.problem ?? problem };
}

export const EXPIRING_TOKEN_PROBLEM = "Conectado, pero Meta dio un acceso que vence en 60 días. Vuelve a conectar WhatsApp antes de esa fecha";

async function warnExpiringToken(db: D1Database, tenantId: string): Promise<string> {
  await setConnectionProblem(db, tenantId, "whatsapp", EXPIRING_TOKEN_PROBLEM);
  return EXPIRING_TOKEN_PROBLEM;
}

export async function registerWhatsAppNumber(db: D1Database, tenantId: string, pin: string): Promise<{ problem: string | null; needsPin?: boolean }> {
  if (!/^\d{6}$/.test(pin)) throw new ConnectionError("El PIN son 6 números");
  const row = await db.prepare("SELECT external_id FROM channel_bindings WHERE tenant_id = ? AND channel = 'whatsapp'").bind(tenantId).first<{ external_id: string }>();
  if (!row) throw new ConnectionError("Conecta WhatsApp primero");
  const { phoneNumberId, accessToken } = parseWhatsAppExternalId(row.external_id);
  try {
    await registerPhoneNumber(phoneNumberId, accessToken, pin);
  } catch (err) {
    const problem = `Falta activar el número: ${(err as Error).message}`;
    await setConnectionProblem(db, tenantId, "whatsapp", problem);
    return { problem, needsPin: (err as { code?: number }).code === 133005 };
  }
  await db.prepare("UPDATE channel_bindings SET pin = ?, last_error = NULL WHERE tenant_id = ? AND channel = 'whatsapp'").bind(pin, tenantId).run();
  return { problem: null };
}

// --- WhatsApp por Kapso --------------------------------------------------

async function kapsoSettings(db: D1Database): Promise<{ apiKey: string; secret: string }> {
  const { kapsoApiKey, kapsoWebhookSecret } = await getPlatformSettings(db);
  if (!kapsoApiKey || !kapsoWebhookSecret) throw new ConnectionError("Falta configurar la conexión de WhatsApp. Avísale a tu proveedor");
  return { apiKey: kapsoApiKey, secret: kapsoWebhookSecret };
}

export async function startKapsoConnection(db: D1Database, tenant: { id: string; name: string }, returnUrl: string): Promise<string> {
  const { apiKey } = await kapsoSettings(db);
  const row = await db.prepare("SELECT route_key FROM channel_bindings WHERE tenant_id = ? AND channel = 'whatsapp'").bind(tenant.id).first<{ route_key: string | null }>();
  return createKapsoSetupLink(apiKey, tenant, returnUrl, row?.route_key ?? undefined);
}

// Se pregunta a Kapso qué número quedó conectado; lo que traiga la URL de
// regreso no se cree. null = todavía ninguno.
export async function finishKapsoConnection(db: D1Database, tenantId: string, origin: string): Promise<ConnectOutcome | null> {
  const { apiKey, secret } = await kapsoSettings(db);
  const phone = (await listKapsoNumbers(apiKey, tenantId)).find((n) => !n.status || n.status === "CONNECTED");
  if (!phone) return null;
  const externalId = buildWhatsAppExternalId({ phoneNumberId: phone.phone_number_id, accessToken: KAPSO_MARK, wabaId: phone.business_account_id });
  const label = phoneLabel(phone);
  await saveConnection(db, tenantId, "whatsapp", { externalId, routeKey: phone.phone_number_id, label });
  return { label, problem: await subscribe(db, tenantId, "whatsapp", fillKapsoKey(externalId, apiKey), origin, secret) };
}

// --- Facebook e Instagram ------------------------------------------------

export async function connectPage(db: D1Database, tenantId: string, page: ConnectedPage, origin: string): Promise<string> {
  const lines = [`Página «${page.pageName}» conectada a Messenger.`];
  await saveConnection(db, tenantId, "facebook", { externalId: page.pageAccessToken, routeKey: page.pageId, label: page.pageName });
  const problem = await subscribe(db, tenantId, "facebook", page.pageAccessToken, origin, "");
  if (problem) lines.push(problem);
  if (page.instagramBusinessAccountId) {
    const label = page.instagramUsername ? `@${page.instagramUsername}` : page.pageName;
    await saveConnection(db, tenantId, "instagram", { externalId: page.pageAccessToken, routeKey: page.instagramBusinessAccountId, label });
    if (problem) await setConnectionProblem(db, tenantId, "instagram", problem);
    lines.push(`Instagram ${label} también quedó conectado.`);
  } else {
    lines.push("Esa Página no tiene un Instagram profesional vinculado. Vincúlalo en la configuración de la Página y vuelve a conectar.");
  }
  return lines.join(" ");
}

export async function savePendingPages(db: D1Database, tenantId: string, pages: ConnectedPage[]): Promise<string> {
  const id = crypto.randomUUID();
  await db.batch([
    db.prepare("DELETE FROM pending_connections WHERE tenant_id = ? OR created_at < datetime('now', '-15 minutes')").bind(tenantId),
    db.prepare("INSERT INTO pending_connections (id, tenant_id, payload) VALUES (?, ?, ?)").bind(id, tenantId, JSON.stringify(pages)),
  ]);
  return id;
}

export async function takePendingPage(db: D1Database, id: string, pageId: string): Promise<{ tenantId: string; page: ConnectedPage } | null> {
  const row = await db
    .prepare("DELETE FROM pending_connections WHERE id = ? AND created_at >= datetime('now', '-15 minutes') RETURNING tenant_id, payload")
    .bind(id)
    .first<{ tenant_id: string; payload: string }>();
  const page = row && (JSON.parse(row.payload) as ConnectedPage[]).find((p) => p.pageId === pageId);
  return row && page ? { tenantId: row.tenant_id, page } : null;
}
