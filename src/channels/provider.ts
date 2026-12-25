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
}

export interface ChannelProvider {
  readonly channel: string;
  readonly displayName: string;
  // true = no hay forma de iniciar un mensaje hacia el cliente; la respuesta
  // viaja en la misma petición HTTP (widget de sitio web).
  readonly synchronous?: boolean;
  sendMessage(externalId: string, chatId: string, text: string): Promise<void>;
  // CRM: opciones que el cliente toca. Sin esto se mandan como lista numerada.
  sendButtons?(externalId: string, chatId: string, text: string, buttons: ChannelButton[]): Promise<void>;
  // CRM: plantilla aprobada, para escribir fuera de la ventana de 24 h.
  sendTemplate?(externalId: string, chatId: string, template: ChannelTemplate): Promise<void>;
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
}
