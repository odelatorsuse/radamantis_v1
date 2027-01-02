# CRM de la consola (`/console`)

Mercado objetivo: veterinarias, consultorios y clínicas, pediatría, nutrición, dentistas y clubes de pádel.

## Piezas

| Pieza | Dónde | Qué hace |
|---|---|---|
| Contactos | `src/crm/contacts.ts` | Una ficha por `(tenant_id, channel, chat_id)`: etapa, etiquetas, datos propios, notas, baja de promociones. Se crea sola cuando alguien escribe. |
| Automatizaciones | `src/crm/{flows,engine,triggers}.ts` | Flujo = lista de nodos en JSON. Nodos: mensaje con botones, pregunta, condición, acción, espera, asistente IA. |
| Difusiones | `src/crm/broadcasts.ts` | Audiencia por segmento, se congela al crearla y sale en lotes por minuto. |
| Recordatorios | `src/crm/reminders.ts` | Antes de la cita, con botones Confirmo y Reagendar. |
| Salida única | `src/crm/outbound.ts` | Todo mensaje iniciado por el negocio pasa por `deliver()`: baja, ventana de 24 h de Meta, plantilla. |
| Canales | `src/channels/`, `src/client/channelRoutes.ts` | Cada proveedor declara cómo se conecta (`connect`), sus límites (`policy`) y cómo revisar su estado; la pestaña Canales se arma con eso. |
| Avisos de Meta | `src/metaWebhook.ts` | Mensajes, voz e imagen, acuses, bajas, plantillas y estado de la cuenta. Cada mensaje se procesa una vez (`webhook_events`). |
| Plantillas | `src/crm/templates.ts` | Traduce las `{{variables}}` del CRM al formato de Meta, valida antes de mandar y sincroniza el estado. |
| Kits por giro | `src/crm/kits.ts` | Etapas, datos y plantillas de arranque. Un giro nuevo es una entrada más. |
| Enlace de conexión | `src/connectLink.ts`, `public/conectar/` | Página pública de un botón para conectar WhatsApp, con token firmado por tenant. |
| API | `src/crm/routes.ts` | `/api/client/crm/*`; el tenant sale solo de la sesión. |
| Imágenes de la Bandeja | `src/chatMedia.ts` | El negocio adjunta JPG o PNG; se guardan en D1 y el canal las descarga de `/media/:id`, pública con id imposible de adivinar. El sitio web no recibe imágenes. |
| Interfaz | `public/crm/*` | Archivos estáticos reales (Workers Assets), no template literals. |

## Reglas

- `ConversationAgent` pregunta primero al motor de flujos; si ninguno aplica, contesta el asistente. Un error del CRM se registra y nunca deja mudo al bot.
- Los disparadores que no nacen de un mensaje (cita agendada, fecha, etiqueta, manual) se encolan en `flow_runs`; el cron de cada minuto (`crmTick`) los corre. Cada envío se reclama antes de salir: ante una caída se prefiere no mandar a mandar dos veces.
- Grupos y canal `debug` no generan contacto ni flujos.
- WhatsApp, Messenger e Instagram solo aceptan mensajes libres dentro de las 24 h siguientes al último mensaje del cliente. Fuera de eso, WhatsApp necesita plantilla aprobada; los demás se omiten y se informa el motivo.
- Una plantilla aprobada cuyo texto original es igual al del mensaje se usa sola; no hace falta elegirla.
- Fuera de las 24 h, una promoción por WhatsApp exige además permiso registrado (`contacts.opt_in_at`). Los avisos de cita no.
- Responder BAJA, tocar «No más promociones» o usar la opción de WhatsApp excluye de difusiones, no de recordatorios de cita.
- El asistente solo atiende temas del negocio y dice que es automático si le preguntan: WhatsApp prohíbe asistentes de uso general desde el 15 de enero de 2026.
- `contacts.chat_id` no cambia nunca. Si la persona deja de compartir su teléfono, WhatsApp manda otro identificador (BSUID) que se guarda en `alt_id`.
- La versión de Graph API vive solo en `src/channels/graph.ts`. v25.0 vence en julio de 2028.
- Los datos del contacto no son expediente clínico: no guardar diagnósticos. Borrar un contacto borra también su conversación y sus citas registradas.
- En `public/crm/*.js` el DOM se arma con `h()` y `fill()` (textContent); nunca `innerHTML` con datos de clientes.

## Desplegar

1. `wrangler d1 migrations apply radamantis --remote` (0037 a 0039). Van antes que el código: el agente ya escribe en esas tablas.
2. `wrangler deploy` (incluye los archivos de `public/`).

Sin computadora: en GitHub, Actions, "Publicar en producción", Run workflow (`.github/workflows/deploy.yml`). Nunca corre solo y solo publica `main`. "Solo revisar" comprueba cuenta, base y migraciones sin cambiar nada; "Publicar" hace además los dos pasos de arriba, en ese orden. Necesita el secreto `CLOUDFLARE_DEPLOY_TOKEN` del repositorio, con permisos Workers Scripts: Edit y D1: Edit. Es distinto del `CLOUDFLARE_API_TOKEN` del Worker, que solo lee analíticas.

## Activar WhatsApp, Instagram y Facebook

Una sola vez, en `/admin`, pestaña Plataforma: ahí están los pasos en Meta y los campos. Hasta que Meta apruebe la app solo conectan cuentas con un rol en ella; mientras, WhatsApp también acepta los datos escritos a mano.

### Que el cliente conecte su WhatsApp

Camino principal: `/admin`, detalle del tenant, Conectores, WhatsApp, "Crear enlace para mi cliente". Da un enlace y un QR que vencen en 30 días (`src/connectLink.ts`). El dueño lo abre en su teléfono (`public/conectar/`), toca un botón y conecta el número que ya usa. El enlace no cambia un WhatsApp que ya funciona. Escribir los identificadores a mano queda como opción avanzada.

- La ventana de Meta es Embedded Signup v5 (`public/crm/wa-signup.js`). El número debe estar en la app WhatsApp Business 2.24.17 o posterior; quien usa WhatsApp normal pasa primero su número con la guía de `public/crm/wa-guide.js`, que comparten Canales, `/conectar/` y el mensaje que copia `/admin`.
- El número sigue vivo en el teléfono (`is_on_biz_app`): no se registra de nuevo y se pide la sincronización a Meta (`requestAppSync`), obligatoria en las primeras 24 h. Los contactos y el historial del teléfono no se importan.
- Meta exige ser Tech Provider: empresa verificada y acceso avanzado aprobado.

### WhatsApp por Kapso

Oscar no puede verificar una empresa ante Meta, así que WhatsApp se conecta con un intermediario (decisión de Oscar, 2026-12-26). Con la llave guardada en Plataforma, los enlaces usan Kapso; sin ella, el registro directo de Meta de arriba.

- `src/channels/kapso.ts` crea el cliente (`external_customer_id` = tenant) y su enlace en español, solo con número compartido con la app. Al volver, Radamantis le pregunta a Kapso qué número quedó; no cree lo que traiga la URL.
- En `channel_bindings` se guarda `número|kapso|cuenta`. La llave es de toda la plataforma: `getChannelExternalId` la pone al leer, y `graph()` manda esas llamadas a la dirección de Kapso.
- Los avisos llegan a `/webhook/kapso` con el mismo contenido que manda Meta, firmados con un secreto que genera Radamantis.
- Desconectar el canal o borrar el cliente quita el número de Kapso, porque cobra por número conectado.
- Escrito con la documentación de Kapso; sin probar contra su servicio real.

Pendiente: Instagram sin Página de Facebook, y los avisos de torneos de pádel, que aún no usan plantilla y en WhatsApp solo llegan dentro de las 24 h.

Recordatorios y plantillas de automatización arrancan apagados en todos los tenants.

## Probar

- `npx vitest run test/crm.test.ts test/whatsapp-compliance.test.ts` usa D1 real vía Miniflare con todas las migraciones.
- En local: `wrangler d1 migrations apply radamantis --local`, `wrangler dev --test-scheduled` y `curl "localhost:8787/__scheduled?cron=*+*+*+*+*"` para forzar el minuto.

## WhatsApp por QR (prueba, no oficial)

Canal `whatsapp_qr`: vincula el teléfono como WhatsApp Web mediante el gateway de `gateway/` (Baileys). Va contra los términos de WhatsApp; solo para probar con un número sin importancia. Las llaves se generan en `/admin` → Plataforma y el QR se escanea en Conectores de cada cliente; la consola del cliente solo ve la tarjeta cuando ya está conectado. Usa la misma `policy` que WhatsApp oficial (ventana de 24 h, promociones con permiso) y no tiene plantillas, así que el CRM nunca escribe en frío por este canal. Avisos firmados en `/webhook/whatsapp-qr`. Detalle en `gateway/README.md`.
