import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { parseImageDataUri, serveChatImage } from "../src/chatMedia";
import { clientApp } from "../src/client/routes";
import { createSessionToken } from "../src/client/session";
import { getContactByRef, deleteContact, touchInbound } from "../src/crm/contacts";
import { createRealD1, seedTenant, stubNetwork } from "./realD1";

const SECRET = "secreto-de-prueba";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const image = `data:image/png;base64,${PNG}`;

let db: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ db, dispose } = await createRealD1());
  await seedTenant(db, "vet", "veterinaria", "Vet");
  await seedTenant(db, "web", "veterinaria", "Web", "web", "https://x.mx");
}, 60_000);
afterAll(() => dispose());
afterEach(() => vi.unstubAllGlobals());

async function call(tenantId: string, method: string, path: string, body?: unknown) {
  const token = await createSessionToken(SECRET, tenantId, 1);
  const res = await clientApp.request(
    `https://rad.test${path}`,
    { method, headers: { Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined },
    { DB: db, CLIENT_SESSION_SECRET: SECRET } as never,
  );
  return { status: res.status, json: (await res.json()) as any };
}
const countMedia = async () => (await db.prepare("SELECT COUNT(*) AS n FROM chat_media").first<{ n: number }>())!.n;

describe("parseImageDataUri", () => {
  it("acepta solo JPEG y PNG reales", () => {
    expect(parseImageDataUri(image)).toEqual({ mime: "image/png", data: PNG });
    expect(parseImageDataUri(`data:image/svg+xml;base64,${PNG}`)).toBeNull();
    expect(parseImageDataUri(`data:image/png;base64,${btoa("<script>")}`)).toBeNull();
    expect(parseImageDataUri(`${image}${"A".repeat(1_200_000)}`)).toBeNull();
    expect(parseImageDataUri(undefined)).toBeNull();
  });
});

describe("adjuntar imagen desde la Bandeja", () => {
  it("la manda por el canal, la sirve en la URL enviada y la muestra solo en su conversación", async () => {
    await touchInbound(db, { tenantId: "vet", channel: "telegram", chatId: "7" }, "Ana");
    const calls = stubNetwork();
    expect((await call("vet", "POST", "/conversations/telegram/7/send", { image })).status).toBe(200);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("/sendPhoto");
    const url: string = calls[0].body.photo;
    expect(url).toMatch(/^https:\/\/rad\.test\/media\/[0-9a-f-]{36}$/);

    const served = await serveChatImage(db, url.split("/media/")[1]);
    expect(served.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0)));

    const { json } = await call("vet", "GET", "/crm/transcript/telegram/7");
    expect(json.paused).toBe(true);
    expect(json.canSendImages).toBe(true);
    expect(json.messages.at(-1)).toMatchObject({ role: "assistant", sentBy: "human", imageId: url.split("/media/")[1] });
    expect((await call("web", "GET", "/crm/transcript/telegram/7")).json.messages).toEqual([]);

    // Borrar a la persona borra también sus imágenes.
    await deleteContact(db, (await getContactByRef(db, { tenantId: "vet", channel: "telegram", chatId: "7" }))!);
    expect((await serveChatImage(db, url.split("/media/")[1])).status).toBe(404);
  });

  it("si el canal la rechaza no deja rastro", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("bad", { status: 400 })));
    expect((await call("vet", "POST", "/conversations/telegram/8/send", { image })).status).toBe(502);
    expect(await countMedia()).toBe(0);
    expect((await call("vet", "GET", "/crm/transcript/telegram/8")).json).toMatchObject({ messages: [], paused: false });
  });

  it("rechaza archivos que no son imagen, texto e imagen juntos, y canales sin imágenes", async () => {
    const calls = stubNetwork();
    expect((await call("vet", "POST", "/conversations/telegram/9/send", { image: "data:text/html;base64,PGI+" })).status).toBe(400);
    expect((await call("vet", "POST", "/conversations/telegram/9/send", { image, text: "hola" })).status).toBe(400);
    expect((await call("web", "POST", "/conversations/web/9/send", { image })).status).toBe(400);
    expect((await call("web", "GET", "/crm/transcript/web/9")).json.canSendImages).toBe(false);
    expect(calls).toHaveLength(0);
    expect(await countMedia()).toBe(0);
  });
});
