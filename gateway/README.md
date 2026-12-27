# Gateway de WhatsApp por QR (prueba)

Conecta una línea de WhatsApp a Radamantis escaneando un QR, como WhatsApp Web, con la librería [Baileys](https://baileys.wiki).

> **No es una vía oficial de Meta.** Va contra los términos de WhatsApp y el número puede ser bloqueado. Úsalo solo con un número de prueba, nunca con el de un cliente real, y no mandes mensajes masivos ni en frío. La conexión oficial (Cloud API de Meta) sigue siendo la tarjeta «WhatsApp» del panel.

## Cómo funciona

Un socket de WhatsApp tiene que estar conectado todo el tiempo, y un Worker de Cloudflare se duerme. Por eso son dos piezas:

1. **Este gateway** (Node 22, Baileys, Fastify, Postgres 16 y cloudflared con Docker Compose). No abre puertos: solo se alcanza por un túnel de Cloudflare.
2. **El Worker de Radamantis**, que lo llama con `Authorization: Bearer <API_KEY>` y recibe sus avisos firmados con HMAC en `/webhook/whatsapp-qr`.

Cada cliente (tenant) es una sesión; su `sessionId` es el id del tenant.

## Probar en una Mac

1. Instala [Docker Desktop](https://www.docker.com/products/docker-desktop/).
2. En el panel, entra a **Plataforma → WhatsApp por QR** y aprieta **Generar llaves**. Copia las tres líneas (se muestran una sola vez).
3. En Terminal:
   ```sh
   cd gateway
   cp .env.example .env
   # Pega las tres líneas del panel en .env y agrega la contraseña de la base:
   echo "POSTGRES_PASSWORD=$(openssl rand -hex 32)" >> .env
   docker compose up -d --build
   ```
4. En un minuto, Plataforma dice «En línea». El túnel rápido de Cloudflare no necesita dominio; su dirección cambia en cada reinicio y el gateway se la avisa sola al Worker.
5. En el detalle de un cliente: **Conectores → WhatsApp por QR (prueba) → Mostrar QR para escanear**, y escanéalo desde el teléfono de prueba (Ajustes, Dispositivos vinculados).
6. Escribe al número desde otro teléfono: el mensaje llega a la Bandeja del cliente y el asistente contesta.

Si la Mac se duerme o se apaga, la línea se corta hasta que vuelva. Para una prueba larga, desactiva el reposo automático. Ver estado y registros: `docker compose ps` y `docker compose logs -f gateway`.

## Servidor 24/7 (más adelante)

Para clientes reales hace falta un servidor siempre encendido (por ejemplo, un Droplet de DigitalOcean con Ubuntu y 2 GB de RAM, Docker, un usuario `deploy` sin root, SSH solo con llave y firewall cerrado). Tiene costo: se pide permiso antes de contratarlo.

Con un dominio en Cloudflare conviene un túnel con nombre (Zero Trust → Networks → Tunnels): en `.env` pon `COMPOSE_PROFILES=fijo`, `TUNNEL_TOKEN` y `PUBLIC_URL`, y apunta el túnel a `http://gateway:3000`.

Reiniciar el gateway desconecta todas las líneas unos segundos: avisa antes de cada despliegue.

## API

Todas las rutas de `/sessions` piden el Bearer antes de leer el cuerpo.

| Ruta | Qué hace |
|---|---|
| `POST /sessions` `{sessionId, webhookUrl, webhookSecret}` | Crea o reinicia la sesión y empieza a emparejar |
| `GET /sessions/:id` | `{status, qr, phoneNumber}`; `status` es `connecting`, `qr`, `connected`, `disconnected` o `logged_out` |
| `DELETE /sessions/:id` | Cierra la sesión, la desvincula del teléfono y borra sus llaves |
| `POST /sessions/:id/messages` `{to, text}` | `{ok, providerMessageId}`; 409 si la línea no está conectada, 429 si se pasa del límite |
| `POST /sessions/:id/media` `{to, caption, fileName, contentType, dataBase64}` | Igual, con un archivo |
| `GET /health` | Sin llave; revisa también la base |

Avisos al Worker, con la cabecera `x-radamantis-signature: t=<unix>,v1=<HMAC-SHA256 de "t.cuerpo">`:

- `message.received`: mensaje de un chat individual (texto, nota de voz o imagen hasta 5 MB). Se ignoran grupos, estados, canales y los mensajes propios.
- `connection.status`: `connected`, `disconnected` o `logged_out`.
- `gateway.online`: la dirección pública del gateway.

## Reglas que cumple

- Credenciales y llaves de Baileys en Postgres (`auth_files`), nunca en disco. Cada cambio de llaves se guarda junto con las credenciales en una sola transacción, para que no se desfasen al reconectar.
- Un candado de Postgres (advisory lock) por sesión: dos procesos nunca manejan la misma línea.
- Hasta 20 envíos por minuto por línea. Si un envío tendría que esperar más de 65 s, no sale y responde 429, para que la app lo registre como fallido.
- Si el Worker falla (red, timeout, 429 o 5xx), el aviso va a `webhook_outbox` y se reintenta en orden por sesión, de 5 s hasta 5 min, por un máximo de 24 h. El Worker descarta duplicados por id de mensaje.
- Guarda la última versión buena de WhatsApp Web y la revisa cada hora (una versión vieja hace que WhatsApp corte con error 405).
- Reconexión con espera creciente; una sesión detenida o re-emparejada nunca revive; si el QR vence sin escanear (3 min), la sesión queda `disconnected`.
- Silencia los registros de libsignal que imprimen llaves privadas.
- Un error de Postgres o una excepción suelta se registra sin tumbar el proceso.
- Alerta por Telegram si se cae una línea (`ALERT_TELEGRAM_BOT_TOKEN` y `ALERT_TELEGRAM_CHAT_ID`); si se caen varias a la vez, una sola alerta.
- En Radamantis, el canal tiene las mismas reglas que la API oficial: texto libre solo hasta 24 h después del último mensaje del cliente, promociones solo con permiso, y sin plantillas. Nunca inicia conversaciones en frío.

## Desarrollo

```sh
npm install
npm run typecheck
TEST_DATABASE_URL=postgres://usuario@localhost:5432/basededatos npm test   # sin Postgres se saltan las pruebas de base
npm run build
```
