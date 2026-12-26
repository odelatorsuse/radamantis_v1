import { createSignedToken, verifySignedToken } from "../session";
import { createSessionToken } from "../client/session";
import { getTenantUserByEmail } from "../client/repository";
import { createAdminSessionToken, type AdminRole } from "./session";
import { getAdminUserByEmail } from "./team";

// Toda persona entra con Google: el panel /admin y la consola /console.
// No hay contraseñas. Reusa la app OAuth de Google que ya conecta
// calendarios y su misma URL de regreso (/oauth/google/callback): el `state`
// dice si es un inicio de sesión o una conexión de calendario, así no hay
// que registrar nada nuevo en Google Cloud.
//
// Quién entra a /admin:
// - ADMIN_OWNER_EMAIL (secreto del Worker, nunca en el repositorio): el
//   dueño, siempre con rol admin.
// - Quien esté en admin_users (pestaña Equipo), con el rol que tenga ahí.
// Nadie más, aunque tenga cuenta de Google.
// A /console entra quien esté en tenant_users con ese correo (lo agrega el
// equipo en /admin → cliente → Acceso a la consola), solo a su negocio.

export type LoginTarget = "admin" | "console";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const LOGIN_STATE_TTL_MS = 10 * 60_000;
const loginSecret = (secret: string) => `${secret}:admin-google-login`;

export function createLoginState(secret: string, target: LoginTarget): Promise<string> {
  return createSignedToken(loginSecret(secret), { purpose: "login", target, exp: Date.now() + LOGIN_STATE_TTL_MS });
}

// null si el state no es de inicio de sesión (p. ej. es de calendario).
export async function readLoginState(secret: string, state: string): Promise<LoginTarget | null> {
  try {
    const payload = await verifySignedToken<{ purpose?: string; target?: string; exp: number }>(loginSecret(secret), state);
    if (payload?.purpose !== "login") return null;
    return payload.target === "admin" || payload.target === "console" ? payload.target : null;
  } catch {
    return null; // base64 inválido
  }
}

export function buildGoogleLoginUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email",
    prompt: "select_account",
    state,
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const part = jwt.split(".")[1];
  if (!part) return null;
  try {
    const padded = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(part.length + ((4 - (part.length % 4)) % 4), "=");
    const bytes = Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// El id_token llega directo del endpoint de tokens de Google por TLS, a
// cambio de nuestro client_secret, así que OpenID Connect permite confiar en
// él sin verificar su firma (Core 1.0 §3.1.3.7). Igual se revisan emisor,
// audiencia, vencimiento y que Google haya verificado el correo.
export async function exchangeCodeForVerifiedEmail(
  clientId: string,
  clientSecret: string,
  redirectUri: string,
  code: string,
): Promise<string> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }).toString(),
  });
  const data = (await res.json()) as { id_token?: string; error?: string; error_description?: string };
  if (!res.ok || !data.id_token) {
    throw new Error(`Google no confirmó la cuenta: ${data.error_description ?? data.error ?? res.status}`);
  }
  const claims = decodeJwtPayload(data.id_token);
  const issuerOk = claims?.iss === "https://accounts.google.com" || claims?.iss === "accounts.google.com";
  const audienceOk = claims?.aud === clientId;
  const fresh = typeof claims?.exp === "number" && claims.exp * 1000 > Date.now();
  if (!claims || !issuerOk || !audienceOk || !fresh) throw new Error("La respuesta de Google no es válida.");
  if (claims.email_verified !== true || typeof claims.email !== "string") {
    throw new Error("Google no tiene verificado el correo de esta cuenta.");
  }
  return claims.email.toLowerCase();
}

export async function resolveAdminAccess(
  db: D1Database,
  ownerEmail: string | undefined,
  email: string,
): Promise<{ userId: number; role: AdminRole } | null> {
  const normalized = email.trim().toLowerCase();
  if (ownerEmail && ownerEmail.trim().toLowerCase() === normalized) return { userId: 0, role: "admin" };
  const member = await getAdminUserByEmail(db, normalized);
  return member ? { userId: member.id, role: member.role } : null;
}

interface LoginEnv {
  DB: D1Database;
  ADMIN_SESSION_SECRET: string;
  CLIENT_SESSION_SECRET: string;
  ADMIN_OWNER_EMAIL?: string;
  GOOGLE_OAUTH_CLIENT_ID: string;
  GOOGLE_OAUTH_CLIENT_SECRET: string;
}

const NO_ACCESS = (email: string) => `La cuenta ${email} no tiene acceso. Pide que la agreguen con ese mismo correo.`;

// Devuelve a dónde mandar el navegador. La sesión viaja en el fragmento
// (#...), que el navegador nunca envía al servidor ni deja en registros.
export async function completeGoogleLogin(env: LoginEnv, target: LoginTarget, origin: string, code: string): Promise<string> {
  const page = target === "admin" ? "/admin" : "/console";
  const fail = (message: string) => `${page}#loginError=${encodeURIComponent(message)}`;
  let email: string;
  try {
    email = await exchangeCodeForVerifiedEmail(env.GOOGLE_OAUTH_CLIENT_ID, env.GOOGLE_OAUTH_CLIENT_SECRET, `${origin}/oauth/google/callback`, code);
  } catch (err) {
    return fail((err as Error).message);
  }

  if (target === "console") {
    const user = await getTenantUserByEmail(env.DB, email);
    if (!user) return fail(NO_ACCESS(email));
    const token = await createSessionToken(env.CLIENT_SESSION_SECRET, user.tenantId, user.id);
    return `/console#session=${encodeURIComponent(token)}&tenant=${encodeURIComponent(user.tenantId)}`;
  }

  const access = await resolveAdminAccess(env.DB, env.ADMIN_OWNER_EMAIL, email);
  if (!access) return fail(NO_ACCESS(email));
  const token = await createAdminSessionToken(env.ADMIN_SESSION_SECRET, access.userId, email, access.role);
  return `/admin#session=${encodeURIComponent(token)}&role=${access.role}`;
}

export function cancelledLoginLocation(target: LoginTarget): string {
  return `${target === "admin" ? "/admin" : "/console"}#loginError=${encodeURIComponent("Cancelaste el inicio de sesión con Google.")}`;
}
