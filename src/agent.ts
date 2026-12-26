import { recordAppointmentFromToolCall } from "./calendar/appointments";
import { executeFeedbackTool, RECORD_FEEDBACK_TOOL } from "./calendar/feedbackTool";
import { GoogleCalendarProvider } from "./calendar/google";
import { getValidAccessToken } from "./calendar/oauth";
import { buildCalendarTools, executeCalendarTool } from "./calendar/tools";
import { executeSearchCatalogTool, SEARCH_CATALOG_TOOL } from "./catalogTool";
import { getChannelProvider } from "./channels/registry";
import { getContactByRef, touchInbound, updateContact } from "./crm/contacts";
import { buildContactContext, buildSaveContactTool, executeSaveContactTool, handleCrmInbound, isOptOut } from "./crm/inbound";
import { numberedOptions, sendWithButtons } from "./crm/outbound";
import { handleReminderReply, onAppointmentBooked } from "./crm/reminders";
import { getCrmSettings, type CrmSettings } from "./crm/settings";
import { startAppointmentFlows } from "./crm/triggers";
import type { Contact, OutMessage } from "./crm/types";
import { createHandoff, detectsHandoffRequest, detectsUrgentSentiment, HANDOFF_REPLY_MESSAGE, isPaused } from "./handoff";
import { OpenAIProvider } from "./llm/openai";
import { buildMessages, type LLMMessage, type LLMUsage } from "./llm/provider";
import { appendMessage, getHistory, type ConversationRef } from "./messages";
import {
  CANCEL_TOURNAMENT_REGISTRATION_TOOL,
  CHECK_TOURNAMENT_STATUS_TOOL,
  CONFIRM_ATTENDANCE_TOOL,
  executeCancelTournamentRegistrationTool,
  executeCheckTournamentStatusTool,
  executeConfirmAttendanceTool,
  executeRegisterForTournamentTool,
  REGISTER_FOR_TOURNAMENT_TOOL,
} from "./padelTool";
import { buildSystemPrompt, hasRelevantMatch } from "./prompts";
import { embedText } from "./rag/embeddings";
import { recordKbGap } from "./rag/gaps";
import { searchKb, type KbMatch } from "./rag/search";
import { getChannelExternalId, getTenantSettings } from "./tenants";
import { logToolCall } from "./toolCalls";
import { logUsage } from "./usage";
import { getVerticalTemplate } from "./verticals/registry";
import { notifyBusinessOwner } from "./vigilante";

interface Env {
  DB: D1Database;
  VECTORIZE: VectorizeIndex;
  OPENAI_API_KEY: string;
  GOOGLE_OAUTH_CLIENT_ID: string;
  GOOGLE_OAUTH_CLIENT_SECRET: string;
}

interface ReplyRequest extends ConversationRef {
  userText: string;
  verticalId: string;
  // Agencia ("velocidad de respuesta"): si se manda (>0), este mensaje se
  // encola junto con los que lleguen en los próximos `bufferSeconds` y se
  // procesan juntos como un solo turno, en vez de responder de inmediato
  // — para no contestarle por partes a alguien que está escribiendo
  // varios mensajes seguidos (común en apps de mensajería tipo Telegram).
  // El agente NUNCA decide esto mirando el nombre del canal — es el
  // llamador quien sabe si puede recibir la respuesta después por su
  // cuenta (push, ej. Telegram) o necesita la respuesta en la misma
  // petición (ej. el widget de sitio web, que por eso nunca manda esto).
  bufferSeconds?: number;
  // Backlog de Agencia (padel, Fase 1): quién escribió ESTE mensaje en
  // particular — normalmente igual a chatId (una conversación 1:1 es su
  // propio remitente), pero distinto cuando la conversación es un GRUPO de
  // Telegram compartido (ej. la convocatoria de un torneo), donde chatId es
  // el grupo pero cada jugador tiene su propio id individual. Solo lo usan
  // las tools de torneo (identidad real del jugador para inscripción/
  // cancelación e intento de DM privado) — el resto del agente ni lo mira.
  senderId?: string;
  // CRM: id del botón que tocó el cliente (flujos, recordatorios).
  payload?: string;
  // CRM: nombre del perfil en el canal, si el canal lo da.
  profileName?: string;
}

const MAX_TOOL_ROUNDS = 3;

const PENDING_TEXTS_KEY = "pendingTexts";
const PENDING_REF_KEY = "pendingRef";
const PENDING_VERTICAL_KEY = "pendingVerticalId";
const PENDING_SENDER_KEY = "pendingSenderId";

function sumUsage(a: LLMUsage, b: LLMUsage): LLMUsage {
  return { promptTokens: a.promptTokens + b.promptTokens, completionTokens: a.completionTokens + b.completionTokens };
}

// D2/D1: un Durable Object por conversación (tenantId:channel:chatId) —
// serializa la memoria de esa conversación y delega la persistencia a D1.
export class ConversationAgent {
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const { tenantId, channel, chatId, userText, verticalId, bufferSeconds, senderId, payload, profileName } = (await request.json()) as ReplyRequest;
    const ref: ConversationRef = { tenantId, channel, chatId };
    const template = getVerticalTemplate(verticalId);
    const resolvedSenderId = senderId ?? chatId;

    // CRM: en un grupo el chat no es una persona, así que no genera contacto
    // ni dispara flujos. Si el CRM falla, el bot sigue contestando igual.
    const isGroup = resolvedSenderId !== chatId;
    let inbound: { contact: Contact; isNew: boolean } | null = null;
    if (!isGroup && channel !== "debug") {
      try {
        inbound = await touchInbound(this.env.DB, ref, profileName);
      } catch (err) {
        console.error("CRM: no se pudo registrar el contacto:", err);
      }
    }

    // Etapa 6 (CORE): mientras la conversación esté en handoff, el bot deja
    // de auto-responder — solo registra el mensaje para que lo vea un humano.
    if (await isPaused(this.env.DB, ref)) {
      await appendMessage(this.env.DB, ref, { role: "user", content: userText });
      // Con una persona a cargo el bot no contesta, pero una baja o una
      // confirmación de cita se registra de todos modos.
      if (inbound) {
        if (isOptOut(userText)) await updateContact(this.env.DB, tenantId, inbound.contact.id, { optedOut: true });
        else if (payload) await handleReminderReply(this.env.DB, inbound.contact, userText, payload);
      }
      return Response.json({ replyText: null });
    }

    // Agencia ("palabras de handoff editables por tenant"): solo se lee
    // tenantSettings aquí si el vertical realmente tiene handoffHuman
    // habilitado — un vertical sin esa tool no gasta esta lectura extra.
    const customHandoffKeywords = template.toolsEnabled.includes("handoffHuman")
      ? (await getTenantSettings(this.env.DB, tenantId)).customHandoffKeywords
      : [];

    if (
      !payload &&
      template.toolsEnabled.includes("handoffHuman") &&
      (detectsHandoffRequest(userText, customHandoffKeywords) || detectsUrgentSentiment(userText))
    ) {
      await appendMessage(this.env.DB, ref, { role: "user", content: userText });
      await createHandoff(this.env.DB, ref, userText);
      await appendMessage(this.env.DB, ref, { role: "assistant", content: HANDOFF_REPLY_MESSAGE });
      await logToolCall(this.env.DB, tenantId, "handoffHuman");
      // Etapa 10 (superpower "Vigilante"): avisa al dueño en tiempo real —
      // antes de esto, un handoff pasaba en silencio hasta que alguien
      // revisara /admin o /console.
      await notifyBusinessOwner(this.env.DB, ref, userText);
      return Response.json({ replyText: HANDOFF_REPLY_MESSAGE });
    }

    if (inbound) {
      const replies: OutMessage[] = [];
      try {
        const push = await this.buildPush(ref, replies);
        const result = await handleCrmInbound(this.env.DB, ref, inbound.contact, inbound.isNew, { text: userText, payload }, push);
        if (result.kind === "handled") return Response.json(inlineReply(replies));
        if (result.kind === "ai") {
          const aiText = await this.runAgentTurn(ref, verticalId, result.prompt, resolvedSenderId, false);
          if (replies.length === 0) return Response.json({ replyText: aiText });
          return Response.json(inlineReply([...replies, { text: aiText }]));
        }
      } catch (err) {
        // Si ya salió algo hacia el cliente no se le contesta otra vez.
        console.error("CRM: falló el flujo, sigue la IA:", err);
        if (replies.length > 0) return Response.json(inlineReply(replies));
      }
    }

    if (bufferSeconds && bufferSeconds > 0) {
      const pending = (await this.state.storage.get<string[]>(PENDING_TEXTS_KEY)) ?? [];
      pending.push(userText);
      await this.state.storage.put(PENDING_TEXTS_KEY, pending);
      await this.state.storage.put(PENDING_REF_KEY, ref);
      await this.state.storage.put(PENDING_VERTICAL_KEY, verticalId);
      // Backlog (padel, Fase 1): último remitente del lote gana — en un
      // grupo, si dos personas distintas quedan en el mismo lote de 12s, la
      // tool de torneo termina asociando la inscripción al último remitente
      // conocido; no es perfecto, pero degrada bien: sin un senderId claro
      // el aviso de promoción de lista de espera simplemente cae de vuelta a
      // avisar en el grupo en vez de un DM privado (mismo comportamiento que
      // ya tiene el fallback por diseño).
      await this.state.storage.put(PENDING_SENDER_KEY, resolvedSenderId);
      await this.state.storage.setAlarm(Date.now() + bufferSeconds * 1000);
      return Response.json({ replyText: null });
    }

    const replyText = await this.runAgentTurn(ref, verticalId, userText, resolvedSenderId);
    return Response.json({ replyText });
  }

  // Canales con push: el mensaje sale de inmediato por el proveedor. Sitio
  // web: se acumula en `inline` y viaja en la respuesta HTTP.
  private async buildPush(ref: ConversationRef, inline: OutMessage[]): Promise<(msg: OutMessage) => Promise<void>> {
    const provider = getChannelProvider(ref.channel);
    const externalId = provider && !provider.synchronous ? await getChannelExternalId(this.env.DB, ref.tenantId, ref.channel) : null;
    if (!provider || !externalId) {
      return async (msg) => {
        inline.push(msg);
      };
    }
    return async (msg) => {
      if (msg.photoUrl && provider.sendPhoto) await provider.sendPhoto(externalId, ref.chatId, msg.photoUrl);
      await sendWithButtons(provider, externalId, ref.chatId, msg);
    };
  }

  // Dispara cuando se cumple la ventana de espera de un mensaje encolado.
  // La respuesta ya no tiene a quién devolvérsela por HTTP (esa petición
  // terminó hace rato) — se empuja por el ChannelProvider real del canal.
  async alarm(): Promise<void> {
    const pending = await this.state.storage.get<string[]>(PENDING_TEXTS_KEY);
    const ref = await this.state.storage.get<ConversationRef>(PENDING_REF_KEY);
    const verticalId = await this.state.storage.get<string>(PENDING_VERTICAL_KEY);
    const senderId = await this.state.storage.get<string>(PENDING_SENDER_KEY);
    await this.state.storage.delete(PENDING_TEXTS_KEY);
    await this.state.storage.delete(PENDING_REF_KEY);
    await this.state.storage.delete(PENDING_VERTICAL_KEY);
    await this.state.storage.delete(PENDING_SENDER_KEY);
    if (!pending || pending.length === 0 || !ref || !verticalId) return;

    // Pudo pausarse mientras esperábamos (ej. un mensaje posterior en el
    // mismo lote pidió un humano, o alguien respondió manual desde /console).
    if (await isPaused(this.env.DB, ref)) return;

    const combinedText = pending.join("\n");
    const replyText = await this.runAgentTurn(ref, verticalId, combinedText, senderId ?? ref.chatId);
    if (!replyText) return;

    // best-effort: para cuando dispara el alarm ya se borró el estado
    // pendiente (a propósito, para no reintentar un LLM/tool-call real si
    // Cloudflare reintenta la alarm) — si el push falla, la respuesta ya
    // quedó guardada en `messages`, solo no le llegó al cliente por Telegram.
    try {
      const provider = getChannelProvider(ref.channel);
      const externalId = provider ? await getChannelExternalId(this.env.DB, ref.tenantId, ref.channel) : null;
      if (provider && externalId) {
        await provider.sendMessage(externalId, ref.chatId, replyText);
      }
    } catch {
      // best-effort — ver comentario arriba.
    }
  }

  // Núcleo del agente (RAG, calendario, LLM, tools) — el mismo para una
  // respuesta inmediata que para una encolada, `userText` ya viene
  // combinado si hubo buffer. Extraído a método propio para que fetch()
  // y alarm() lo compartan sin duplicar lógica.
  // storeUser = false cuando un flujo ya guardó lo que tocó el cliente y
  // `userText` es la instrucción equivalente para la IA.
  private async runAgentTurn(ref: ConversationRef, verticalId: string, userText: string, senderId: string, storeUser = true): Promise<string> {
    const { tenantId, channel } = ref;
    const template = getVerticalTemplate(verticalId);

    const history = await getHistory(this.env.DB, ref);
    const historyMessages: LLMMessage[] = history.map((m) => ({ role: m.role, content: m.content }));

    // Etapa 7 (D6): la tool "searchKb" solo corre si el Vertical Template
    // del tenant la tiene habilitada — un vertical sin KB no gasta en
    // embeddings ni en Vectorize.
    let kbMatches: KbMatch[] | null = null;
    if (template.toolsEnabled.includes("searchKb")) {
      const { embedding: queryEmbedding, totalTokens: embeddingTokens } = await embedText(this.env.OPENAI_API_KEY, userText);
      await logUsage(this.env.DB, {
        tenantId,
        channel,
        model: "text-embedding-3-small",
        usage: { promptTokens: embeddingTokens, completionTokens: 0 },
      });
      kbMatches = await searchKb(this.env.VECTORIZE, queryEmbedding, tenantId);
      // Etapa 10 (superpower "Mejoras"): ninguna respuesta con confianza en
      // la KB — se registra para que el dueño sepa qué le falta agregar. El
      // bot nunca "aprende solo" de esto, la decisión de qué agregar es
      // siempre humana (mismo principio que el blindaje anti-invento).
      if (!hasRelevantMatch(kbMatches)) {
        await recordKbGap(this.env.DB, tenantId, userText);
      }
    }

    // Etapa 10 (Fase B): calendario solo se ofrece como tool si el vertical
    // lo tiene habilitado Y el tenant ya conectó su propio Google Calendar.
    let calendarProvider: GoogleCalendarProvider | null = null;
    const wantsCalendar =
      template.toolsEnabled.includes("checkAvailability") || template.toolsEnabled.includes("bookAppointment");
    if (wantsCalendar) {
      // ponytail: un refresh token revocado/expirado nunca debe tumbar todo
      // el turno del agente (bloqueaba TODOS los canales del tenant) — se
      // trata igual que "sin calendario conectado" (calendarProvider null).
      try {
        const connection = await getValidAccessToken(
          this.env.DB,
          this.env.GOOGLE_OAUTH_CLIENT_ID,
          this.env.GOOGLE_OAUTH_CLIENT_SECRET,
          tenantId,
        );
        if (connection) {
          calendarProvider = new GoogleCalendarProvider(connection.accessToken, connection.calendarId);
        }
      } catch (err) {
        console.error(`Calendar OAuth falló para tenant ${tenantId}:`, err);
      }
    }

    // Etapa 8.5: config en caliente (tono/idioma/moneda/override de prompt),
    // sin redeploy — se lee en cada request, no hay caché.
    const tenantSettings = await getTenantSettings(this.env.DB, tenantId);
    let systemPrompt = buildSystemPrompt(
      template.promptBase,
      kbMatches,
      tenantSettings,
      calendarProvider !== null,
      userText,
    );

    // CRM: la IA conoce la ficha del cliente y puede completarla. Nunca en
    // grupos (la ficha de una persona no se comparte con los demás).
    let crm: { contact: Contact; settings: CrmSettings } | null = null;
    if (senderId === ref.chatId && channel !== "debug") {
      try {
        const contact = await getContactByRef(this.env.DB, ref);
        if (contact) {
          crm = { contact, settings: await getCrmSettings(this.env.DB, tenantId) };
          systemPrompt += await buildContactContext(this.env.DB, contact, crm.settings);
        }
      } catch (err) {
        console.error("CRM: no se pudo leer la ficha:", err);
        crm = null;
      }
    }

    // Agencia (Fase 2b: catálogo con fotos) — capacidad independiente del
    // calendario: tienda/cafetería no tienen agenda pero sí pueden tener
    // catálogo, e inmobiliaria/restaurante pueden tener ambas cosas a la
    // vez. channelProvider/externalId solo se resuelven si hace falta (un
    // tenant sin catálogo no paga esa lectura extra de D1).
    const wantsCatalog = template.toolsEnabled.includes("searchCatalog");
    const catalogChannelProvider = wantsCatalog ? getChannelProvider(channel) : null;
    const catalogExternalId = wantsCatalog ? await getChannelExternalId(this.env.DB, tenantId, channel) : null;

    // Backlog de Agencia (padel, Fase 1: "Convocador Bot") — capacidad
    // independiente del calendario/catálogo, sin dependencia OAuth como el
    // calendario. channelProvider/externalId solo se resuelven si hace
    // falta (los necesita el aviso de promoción de lista de espera).
    const wantsTournamentRoster = template.toolsEnabled.includes("registerForTournament");
    const tournamentChannelProvider = wantsTournamentRoster ? getChannelProvider(channel) : null;
    const tournamentExternalId = wantsTournamentRoster ? await getChannelExternalId(this.env.DB, tenantId, channel) : null;

    const llm = new OpenAIProvider(this.env.OPENAI_API_KEY);
    const messages = buildMessages(systemPrompt, historyMessages, userText);
    const tools = [
      ...(calendarProvider ? [...buildCalendarTools(tenantSettings.staffMembers), RECORD_FEEDBACK_TOOL] : []),
      ...(wantsCatalog ? [SEARCH_CATALOG_TOOL] : []),
      ...(wantsTournamentRoster
        ? [CHECK_TOURNAMENT_STATUS_TOOL, REGISTER_FOR_TOURNAMENT_TOOL, CANCEL_TOURNAMENT_REGISTRATION_TOOL, CONFIRM_ATTENDANCE_TOOL]
        : []),
      ...(crm ? [buildSaveContactTool(crm.settings)] : []),
    ];

    let completion = await llm.complete(messages, tools.length > 0 ? tools : undefined);
    let usage = completion.usage;

    // Una vuelta de tool-calling: si el modelo pidió herramientas, las
    // ejecutamos contra el proveedor real (calendario, catálogo y/o torneo) y
    // le devolvemos los resultados para que dé la respuesta final en texto.
    // Excepción: si SOLO guardó datos en la ficha, todavía puede necesitar la
    // agenda en el mismo turno, así que conserva las herramientas. No se
    // persisten los pasos intermedios en `messages`, solo el mensaje final.
    let conversation = messages;
    for (let round = 0; completion.toolCalls.length > 0 && tools.length > 0 && round < MAX_TOOL_ROUNDS; round += 1) {
      const toolResultMessages: LLMMessage[] = [];
      for (const toolCall of completion.toolCalls) {
        // Log de auditoría — sin esto, depurar "por qué dijo tal horario"
        // significa adivinar (ya nos pasó). Visible con `wrangler tail`.
        console.log("tool call", tenantId, toolCall.name, toolCall.arguments);
        await logToolCall(this.env.DB, tenantId, toolCall.name);
        const result =
          toolCall.name === "saveContactInfo" && crm
            ? await executeSaveContactTool(this.env.DB, crm.contact, crm.settings, toolCall.arguments)
            : toolCall.name === "recordAppointmentFeedback"
            ? await executeFeedbackTool(this.env.DB, ref, toolCall.arguments)
            : toolCall.name === "searchCatalog"
              ? await executeSearchCatalogTool(this.env.DB, tenantId, toolCall.arguments, catalogChannelProvider, catalogExternalId, ref.chatId)
              : toolCall.name === "checkTournamentStatus"
                ? await executeCheckTournamentStatusTool(this.env.DB, ref, senderId, tenantSettings.timezone, toolCall.arguments)
                : toolCall.name === "registerForTournament"
                  ? await executeRegisterForTournamentTool(this.env.DB, ref, senderId, toolCall.arguments)
                  : toolCall.name === "cancelTournamentRegistration"
                    ? await executeCancelTournamentRegistrationTool(
                        this.env.DB,
                        ref,
                        senderId,
                        tournamentChannelProvider,
                        tournamentExternalId,
                        toolCall.arguments,
                      )
                    : toolCall.name === "confirmAttendance"
                      ? await executeConfirmAttendanceTool(this.env.DB, ref, senderId, toolCall.arguments)
                      : calendarProvider
                        ? await executeCalendarTool(
                            toolCall.name,
                            toolCall.arguments,
                            calendarProvider,
                            tenantSettings.timezone,
                            tenantSettings.businessHours,
                            tenantSettings.staffMembers,
                          )
                        : JSON.stringify({ error: `Tool desconocida: ${toolCall.name}` });
        console.log("tool result", tenantId, toolCall.name, result);
        toolResultMessages.push({ role: "tool", content: result, toolCallId: toolCall.id });

        // Etapa 10 (superpower "Recupera no-shows"): guarda un rastro local
        // de la cita agendada — Google Calendar no nos da de vuelta el
        // chat_id/canal necesario para recontactar al cliente después.
        if (toolCall.name === "bookAppointment") {
          await recordAppointmentFromToolCall(this.env.DB, ref, toolCall.arguments, result, tenantSettings.timezone);
          if (crm) await this.syncBooking(crm.contact, toolCall.arguments, result);
        }
      }

      conversation = [...conversation, { role: "assistant", content: completion.text, toolCalls: completion.toolCalls }, ...toolResultMessages];
      const onlySavedContact = completion.toolCalls.every((t) => t.name === "saveContactInfo");
      const followUp = await llm.complete(conversation, onlySavedContact && round < MAX_TOOL_ROUNDS - 1 ? tools : undefined);
      usage = sumUsage(usage, followUp.usage);
      completion = followUp;
    }

    if (storeUser) await appendMessage(this.env.DB, ref, { role: "user", content: userText });
    await appendMessage(this.env.DB, ref, { role: "assistant", content: completion.text });
    await logUsage(this.env.DB, { tenantId, channel, model: llm.model, usage });

    return completion.text;
  }

  // Cita agendada por la IA: completa la ficha, mueve el embudo y arranca los
  // flujos de "cita agendada". Best-effort: la cita ya existe en el calendario.
  private async syncBooking(contact: Contact, rawArguments: string, rawResult: string): Promise<void> {
    try {
      if (!(JSON.parse(rawResult) as { ok?: boolean }).ok) return;
      const args = JSON.parse(rawArguments) as { attendeeName?: string; attendeeContact?: string; attendeeEmail?: string };
      await onAppointmentBooked(this.env.DB, contact, { name: args.attendeeName, contact: args.attendeeContact, email: args.attendeeEmail });
      await startAppointmentFlows(this.env.DB, contact.tenantId, contact.id);
    } catch (err) {
      console.error("CRM: no se pudo registrar la cita en la ficha:", err);
    }
  }
}

// replyText es lo que leen los llamadores que solo entienden texto; replies
// conserva los botones para el widget.
function inlineReply(replies: OutMessage[]): { replyText: string | null; replies: OutMessage[] } {
  return { replyText: replies.length ? replies.map(numberedOptions).join("\n\n") : null, replies };
}
