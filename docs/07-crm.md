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
| Kits por giro | `src/crm/kits.ts` | Etapas, datos y plantillas de arranque. Un giro nuevo es una entrada más. |
| API | `src/crm/routes.ts` | `/api/client/crm/*`; el tenant sale solo de la sesión. |
| Interfaz | `public/crm/*` | Archivos estáticos reales (Workers Assets), no template literals. |

## Reglas

- `ConversationAgent` pregunta primero al motor de flujos; si ninguno aplica, contesta el asistente. Un error del CRM se registra y nunca deja mudo al bot.
- Los disparadores que no nacen de un mensaje (cita agendada, fecha, etiqueta, manual) se encolan en `flow_runs`; el cron de cada minuto (`crmTick`) los corre. Cada envío se reclama antes de salir: ante una caída se prefiere no mandar a mandar dos veces.
- Grupos y canal `debug` no generan contacto ni flujos.
- WhatsApp, Messenger e Instagram solo aceptan mensajes libres dentro de las 24 h siguientes al último mensaje del cliente. Fuera de eso, WhatsApp necesita plantilla aprobada; los demás se omiten y se informa el motivo.
- Responder BAJA excluye de difusiones, no de recordatorios de cita.
- Los datos del contacto no son expediente clínico: no guardar diagnósticos. Borrar un contacto borra también su conversación y sus citas registradas.
- En `public/crm/*.js` el DOM se arma con `h()` y `fill()` (textContent); nunca `innerHTML` con datos de clientes.

## Desplegar

1. `wrangler d1 migrations apply radamantis --remote` (0037). Va antes que el código: el agente ya escribe en esas tablas.
2. `wrangler deploy` (incluye los archivos de `public/`).

Recordatorios y plantillas de automatización arrancan apagados en todos los tenants.

## Probar

- `npx vitest run test/crm.test.ts` usa D1 real vía Miniflare con todas las migraciones.
- En local: `wrangler d1 migrations apply radamantis --local`, `wrangler dev --test-scheduled` y `curl "localhost:8787/__scheduled?cron=*+*+*+*+*"` para forzar el minuto.
