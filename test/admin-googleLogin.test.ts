import { afterEach, describe, expect, it, vi } from "vitest";
import { completeGoogleLogin, createLoginState, readLoginState, resolveAdminAccess } from "../src/admin/googleLogin";
import { verifyAdminSessionToken } from "../src/admin/session";
import { verifySessionToken } from "../src/client/session";
import { createOAuthState } from "../src/session";

const SECRET = "secreto-de-prueba";
const OWNER = "duena@ejemplo.com";

function b64url(obj: unknown): string {
  return btoa(JSON.stringify(obj)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function idToken(claims: Record<string, unknown>): string {
  return `${b64url({ alg: "RS256" })}.${b64url(claims)}.firma`;
}

function mockGoogle(claims: Record<string, unknown>) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ id_token: idToken(claims) }), { status: 200 })));
}

function dbWith(member: Record<string, unknown> | null): D1Database {
  const first = vi.fn().mockResolvedValue(member ? { ...member, password_hash: "" } : null);
  return { prepare: vi.fn().mockReturnValue({ bind: vi.fn().mockReturnValue({ first }) }) } as unknown as D1Database;
}

const validClaims = (email: string) => ({
  iss: "https://accounts.google.com",
  aud: "cid",
  exp: Math.floor(Date.now() / 1000) + 300,
  email,
  email_verified: true,
});

function env(db: D1Database) {
  return { DB: db, ADMIN_SESSION_SECRET: SECRET, CLIENT_SESSION_SECRET: "client-secret", ADMIN_OWNER_EMAIL: OWNER, GOOGLE_OAUTH_CLIENT_ID: "cid", GOOGLE_OAUTH_CLIENT_SECRET: "csecret" };
}

function hashParams(location: string) {
  return new URLSearchParams(location.split("#")[1]);
}

afterEach(() => vi.unstubAllGlobals());

describe("state de inicio de sesión", () => {
  it("reconoce su propio state y no confunde el de calendario", async () => {
    expect(await readLoginState(SECRET, await createLoginState(SECRET, "admin"))).toBe("admin");
    expect(await readLoginState(SECRET, await createLoginState(SECRET, "console"))).toBe("console");
    expect(await readLoginState(SECRET, await createOAuthState(SECRET, "vet-ch"))).toBeNull();
    expect(await readLoginState("otro", await createLoginState(SECRET, "admin"))).toBeNull();
    expect(await readLoginState(SECRET, "basura")).toBeNull();
  });
});

describe("resolveAdminAccess", () => {
  it("el dueño siempre es admin, sin importar mayúsculas", async () => {
    expect(await resolveAdminAccess(dbWith(null), OWNER, "Duena@Ejemplo.com")).toEqual({ userId: 0, role: "admin" });
  });

  it("un miembro del equipo entra con su rol", async () => {
    expect(await resolveAdminAccess(dbWith({ id: 7, email: "op@x.com", role: "operador" }), OWNER, "op@x.com")).toEqual({ userId: 7, role: "operador" });
  });

  it("nadie más entra, ni sin dueño configurado", async () => {
    expect(await resolveAdminAccess(dbWith(null), OWNER, "extrano@x.com")).toBeNull();
    expect(await resolveAdminAccess(dbWith(null), undefined, OWNER)).toBeNull();
  });
});

describe("completeGoogleLogin", () => {
  it("el dueño recibe una sesión admin válida en el fragmento", async () => {
    mockGoogle(validClaims(OWNER));
    const location = await completeGoogleLogin(env(dbWith(null)), "admin", "https://panel.test", "code");
    expect(location.startsWith("/admin#")).toBe(true);
    const params = hashParams(location);
    expect(params.get("role")).toBe("admin");
    const session = await verifyAdminSessionToken(SECRET, params.get("session")!);
    expect(session?.email).toBe(OWNER);
    expect(session?.role).toBe("admin");
  });

  it("rechaza una cuenta sin acceso", async () => {
    mockGoogle(validClaims("extrano@x.com"));
    const params = hashParams(await completeGoogleLogin(env(dbWith(null)), "admin", "https://panel.test", "code"));
    expect(params.get("session")).toBeNull();
    expect(params.get("loginError")).toContain("no tiene acceso");
  });

  it("rechaza correo sin verificar, otra audiencia o token vencido", async () => {
    for (const claims of [
      { ...validClaims(OWNER), email_verified: false },
      { ...validClaims(OWNER), aud: "otra-app" },
      { ...validClaims(OWNER), exp: Math.floor(Date.now() / 1000) - 10 },
      { ...validClaims(OWNER), iss: "https://malo.test" },
    ]) {
      mockGoogle(claims);
      const params = hashParams(await completeGoogleLogin(env(dbWith(null)), "admin", "https://panel.test", "code"));
      expect(params.get("session")).toBeNull();
      expect(params.get("loginError")).toBeTruthy();
    }
  });

  it("manda la URL de regreso correcta a Google", async () => {
    mockGoogle(validClaims(OWNER));
    await completeGoogleLogin(env(dbWith(null)), "admin", "https://panel.test", "code");
    const body = String((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(new URLSearchParams(body).get("redirect_uri")).toBe("https://panel.test/oauth/google/callback");
  });
});

describe("completeGoogleLogin a /console", () => {
  it("el dueño de un negocio recibe una sesión de SU tenant", async () => {
    mockGoogle(validClaims("dueno@vet.com"));
    const db = dbWith({ id: 3, tenant_id: "vet-ch", email: "dueno@vet.com" });
    const location = await completeGoogleLogin(env(db), "console", "https://panel.test", "code");
    expect(location.startsWith("/console#")).toBe(true);
    const params = hashParams(location);
    expect(params.get("tenant")).toBe("vet-ch");
    const session = await verifySessionToken("client-secret", params.get("session")!);
    expect(session?.tenantId).toBe("vet-ch");
    expect(session?.userId).toBe(3);
  });

  it("un correo sin acceso vuelve a /console con el aviso", async () => {
    mockGoogle(validClaims("extrano@x.com"));
    const location = await completeGoogleLogin(env(dbWith(null)), "console", "https://panel.test", "code");
    expect(location.startsWith("/console#loginError=")).toBe(true);
  });

  it("el dueño de la plataforma no entra a /console si no está dado de alta ahí", async () => {
    mockGoogle(validClaims(OWNER));
    const location = await completeGoogleLogin(env(dbWith(null)), "console", "https://panel.test", "code");
    expect(hashParams(location).get("session")).toBeNull();
  });
});
