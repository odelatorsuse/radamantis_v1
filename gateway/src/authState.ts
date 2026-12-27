import { BufferJSON, initAuthCreds, proto, type AuthenticationCreds, type AuthenticationState, type SignalDataSet, type SignalDataTypeMap } from "baileys";
import { withTransaction, type Pool } from "./db.js";

// Credenciales y llaves de Baileys en Postgres, nunca en el disco del
// contenedor: un reinicio reconecta sin volver a escanear. Cada cambio de
// llaves se guarda junto con las credenciales en UNA transacción, para que
// los contadores de las llaves (nextPreKeyId) nunca se desfasen de las
// llaves guardadas.

const CREDS = "creds";
const keyName = (type: string, id: string) => `${type}:${id}`;

const encode = (value: unknown) => JSON.stringify(value, BufferJSON.replacer);
const decode = (raw: string): unknown => JSON.parse(raw, BufferJSON.reviver);

export interface PostgresAuthState {
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
}

export async function usePostgresAuthState(pool: Pool, sessionId: string): Promise<PostgresAuthState> {
  const found = await pool.query<{ value: string }>("SELECT value FROM auth_files WHERE session_id = $1 AND name = $2", [sessionId, CREDS]);
  const creds: AuthenticationCreds = found.rows[0] ? (decode(found.rows[0].value) as AuthenticationCreds) : initAuthCreds();

  const upsert = "INSERT INTO auth_files (session_id, name, value) VALUES ($1, $2, $3) ON CONFLICT (session_id, name) DO UPDATE SET value = excluded.value";

  const state: AuthenticationState = {
    creds,
    keys: {
      async get<T extends keyof SignalDataTypeMap>(type: T, ids: string[]) {
        const out: { [id: string]: SignalDataTypeMap[T] } = {};
        if (ids.length === 0) return out;
        const rows = await pool.query<{ name: string; value: string }>("SELECT name, value FROM auth_files WHERE session_id = $1 AND name = ANY($2)", [
          sessionId,
          ids.map((id) => keyName(type, id)),
        ]);
        const byName = new Map(rows.rows.map((r) => [r.name, r.value]));
        for (const id of ids) {
          const raw = byName.get(keyName(type, id));
          if (raw === undefined) continue;
          let value = decode(raw);
          if (type === "app-state-sync-key" && value) value = proto.Message.AppStateSyncKeyData.fromObject(value as object);
          out[id] = value as SignalDataTypeMap[T];
        }
        return out;
      },
      async set(data: SignalDataSet) {
        await withTransaction(pool, async (client) => {
          for (const [type, records] of Object.entries(data)) {
            for (const [id, value] of Object.entries(records ?? {})) {
              const name = keyName(type, id);
              if (value === null || value === undefined) await client.query("DELETE FROM auth_files WHERE session_id = $1 AND name = $2", [sessionId, name]);
              else await client.query(upsert, [sessionId, name, encode(value)]);
            }
          }
          await client.query(upsert, [sessionId, CREDS, encode(creds)]);
        });
      },
      async clear() {
        await pool.query("DELETE FROM auth_files WHERE session_id = $1 AND name <> $2", [sessionId, CREDS]);
      },
    },
  };

  return {
    state,
    saveCreds: async () => {
      await pool.query(upsert, [sessionId, CREDS, encode(creds)]);
    },
  };
}

export async function deleteAuthState(pool: Pool, sessionId: string): Promise<void> {
  await pool.query("DELETE FROM auth_files WHERE session_id = $1", [sessionId]);
}
