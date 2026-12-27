import Fastify, { type FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import type { Pool } from "./db.js";
import { logger } from "./log.js";
import { RateLimitedError } from "./rateLimit.js";
import { SESSION_ID, SessionError, type SessionManager } from "./sessions.js";
import { safeEqual } from "./signing.js";

type Manager = Pick<SessionManager, "create" | "view" | "remove" | "sendText" | "sendMedia">;

const MAX_BODY_BYTES = 20 * 1024 * 1024;

export function buildServer(deps: { config: Pick<Config, "apiKey">; pool: Pick<Pool, "query">; sessions: Manager }): FastifyInstance {
  const { config, pool, sessions } = deps;
  const app = Fastify({ logger: false, bodyLimit: MAX_BODY_BYTES });

  // El Bearer se revisa en onRequest, antes de leer el cuerpo.
  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/sessions")) return;
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token || !safeEqual(token, config.apiKey)) return reply.code(401).send({ error: "No autorizado" });
  });

  app.addHook("preHandler", async (req, reply) => {
    const id = (req.params as { id?: string } | undefined)?.id;
    if (id !== undefined && !SESSION_ID.test(id)) return reply.code(400).send({ error: "sessionId inválido" });
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof RateLimitedError) return reply.code(429).send({ error: err.message, retryAfterMs: err.waitMs });
    if (err instanceof SessionError) return reply.code(err.statusCode).send({ error: err.message });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) return reply.code(status).send({ error: (err as Error).message });
    logger.error({ err }, "Error no manejado en una ruta");
    return reply.code(500).send({ error: "Error interno del gateway" });
  });

  app.get("/health", async (_req, reply) => {
    try {
      await pool.query("SELECT 1");
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false, error: "Sin base de datos" });
    }
  });

  app.post<{ Body: { sessionId?: string; webhookUrl?: string; webhookSecret?: string } }>("/sessions", async (req) => {
    const { sessionId = "", webhookUrl = "", webhookSecret = "" } = req.body ?? {};
    if (!SESSION_ID.test(sessionId)) throw new SessionError("sessionId inválido", 400);
    if (!/^https?:\/\//.test(webhookUrl)) throw new SessionError("webhookUrl inválida", 400);
    if (webhookSecret.length < 32) throw new SessionError("webhookSecret debe tener al menos 32 caracteres", 400);
    return sessions.create(sessionId, webhookUrl, webhookSecret);
  });

  app.get<{ Params: { id: string } }>("/sessions/:id", async (req) => {
    const view = await sessions.view(req.params.id);
    if (!view) throw new SessionError("No existe esa sesión", 404);
    return view;
  });

  app.delete<{ Params: { id: string } }>("/sessions/:id", async (req) => {
    const existed = await sessions.remove(req.params.id);
    return { ok: true, existed };
  });

  app.post<{ Params: { id: string }; Body: { to?: string; text?: string } }>("/sessions/:id/messages", async (req) => {
    const { to = "", text = "" } = req.body ?? {};
    const providerMessageId = await sessions.sendText(req.params.id, to, text);
    return { ok: true, providerMessageId };
  });

  app.post<{ Params: { id: string }; Body: { to?: string; caption?: string; fileName?: string; contentType?: string; dataBase64?: string } }>(
    "/sessions/:id/media",
    async (req) => {
      const { to = "", caption, fileName, contentType = "", dataBase64 = "" } = req.body ?? {};
      if (!/^[\w.+-]+\/[\w.+-]+$/.test(contentType)) throw new SessionError("contentType inválido", 400);
      const data = Buffer.from(dataBase64, "base64");
      if (data.length === 0) throw new SessionError("El archivo está vacío", 400);
      const providerMessageId = await sessions.sendMedia(req.params.id, to, { caption, fileName, contentType, data });
      return { ok: true, providerMessageId };
    },
  );

  return app;
}
