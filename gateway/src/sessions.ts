import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  jidDecode,
  normalizeMessageContent,
  type BaileysEventMap,
  type ConnectionState,
  type UserFacingSocketConfig,
  type WAMessage,
  type WASocket,
} from "baileys";
import pg from "pg";
import type { DropAlerts } from "./alerts.js";
import { deleteAuthState, usePostgresAuthState } from "./authState.js";
import type { Pool } from "./db.js";
import { baileysLogger, logger } from "./log.js";
import type { SendLimiter } from "./rateLimit.js";
import { currentVersion, refreshVersion } from "./version.js";
import type { IncomingMessage, WebhookSender } from "./webhooks.js";

// Una sesión de WhatsApp Web por negocio. Reglas que vienen de la
// experiencia (ver gateway/README.md):
// - Cada sesión tiene una "generación". Al detenerla o re-emparejarla sube la
//   generación, y todo lo que pertenecía a la anterior (eventos, reconexiones
//   pendientes) se ignora: una sesión detenida nunca revive.
// - Si el QR vence sin escanearse, la sesión queda "disconnected".
// - Una reconexión que falla se reintenta con espera creciente.
// - Un candado de Postgres por sesión impide que dos procesos manejen la
//   misma línea.

export type SessionStatus = "connecting" | "qr" | "connected" | "disconnected" | "logged_out";

export interface SessionView {
  status: SessionStatus;
  qr: string | null;
  phoneNumber: string | null;
}

export const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const MAX_RECONNECT_MS = 5 * 60_000;
// Estos cierres no se arreglan reconectando: hay que volver a escanear.
const LOGGED_OUT_CODES = new Set<number>([DisconnectReason.loggedOut, DisconnectReason.forbidden, DisconnectReason.multideviceMismatch]);

export class SessionError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
  }
}

export interface SessionLock {
  release(): Promise<void>;
}
export type LockProvider = (sessionId: string) => Promise<SessionLock | null>;

// Candado de Postgres con una conexión propia que vive mientras la sesión esté activa.
export function postgresLocks(databaseUrl: string): LockProvider {
  return async (sessionId) => {
    const client = new pg.Client({ connectionString: databaseUrl });
    client.on("error", (err) => logger.error({ err, sessionId }, "Se perdió la conexión del candado"));
    await client.connect();
    const r = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS ok", [`wa-session:${sessionId}`]);
    if (!r.rows[0]?.ok) {
      await client.end();
      return null;
    }
    return { release: () => client.end().catch(() => undefined) };
  };
}

type SocketFactory = (config: UserFacingSocketConfig) => WASocket;

interface Live {
  generation: number;
  sock: WASocket | null;
  lock: SessionLock | null;
  status: SessionStatus;
  qr: string | null;
  phoneNumber: string | null;
  qrStartedAt: number | null;
  // Desde cuándo se intenta emparejar; acota los reintentos si nunca llega un QR.
  pairingStartedAt: number;
  qrTimer: NodeJS.Timeout | null;
  reconnectTimer: NodeJS.Timeout | null;
  attempts: number;
  webhookUrl: string;
  webhookSecret: string;
}

interface SessionRow {
  id: string;
  webhook_url: string;
  webhook_secret: string;
  status: SessionStatus;
  phone_number: string | null;
  generation: number;
}

export interface SessionManagerOptions {
  pool: Pool;
  webhooks: WebhookSender;
  alerts: DropAlerts;
  limiter: SendLimiter;
  locks: LockProvider;
  qrTimeoutMs: number;
  socketFactory?: SocketFactory;
}

export function toJid(to: string): string {
  const value = to.trim();
  if (value.includes("@")) {
    if (!/^[0-9A-Za-z._:-]+@(s\.whatsapp\.net|lid)$/.test(value)) throw new SessionError("Destinatario inválido", 400);
    return value;
  }
  const digits = value.replace(/[^\d]/g, "");
  if (digits.length < 8 || digits.length > 15) throw new SessionError("Número de destino inválido", 400);
  return `${digits}@s.whatsapp.net`;
}

export function extractText(message: WAMessage["message"]): string {
  const m = normalizeMessageContent(message);
  if (!m) return "";
  return (
    m.conversation ??
    m.extendedTextMessage?.text ??
    m.imageMessage?.caption ??
    m.videoMessage?.caption ??
    m.documentMessage?.caption ??
    m.buttonsResponseMessage?.selectedDisplayText ??
    m.listResponseMessage?.title ??
    m.templateButtonReplyMessage?.selectedDisplayText ??
    ""
  ).trim();
}

const statusCodeOf = (update: Partial<ConnectionState>): number | undefined =>
  (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;

export class SessionManager {
  private readonly live = new Map<string, Live>();
  private readonly factory: SocketFactory;

  constructor(private readonly opts: SessionManagerOptions) {
    this.factory = opts.socketFactory ?? makeWASocket;
  }

  // Crea o reinicia la sesión y empieza el emparejamiento desde cero.
  async create(sessionId: string, webhookUrl: string, webhookSecret: string): Promise<SessionView> {
    await this.shutdown(sessionId, { logout: true });
    await deleteAuthState(this.opts.pool, sessionId);
    const row = await this.opts.pool.query<{ generation: number }>(
      `INSERT INTO sessions (id, webhook_url, webhook_secret, status, phone_number, generation, updated_at)
       VALUES ($1, $2, $3, 'connecting', NULL, 1, now())
       ON CONFLICT (id) DO UPDATE SET webhook_url = excluded.webhook_url, webhook_secret = excluded.webhook_secret,
         status = 'connecting', phone_number = NULL, generation = sessions.generation + 1, updated_at = now()
       RETURNING generation`,
      [sessionId, webhookUrl, webhookSecret],
    );
    await this.start({ id: sessionId, webhook_url: webhookUrl, webhook_secret: webhookSecret, status: "connecting", phone_number: null, generation: row.rows[0].generation });
    return this.view(sessionId) as Promise<SessionView>;
  }

  async view(sessionId: string): Promise<SessionView | null> {
    const live = this.live.get(sessionId);
    if (live) return { status: live.status, qr: live.status === "qr" ? live.qr : null, phoneNumber: live.phoneNumber };
    const r = await this.opts.pool.query<SessionRow>("SELECT status, phone_number FROM sessions WHERE id = $1", [sessionId]);
    const row = r.rows[0];
    return row ? { status: row.status, qr: null, phoneNumber: row.phone_number } : null;
  }

  // Cierra la sesión, la desvincula del teléfono y borra sus llaves.
  async remove(sessionId: string): Promise<boolean> {
    const known = this.live.has(sessionId) || (await this.opts.pool.query("SELECT 1 FROM sessions WHERE id = $1", [sessionId])).rowCount! > 0;
    await this.shutdown(sessionId, { logout: true });
    await deleteAuthState(this.opts.pool, sessionId);
    await this.opts.pool.query("DELETE FROM sessions WHERE id = $1", [sessionId]);
    this.opts.limiter.forget(sessionId);
    return known;
  }

  // Al arrancar: retoma las líneas que ya estaban emparejadas.
  async resumeAll(): Promise<void> {
    const r = await this.opts.pool.query<SessionRow>(
      `SELECT s.* FROM sessions s WHERE s.status IN ('connected', 'disconnected', 'connecting')
         AND EXISTS (SELECT 1 FROM auth_files a WHERE a.session_id = s.id AND a.name = 'creds' AND a.value LIKE '%"me":%')`,
    );
    for (const row of r.rows) {
      await this.start(row).catch((err) => logger.error({ err, sessionId: row.id }, "No se pudo retomar la sesión"));
    }
  }

  async sendText(sessionId: string, to: string, text: string): Promise<string> {
    if (!text.trim()) throw new SessionError("El mensaje está vacío", 400);
    const jid = toJid(to);
    const sock = await this.readySocket(sessionId);
    const sent = await sock.sendMessage(jid, { text });
    return sent?.key.id ?? "";
  }

  async sendMedia(sessionId: string, to: string, media: { caption?: string; fileName?: string; contentType: string; data: Buffer }): Promise<string> {
    const jid = toJid(to);
    const sock = await this.readySocket(sessionId);
    const { caption, fileName, contentType, data } = media;
    const content = contentType.startsWith("image/")
      ? { image: data, caption, mimetype: contentType }
      : contentType.startsWith("video/")
        ? { video: data, caption, mimetype: contentType }
        : contentType.startsWith("audio/")
          ? { audio: data, mimetype: contentType }
          : { document: data, caption, mimetype: contentType, fileName: fileName ?? "archivo" };
    const sent = await sock.sendMessage(jid, content);
    return sent?.key.id ?? "";
  }

  async closeAll(): Promise<void> {
    for (const id of [...this.live.keys()]) await this.shutdown(id, { logout: false });
  }

  private async readySocket(sessionId: string): Promise<WASocket> {
    const live = this.live.get(sessionId);
    if (!live?.sock || live.status !== "connected") throw new SessionError("La línea no está conectada", 409);
    const wait = this.opts.limiter.reserve(sessionId); // lanza RateLimitedError
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const after = this.live.get(sessionId);
    if (after !== live || !live.sock || live.status !== "connected") throw new SessionError("La línea se desconectó antes de enviar", 409);
    return live.sock;
  }

  private async start(row: SessionRow): Promise<void> {
    const lock = await this.opts.locks(row.id);
    if (!lock) {
      logger.warn({ sessionId: row.id }, "Otro proceso ya maneja esta línea; no se abre aquí");
      throw new SessionError("Otro proceso ya maneja esta línea", 409);
    }
    const live: Live = {
      generation: row.generation,
      sock: null,
      lock,
      status: row.status === "connected" ? "connecting" : row.status,
      qr: null,
      phoneNumber: row.phone_number,
      qrStartedAt: null,
      pairingStartedAt: Date.now(),
      qrTimer: null,
      reconnectTimer: null,
      attempts: 0,
      webhookUrl: row.webhook_url,
      webhookSecret: row.webhook_secret,
    };
    // Una sesión retomada que estaba conectada sigue "connected" hasta que se sepa otra cosa.
    if (row.status === "connected") live.status = "connected";
    this.live.set(row.id, live);
    await this.connect(row.id, live.generation);
  }

  private current(sessionId: string, generation: number): Live | null {
    const live = this.live.get(sessionId);
    return live && live.generation === generation ? live : null;
  }

  private async connect(sessionId: string, generation: number): Promise<void> {
    const live = this.current(sessionId, generation);
    if (!live) return;
    const { state, saveCreds } = await usePostgresAuthState(this.opts.pool, sessionId);
    if (!this.current(sessionId, generation)) return;
    const version = currentVersion();
    const sock = this.factory({
      auth: state,
      logger: baileysLogger,
      browser: Browsers.ubuntu("Radamantis"),
      ...(version ? { version } : {}),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      getMessage: async () => undefined,
    });
    live.sock = sock;
    const isPaired = () => Boolean(state.creds.me);
    sock.ev.on("creds.update", () => {
      saveCreds().catch((err) => logger.error({ err, sessionId }, "No se pudieron guardar las credenciales"));
    });
    sock.ev.on("connection.update", (update) => {
      this.onConnectionUpdate(sessionId, generation, sock, update, isPaired).catch((err) => logger.error({ err, sessionId }, "Error al procesar el estado de la conexión"));
    });
    sock.ev.on("messages.upsert", (event) => {
      this.onMessages(sessionId, generation, sock, event).catch((err) => logger.error({ err, sessionId }, "Error al procesar un mensaje recibido"));
    });
  }

  private async onConnectionUpdate(sessionId: string, generation: number, sock: WASocket, update: Partial<ConnectionState>, isPaired: () => boolean): Promise<void> {
    const live = this.current(sessionId, generation);
    if (!live || live.sock !== sock) return;

    if (update.qr) {
      if (live.qrStartedAt === null) {
        live.qrStartedAt = Date.now();
        live.qrTimer = setTimeout(() => void this.expireQr(sessionId, generation), this.opts.qrTimeoutMs);
      }
      live.qr = update.qr;
      live.status = "qr";
    }

    if (update.connection === "open") {
      this.clearQr(live);
      live.attempts = 0;
      live.status = "connected";
      live.phoneNumber = jidDecode(sock.user?.id)?.user ?? live.phoneNumber;
      await this.persist(sessionId, generation, "connected", live.phoneNumber);
      this.notifyStatus(live, sessionId, "connected");
      logger.info({ sessionId }, "Línea conectada");
      return;
    }

    if (update.connection !== "close") return;
    live.sock = null;
    const code = statusCodeOf(update);
    logger.debug({ sessionId, code }, "Conexión cerrada");
    const wasConnected = live.status === "connected";

    if (code !== undefined && LOGGED_OUT_CODES.has(code)) {
      // Cerraron la sesión desde el teléfono: las llaves ya no sirven.
      await this.release(sessionId, live);
      await deleteAuthState(this.opts.pool, sessionId);
      await this.persist(sessionId, generation, "logged_out", live.phoneNumber, true);
      live.status = "logged_out";
      this.notifyStatus(live, sessionId, "logged_out");
      this.opts.alerts.lineDown(sessionId, "se cerró la sesión en el teléfono");
      return;
    }
    if (code === DisconnectReason.connectionReplaced) {
      await this.release(sessionId, live);
      await this.persist(sessionId, generation, "disconnected", live.phoneNumber, true);
      live.status = "disconnected";
      this.notifyStatus(live, sessionId, "disconnected");
      this.opts.alerts.lineDown(sessionId, "otra conexión tomó la línea");
      return;
    }
    if (code === DisconnectReason.restartRequired) {
      // Normal justo después de escanear el QR.
      return this.scheduleReconnect(sessionId, generation, 0);
    }
    if (!isPaired()) {
      // Todavía emparejando: se pide otro QR mientras no venza el plazo.
      if (Date.now() - (live.qrStartedAt ?? live.pairingStartedAt) >= this.opts.qrTimeoutMs) return this.expireQr(sessionId, generation);
      return this.scheduleReconnect(sessionId, generation, 1_000);
    }
    if (code === 405) await refreshVersion(this.opts.pool);
    if (wasConnected) {
      live.status = "disconnected";
      await this.persist(sessionId, generation, "disconnected", live.phoneNumber);
      this.notifyStatus(live, sessionId, "disconnected");
      this.opts.alerts.lineDown(sessionId, `código ${code ?? "desconocido"}`);
    }
    live.attempts += 1;
    this.scheduleReconnect(sessionId, generation, Math.min(1_000 * 2 ** Math.min(live.attempts - 1, 9), MAX_RECONNECT_MS));
  }

  private scheduleReconnect(sessionId: string, generation: number, delayMs: number): void {
    const live = this.current(sessionId, generation);
    if (!live) return;
    if (live.reconnectTimer) clearTimeout(live.reconnectTimer);
    live.reconnectTimer = setTimeout(() => {
      live.reconnectTimer = null;
      this.connect(sessionId, generation).catch((err) => {
        logger.error({ err, sessionId }, "Falló la reconexión; se reintenta");
        const again = this.current(sessionId, generation);
        if (again) {
          again.attempts += 1;
          this.scheduleReconnect(sessionId, generation, Math.min(1_000 * 2 ** Math.min(again.attempts - 1, 9), MAX_RECONNECT_MS));
        }
      });
    }, delayMs);
  }

  private async expireQr(sessionId: string, generation: number): Promise<void> {
    const live = this.current(sessionId, generation);
    if (!live || live.status === "connected") return;
    this.clearQr(live);
    const sock = live.sock;
    live.sock = null;
    live.status = "disconnected";
    if (live.reconnectTimer) clearTimeout(live.reconnectTimer);
    sock?.end(undefined);
    await this.release(sessionId, live);
    await this.persist(sessionId, generation, "disconnected", live.phoneNumber, true);
    logger.info({ sessionId }, "El QR venció sin escanearse");
  }

  private clearQr(live: Live): void {
    if (live.qrTimer) clearTimeout(live.qrTimer);
    live.qrTimer = null;
    live.qrStartedAt = null;
    live.qr = null;
  }

  private async onMessages(sessionId: string, generation: number, sock: WASocket, event: BaileysEventMap["messages.upsert"]): Promise<void> {
    const live = this.current(sessionId, generation);
    if (!live || event.type !== "notify") return;
    for (const msg of event.messages) {
      const jid = msg.key.remoteJid;
      if (!jid || msg.key.fromMe || jid === "status@broadcast" || isJidGroup(jid) || isJidBroadcast(jid) || isJidNewsletter(jid)) continue;
      const alt = msg.key.remoteJidAlt ?? null;
      const pnJid = jid.endsWith("@s.whatsapp.net") ? jid : alt?.endsWith("@s.whatsapp.net") ? alt : null;
      const from = pnJid ? jidDecode(pnJid)!.user : jid;
      const fromAlt = pnJid ? (pnJid === jid ? alt : jid) : null;
      const incoming: IncomingMessage = {
        messageId: msg.key.id ?? "",
        from,
        fromAlt,
        pushName: msg.pushName ?? null,
        text: extractText(msg.message),
        timestamp: Number(msg.messageTimestamp ?? Math.floor(Date.now() / 1000)),
      };
      const media = await this.readMedia(sessionId, sock, msg);
      if (media) incoming.media = media;
      if (!incoming.messageId || (!incoming.text && !incoming.media)) continue;
      // Se reenvía al Worker, que responde por su cuenta llamando a /messages.
      void this.opts.webhooks.send(sessionId, live.webhookUrl, live.webhookSecret, { event: "message.received", sessionId, data: incoming });
    }
  }

  private async readMedia(sessionId: string, sock: WASocket, msg: WAMessage): Promise<IncomingMessage["media"] | undefined> {
    const m = normalizeMessageContent(msg.message);
    const part = m?.audioMessage ? { kind: "audio" as const, info: m.audioMessage } : m?.imageMessage ? { kind: "image" as const, info: m.imageMessage } : null;
    if (!part) return undefined;
    if (Number(part.info.fileLength ?? 0) > MAX_MEDIA_BYTES) return undefined;
    try {
      const data = await downloadMediaMessage(msg, "buffer", {}, { logger: baileysLogger, reuploadRequest: sock.updateMediaMessage });
      if (data.length > MAX_MEDIA_BYTES) return undefined;
      return { kind: part.kind, mimeType: part.info.mimetype ?? (part.kind === "audio" ? "audio/ogg" : "image/jpeg"), dataBase64: data.toString("base64") };
    } catch (err) {
      logger.warn({ err: (err as Error).message, sessionId }, "No se pudo descargar un archivo recibido");
      return undefined;
    }
  }

  private notifyStatus(live: Live, sessionId: string, status: "connected" | "disconnected" | "logged_out"): void {
    void this.opts.webhooks.send(sessionId, live.webhookUrl, live.webhookSecret, { event: "connection.status", sessionId, data: { status, phoneNumber: live.phoneNumber } });
  }

  private async persist(sessionId: string, generation: number, status: SessionStatus, phoneNumber: string | null, dropLive = false): Promise<void> {
    await this.opts.pool.query("UPDATE sessions SET status = $3, phone_number = $4, updated_at = now() WHERE id = $1 AND generation = $2", [
      sessionId,
      generation,
      status,
      phoneNumber,
    ]);
    if (dropLive) {
      const live = this.current(sessionId, generation);
      if (live && !live.sock) this.live.delete(sessionId);
    }
  }

  private async release(sessionId: string, live: Live): Promise<void> {
    if (live.reconnectTimer) clearTimeout(live.reconnectTimer);
    live.reconnectTimer = null;
    const lock = live.lock;
    live.lock = null;
    await lock?.release();
    logger.debug({ sessionId }, "Candado liberado");
  }

  // Detiene la sesión en memoria. Sube la generación para que nada de la anterior reviva.
  private async shutdown(sessionId: string, { logout }: { logout: boolean }): Promise<void> {
    const live = this.live.get(sessionId);
    if (!live) return;
    this.live.delete(sessionId);
    live.generation = -1;
    this.clearQr(live);
    const sock = live.sock;
    live.sock = null;
    if (sock) {
      if (logout && live.status === "connected") await sock.logout().catch(() => undefined);
      sock.end(undefined);
    }
    await this.release(sessionId, live);
  }
}
