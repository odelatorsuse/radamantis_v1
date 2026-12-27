// Etapa 10: abstracción de canal de mensajería — mismo patrón D5 que
// LLMProvider (src/llm/provider.ts) y CalendarProvider (src/calendar/provider.ts).
// Hoy solo Telegram tiene un adaptador real, pero cada tenant va a elegir su
// propio canal (WhatsApp, Messenger, Instagram) según lo que le convenga a
// SU negocio — nunca va a ser "un canal fijo para todo el producto". El
// resto del código (respuesta manual desde la consola, recupera no-shows,
// alta de canal) debe pasar SIEMPRE por getChannelProvider(), nunca
// comparar channel === "telegram" directamente — así, agregar un canal
// nuevo es escribir un adaptador aquí + registrarlo, sin tocar esos módulos.
export interface WebhookRegistrationResult {
  ok: boolean;
  error?: string;
}

export interface ChannelButton {
  id: string;
  title: string;
}

export interface ChannelTemplate {
  name: string;
  language: string;
  params: string[];
  // Identificador que regresa cuando el cliente toca cada botón, en orden.
  buttonPayloads?: string[];
}

// Con id, el canal avisa después si el mensaje se entregó o falló.
export interface SendReceipt {
  id?: string;
}

// Reglas del canal para mensajes que inicia el negocio.
export interface ChannelPolicy {
  // Texto libre solo durante estas horas tras el último mensaje del cliente.
  windowHours: number;
  // Las promociones fuera de esa ventana exigen permiso registrado.
  marketingOptIn: boolean;
}

export interface ChannelField {
  key: string;
  label: string;
  placeholder?: string;
  hint?: string;
  secret?: boolean;
}

export interface PreparedConnection {
  externalId: string;
  routeKey?: string | null;
  // Cómo reconoce el dueño la cuenta: "@mi_bot", "+52 55 1234 5678".
  label: string | null;
}

// Cómo conecta el canal el dueño del negocio desde la consola. "fields" lo
// pinta la interfaz sola, así que un canal nuevo no necesita pantalla propia.
export type ChannelConnect = {
  steps: string[];
  fields: ChannelField[];
  // Valida lo capturado contra el proveedor. Lanza ConnectionError si está mal.
  prepare(fields: Record<string, string>): Promise<PreparedConnection>;
} & (
  | { kind: "fields" }
  // Un botón abre la ventana de Meta; fields queda como alternativa manual.
  | { kind: "whatsapp_signup" }
  | { kind: "facebook_login" }
  // WhatsApp por QR (prueba): se escanea desde /admin, no desde la consola.
  | { kind: "qr" }
);

export class ConnectionError extends Error {}

export interface ChannelStatus {
  ok: boolean;
  label?: string;
  // Datos para el dueño: calidad del número, mensajes en espera.
  details: string[];
  problem?: string;
}

export interface ChannelProvider {
  readonly channel: string;
  readonly displayName: string;
  // true = no hay forma de iniciar un mensaje hacia el cliente; la respuesta
  // viaja en la misma petición HTTP (widget de sitio web).
  readonly synchronous?: boolean;
  // Sin policy no hay restricción (Telegram, sitio web).
  readonly policy?: ChannelPolicy;
  readonly connect: ChannelConnect;
  sendMessage(externalId: string, chatId: string, text: string): Promise<SendReceipt | void>;
  // CRM: opciones que el cliente toca. Sin esto se mandan como lista numerada.
  sendButtons?(externalId: string, chatId: string, text: string, buttons: ChannelButton[]): Promise<SendReceipt | void>;
  // CRM: plantilla aprobada, para escribir fuera de la ventana de 24 h.
  sendTemplate?(externalId: string, chatId: string, template: ChannelTemplate): Promise<SendReceipt | void>;
  // Opcional (Agencia, Fase 2b: catálogo con fotos): no todos los canales
  // pueden mandar una imagen por URL de la misma forma — el widget de
  // sitio web (síncrono, sin push) no lo implementa por ahora, mismo
  // criterio que sendMessage siendo no-op ahí.
  sendPhoto?(externalId: string, chatId: string, photoUrl: string, caption?: string): Promise<void>;
  // Opcional: no todos los canales necesariamente registran un webhook de la
  // misma forma (Telegram usa un secret_token simple; Meta — WhatsApp/
  // Messenger/Instagram comparten su Graph API — verifica webhooks distinto,
  // con un verify token fijo en su App Dashboard, no un secret enviado aquí).
  // La forma exacta de este método probablemente cambie cuando se construya
  // el segundo adaptador real — hoy solo hay evidencia de un caso (Telegram),
  // generalizar más que esto ahora sería adivinar.
  registerWebhook?(origin: string, externalId: string, webhookSecret: string): Promise<WebhookRegistrationResult>;
  // Al desconectar: deja de recibir mensajes de esa cuenta.
  unregisterWebhook?(externalId: string): Promise<void>;
  // Consulta en vivo al proveedor para el botón "Probar conexión".
  checkStatus?(externalId: string): Promise<ChannelStatus>;
  // Nota de voz o imagen recibida, a partir de la referencia del webhook.
  fetchMedia?(externalId: string, ref: string): Promise<{ data: ArrayBuffer; mimeType: string }>;
}
