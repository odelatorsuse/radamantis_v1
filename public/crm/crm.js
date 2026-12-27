// CRM de la consola del cliente. Consume solo /api/client/*; todo texto que
// viene de clientes se pinta con textContent (vía h()), nunca como HTML.
(function () {
  "use strict";

  let api; // (path, options) => Promise, con la sesión ya puesta
  let goTab;
  let caps = {};
  let settings = null;

  // --- Utilidades --------------------------------------------------------

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key.startsWith("on")) el.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === "style") el.style.cssText = value;
      else if (key === "class") el.className = value;
      else if (key in el && typeof value !== "string") el[key] = value;
      else if (key === "value") el.value = value;
      else el.setAttribute(key, value === true ? "" : value);
    }
    el.append(...visible(children));
    return el;
  }

  // null y false permiten escribir `condición && nodo` sin pintar texto suelto.
  const visible = (children) => children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
  const fill = (el, ...children) => el.replaceChildren(...visible(children));

  const $ = (id) => document.getElementById(id);
  const send = (method, path, body) => api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const parseDate = (value) => new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z");
  const fmt = (value, options) => parseDate(value).toLocaleString("es-MX", options);
  const shortDate = (value) => fmt(value, { day: "numeric", month: "short" });
  const dateTime = (value) => fmt(value, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const plural = (n, one, many) => `${n.toLocaleString("es-MX")} ${n === 1 ? one : many}`;

  function ago(value) {
    const minutes = Math.floor((Date.now() - parseDate(value)) / 60000);
    if (minutes < 1) return "ahora";
    if (minutes < 60) return `${minutes} min`;
    if (minutes < 1440) return `${Math.floor(minutes / 60)} h`;
    if (minutes < 10080) return `${Math.floor(minutes / 1440)} d`;
    return shortDate(value);
  }

  const CHANNELS = { telegram: "Telegram", whatsapp: "WhatsApp", whatsapp_qr: "WhatsApp (QR)", facebook: "Messenger", instagram: "Instagram", web: "Sitio web" };
  const channelName = (id) => CHANNELS[id] || id;
  const contactName = (c) => c.name || c.phone || `Contacto ${String(c.chatId).slice(-6)}`;
  const since = (value) => (Date.now() - parseDate(value) < 60000 ? "ahora" : `hace ${ago(value)}`);

  function icon(path) {
    const holder = h("span", { class: "c-icon", "aria-hidden": "true" });
    holder.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
    return holder;
  }
  const ICONS = {
    people: "M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M20 20v-1.5a3.5 3.5 0 0 0-2.6-3.4M15.5 4.2a3.5 3.5 0 0 1 0 6.6",
    chat: "M4 5h16v11H8l-4 4V5z",
    calendar: "M4 6h16a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3 11h18M8 3v4M16 3v4",
    check: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.5l2.7 2.7L16 9.5",
    bell: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
    megaphone: "M4 10v4h3l8 5V5L7 10H4zM18.5 9a4 4 0 0 1 0 6",
    back: "M15 5l-7 7 7 7",
    person: "M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M5 20c0-3.5 3-6 7-6s7 2.5 7 6",
    section: "M4 6h16M4 12h16M4 18h10",
  };
  const badge = (path) => h("span", { class: "c-badge" }, icon(path));

  // Logos propios (public/ui/channel-icons.js), nunca texto de un cliente.
  function channelLogo(id, cls = "ch") {
    if (!window.RadIcons[id]) return null;
    const el = h("span", { class: cls, title: channelName(id) });
    el.innerHTML = window.RadIcons[id];
    return el;
  }

  // Iniciales con un color que siempre es el mismo para la misma persona.
  function avatar(c, big) {
    const name = contactName(c);
    const letters = c.name ? name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join("").toUpperCase() : "";
    let hue = 0;
    for (const ch of name) hue = (hue * 31 + ch.codePointAt(0)) % 360;
    return h("span", { class: `c-avatar${big ? " big" : ""}`, style: `--h:${hue}`, "aria-hidden": "true" }, letters || icon(ICONS.person), channelLogo(c.channel));
  }
  const person = (c, sub, name) => h("div", { class: "c-person" }, avatar(c), h("div", {}, h("div", { class: "c-ellipsis" }, name || h("strong", {}, contactName(c))), sub && h("div", { class: "c-muted c-ellipsis" }, sub)));

  const empty = (path, title, text, action) => h("div", { class: "c-empty" }, badge(path), h("h3", {}, title), h("p", {}, text), action);

  // Las etapas las edita el negocio: las conocidas tienen color fijo y las
  // demás toman uno según su lugar.
  const STAGE_COLORS = { nuevo: "#3B82F6", interesado: "#8B5CF6", agendado: "#F59E0B", cliente: "#10B981", perdido: "#7C8AA5" };
  const stageColor = (id) => STAGE_COLORS[id] || ["#06B6D4", "#EC4899", "#84CC16", "#F97316"][Math.max(0, settings.stages.findIndex((s) => s.id === id)) % 4];
  const stageChip = (id) => h("span", { class: "c-stage", style: `--c:${stageColor(id)}` }, stageLabel(id));

  const stageLabel = (id) => (settings.stages.find((s) => s.id === id) || { label: id }).label;

  let toastTimer;
  function toast(message, bad) {
    document.querySelectorAll(".c-toast").forEach((t) => t.remove());
    const el = h("div", { class: `c-toast${bad ? " bad" : ""}`, role: "status" }, message);
    document.body.append(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), bad ? 6000 : 2600);
  }
  const fail = (err) => {
    if (err.message !== "unauthorized") toast(err.message, true);
  };

  // Ejecuta y avisa; deshabilita el botón para no mandar dos veces.
  const action = (fn) => async (event) => {
    const button = event && event.currentTarget;
    if (button && "disabled" in button) button.disabled = true;
    try {
      await fn(event);
    } catch (err) {
      fail(err);
    } finally {
      if (button && "disabled" in button) button.disabled = false;
    }
  };

  const button = (label, onClick, cls = "btn-secondary", extra = {}) => h("button", { type: "button", class: cls, onClick: action(onClick), ...extra }, label);
  const field = (label, control, hint) => h("label", { class: "c-field" }, h("span", {}, label), control, hint && h("small", { class: "c-muted" }, hint));
  const select = (options, value, onChange, extra = {}) =>
    h("select", { onChange: onChange && ((e) => onChange(e.target.value)), ...extra }, options.map(([v, label]) => h("option", { value: v, selected: v === value }, label)));
  const head = (title, sub, ...actions) => h("div", { class: "c-head" }, h("div", {}, h("h1", { class: "page-title" }, title), h("p", { class: "page-sub" }, sub)), h("div", { class: "c-row" }, actions));

  function overlay(cls, content, label) {
    const previous = document.activeElement;
    const close = () => {
      root.remove();
      document.removeEventListener("keydown", onKey);
      if (previous && previous.focus) previous.focus();
    };
    const onKey = (e) => e.key === "Escape" && close();
    const box = h("div", { role: "dialog", "aria-modal": "true", "aria-label": label, tabindex: "-1" });
    const root = h("div", { class: cls, onMousedown: (e) => e.target === root && close() }, box);
    box.append(...visible([content(close)]));
    document.addEventListener("keydown", onKey);
    document.body.append(root);
    box.focus();
    return close;
  }
  const modal = (title, content) =>
    overlay("c-modal", (close) => [h("div", { class: "c-row nowrap", style: "justify-content:space-between;margin-bottom:14px" }, h("h3", {}, title), h("button", { class: "c-x", "aria-label": "Cerrar", onClick: close }, "×")), content(close)], title);

  const reloadSettings = async () => (settings = await api("/crm/settings"));
  const goContacts = (filter) => {
    contactFilter = { ...filter };
    goTab("contactos");
  };

  // --- Inicio ------------------------------------------------------------

  async function loadHome() {
    const root = $("crm-inicio");
    const week = $("weekPanel");
    const [o, health, flows, kb, agenda] = await Promise.all([api("/crm/overview"), api("/health"), api("/crm/flows"), api("/kb"), caps.bookingEnabled ? api("/appointments") : { upcoming: [] }]);
    const a = o.appointments;
    const known = a.attended30d + a.missed30d;
    const tile = (path, value, label, hint, onClick) =>
      h("button", { class: "metric", onClick }, h("div", { class: "label" }, label), badge(path), h("div", { class: "value" }, value), h("div", { class: "hint" }, hint));
    const max = Math.max(1, ...o.funnel.map((s) => s.count));

    const steps = [
      [health.health.channels.length > 0, "Conectar un canal", "WhatsApp, Instagram, Facebook, Telegram o tu sitio.", () => goTab("canales")],
      [kb.documents.length > 0, "Cargar precios, horarios y servicios", "El asistente solo contesta con lo que le enseñes.", () => goTab("conocimiento")],
      caps.bookingEnabled && [health.health.calendarConnected, "Conectar Google Calendar", "Para que el asistente agende solo.", () => goTab("canales")],
      caps.bookingEnabled && [settings.remindersEnabled, "Activar recordatorios de cita", "Reducen las inasistencias.", () => goTab("citas")],
      [flows.flows.some((f) => f.active), "Activar tu primera automatización", "Hay plantillas listas para tu giro.", () => goTab("automatizacion")],
    ].filter(Boolean);
    const pending = steps.filter((s) => !s[0]).length;

    fill(root,
      pending > 0 &&
        h(
          "details",
          { class: "panel c-start", open: pending === steps.length },
          h("summary", {}, h("div", { class: "c-grow" }, h("h3", {}, "Primeros pasos"), h("div", { class: "c-progress" }, h("div", { style: `width:${(100 * (steps.length - pending)) / steps.length}%` })), h("div", { class: "c-muted" }, `${steps.length - pending} de ${steps.length} listos. Sigue: ${steps.find((s) => !s[0])[1].replace(/^./, (c) => c.toLowerCase())}`))),
          steps.map(([done, title, hint, go]) =>
            h(
              "div",
              { class: "c-list-item" },
              h("span", { class: `c-check${done ? " done" : ""}` }, done ? "✓" : ""),
              h("div", { class: "c-grow" }, h("div", {}, title), !done && h("div", { class: "c-muted" }, hint)),
              !done && button("Configurar", go, "btn-secondary c-small"),
            ),
          ),
        ),
      h(
        "div",
        { class: "metrics" },
        tile(ICONS.people, o.contacts.new30d.toLocaleString("es-MX"), "Contactos nuevos", "últimos 30 días", () => goContacts({})),
        tile(ICONS.chat, o.contacts.active30d.toLocaleString("es-MX"), "Escribieron este mes", `de ${o.contacts.total.toLocaleString("es-MX")} contactos`, () => goTab("bandeja")),
        caps.bookingEnabled && tile(ICONS.calendar, String(a.next7d), "Citas en 7 días", a.next7d ? `${a.confirmed7d} confirmadas` : "sin citas próximas", () => goTab("citas")),
        caps.bookingEnabled && tile(ICONS.check, known ? `${Math.round((100 * a.attended30d) / known)}%` : "Sin datos", "Asistencia a citas", known ? `${a.attended30d} de ${known} en 30 días` : "márcala en Citas", () => goTab("citas")),
      ),
      h(
        "div",
        { class: "c-cols" },
        week,
        h(
          "div",
          { class: "panel" },
          h("div", { class: "c-panel-head" }, h("h3", {}, "Esperan que les contestes"), o.needsAttention.length > 0 && h("span", { class: "c-chip warn" }, String(o.needsAttention.length))),
          o.needsAttention.length === 0
            ? h("p", { class: "empty" }, "Nadie. El asistente está atendiendo todo.")
            : o.needsAttention.slice(0, 5).map((n) => h("div", { class: "c-list-item" }, h("div", { class: "c-grow" }, person(n, `${channelName(n.channel)} · ${since(n.createdAt)}`)), button("Abrir", () => openChat(n.channel, n.chatId), "btn-secondary c-small"))),
        ),
      ),
      h(
        "div",
        { class: "c-cols" },
        h(
          "div",
          { class: "panel" },
          h("div", { class: "c-panel-head" }, h("h3", {}, "Tu embudo"), h("button", { class: "c-link", onClick: () => goTab("embudo") }, "Ver embudo")),
          h(
            "div",
            { class: "c-funnel" },
            o.funnel.map((s) => [
              h("button", { onClick: () => goContacts({ stages: [s.id] }) }, stageChip(s.id)),
              h("div", { class: "track", title: `${s.label}: ${plural(s.count, "contacto", "contactos")}` }, h("div", { class: "c-bar", style: `width:${(100 * s.count) / max}%;--c:${stageColor(s.id)}` })),
              h("strong", {}, s.count.toLocaleString("es-MX")),
            ]),
          ),
        ),
        caps.bookingEnabled &&
          h(
            "div",
            { class: "panel" },
            h("div", { class: "c-panel-head" }, h("h3", {}, "Próximas citas"), h("button", { class: "c-link", onClick: () => goTab("citas") }, "Ver todas")),
            agenda.upcoming.length === 0
              ? h("p", { class: "empty" }, "No hay citas próximas.")
              : agenda.upcoming.slice(0, 4).map((x) => h("div", { class: "c-list-item" }, h("div", { class: "c-grow" }, person({ name: x.attendeeName, channel: x.channel, chatId: x.chatId }, `${dateTime(x.startUtc)} · ${x.summary}`)), appointmentChip(x))),
          ),
      ),
    );
  }

  // --- Bandeja -----------------------------------------------------------

  let conversations = [];
  let inboxFilter = "todas";
  let inboxQuery = "";
  let chat = null; // { channel, chatId }
  let threadSignature = "";

  const chatPath = (c, suffix) => `/conversations/${encodeURIComponent(c.channel)}/${encodeURIComponent(c.chatId)}/${suffix}`;
  const sameChat = (a, b) => a && b && a.channel === b.channel && a.chatId === b.chatId;

  function openChat(channel, chatId) {
    chat = { channel, chatId };
    threadSignature = "";
    goTab("bandeja");
  }

  async function loadConversations() {
    conversations = (await api("/conversations")).conversations;
    const waiting = conversations.filter((c) => c.paused && c.unanswered).length || "";
    $("navInboxCount").textContent = $("tabInboxCount").textContent = waiting;
    if ($("inboxItems")) paintInboxList();
  }

  const botState = (paused) => h("span", { class: `state ${paused ? "warn" : "ok"}` }, paused ? "Pausada" : "EN LÍNEA");

  function paintInboxList() {
    const q = inboxQuery.trim().toLowerCase();
    const list = conversations.filter(
      (c) => (inboxFilter === "todas" || (inboxFilter === "mias" ? c.paused : c.unanswered)) && (!q || `${contactName(c)} ${c.chatId} ${c.lastMessage}`.toLowerCase().includes(q)),
    );
    fill($("inboxItems"),
      ...(list.length
        ? list.map((c) =>
            h(
              "button",
              { class: `c-conv${sameChat(c, chat) ? " on" : ""}${c.unanswered ? " unread" : ""}`, onClick: () => ((chat = { channel: c.channel, chatId: c.chatId }), (threadSignature = ""), paintInboxList(), loadThread().catch(fail)) },
              avatar(c),
              h(
                "span",
                { class: "c-grow" },
                h("span", { class: "l1" }, h("span", { class: "c-ellipsis" }, contactName(c)), h("time", { title: dateTime(c.lastMessageAt) }, ago(c.lastMessageAt))),
                h("span", { class: "l2" }, h("span", { class: "c-ellipsis" }, c.lastMessage), c.unanswered && h("span", { class: "c-dot", title: "Sin responder" })),
                botState(c.paused),
              ),
            ),
          )
        : [h("p", { class: "empty", style: "padding:20px" }, conversations.length ? "Nada con ese filtro." : "Aquí aparecerán las conversaciones de todos tus canales.")]),
    );
  }

  async function loadInbox() {
    const root = $("crm-bandeja");
    if (!$("inboxItems")) {
      const filters = [["todas", "Todas"], ["pendientes", "Sin responder"], ["mias", "Pausadas"]];
      const seg = h("div", { class: "c-seg" });
      const paintSeg = () =>
        fill(seg, ...filters.map(([id, label]) => h("button", { class: inboxFilter === id ? "on" : "", "aria-pressed": String(inboxFilter === id), onClick: () => ((inboxFilter = id), paintSeg(), paintInboxList()) }, label)));
      paintSeg();
      fill(root,
        h(
          "div",
          { class: "c-inbox", id: "inbox" },
          h("div", { class: "c-inbox-list" }, h("div", { class: "c-inbox-tools" }, h("input", { type: "search", placeholder: "Buscar nombre o mensaje", "aria-label": "Buscar conversación", onInput: (e) => ((inboxQuery = e.target.value), paintInboxList()) }), seg), h("div", { class: "items", id: "inboxItems" })),
          h("div", { class: "c-thread", id: "inboxThread" }, h("p", { class: "empty", style: "margin:auto" }, "Elige una conversación para verla aquí.")),
          h("div", { class: "c-side", id: "inboxSide" }),
        ),
      );
    }
    await loadConversations();
    if (!chat && conversations.length && window.innerWidth > 800) chat = { channel: conversations[0].channel, chatId: conversations[0].chatId };
    paintInboxList();
    if (chat) await loadThread();
  }

  const SENDERS = { human: "Tú", flow: "Automatización", broadcast: "Difusión", reminder: "Recordatorio" };

  const nearEnd = (list) => list.scrollHeight - list.scrollTop - list.clientHeight < 700;

  // Se guarda fuera del hilo: el refresco automático lo vuelve a pintar.
  let attachment = null; // { chat, name, dataUri }

  // Busca el nodo cada vez: el hilo pudo repintarse mientras se leía la foto.
  function paintAttachment() {
    fill($("inboxAttach"), attachment && [
      h("img", { src: attachment.dataUri, alt: "" }),
      h("span", { class: "c-grow c-ellipsis" }, attachment.name),
      h("button", { type: "button", class: "c-x", "aria-label": "Quitar imagen", onClick: () => ((attachment = null), paintAttachment()) }, "×"),
    ]);
  }

  // Una foto de celular pesa varios MB; a 1280 px alcanza para un chat.
  async function readImage(file) {
    const bitmap = await createImageBitmap(file).catch(() => {
      throw new Error("Ese archivo no es una imagen que se pueda enviar");
    });
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = h("canvas", { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // JPEG no tiene transparencia.
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  }

  const EMOJIS = "😀 😊 😂 😍 🤗 🙏 👍 👏 🙌 💪 👌 👋 ❤️ 💙 🎉 ✨ ⭐ 🔥 ✅ 📍 📅 ⏰ 📞 💬 💳 🎁 🐶 🐱 🐾 🩺 💊 🦷 🍎 🥗 🎾 🏆".split(" ");

  // <details> da apertura, teclado y foco sin código propio.
  function emojiPicker(box) {
    const picker = h("details", { class: "c-emoji", onKeydown: (e) => e.key === "Escape" && ((picker.open = false), box.focus()) },
      h("summary", { class: "c-tool", title: "Emojis", "aria-label": "Emojis" }, icon("M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01")),
      h("div", {}, EMOJIS.map((e) => h("button", { type: "button", onClick: () => (box.setRangeText(e, box.selectionStart, box.selectionEnd, "end"), (picker.open = false), box.focus()) }, e))));
    return picker;
  }

  function attachButton(current) {
    const input = h("input", { type: "file", accept: "image/*", hidden: true, onChange: action(async () => {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      const dataUri = await readImage(file);
      if (!sameChat(current, chat)) return;
      attachment = { chat: current, name: file.name, dataUri };
      paintAttachment();
    }) });
    return [input, h("button", { type: "button", class: "c-tool", title: "Adjuntar imagen", "aria-label": "Adjuntar imagen", onClick: () => input.click() }, icon("M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"))];
  }

  async function loadThread(background) {
    const current = chat;
    const data = await api(`/crm/transcript/${encodeURIComponent(current.channel)}/${encodeURIComponent(current.chatId)}`);
    if (!sameChat(current, chat)) return;
    const last = data.messages[data.messages.length - 1];
    const signature = `${current.channel}:${current.chatId}:${last ? last.id : 0}:${data.paused}`;
    if (background && signature === threadSignature) return;
    const draft = background && $("inboxDraft") ? $("inboxDraft").value : "";
    const hadFocus = document.activeElement === $("inboxDraft");
    threadSignature = signature;

    const conv = conversations.find((c) => sameChat(c, current)) || current;
    const list = h("div", { class: "msg-list" });
    let day = "";
    for (const m of data.messages) {
      const d = fmt(m.createdAt, { weekday: "long", day: "numeric", month: "long" });
      if (d !== day) list.append(h("div", { class: "c-day" }, (day = d)));
      const time = fmt(m.createdAt, { hour: "2-digit", minute: "2-digit" });
      const sender = m.role === "user" ? "Usuario" : SENDERS[m.sentBy] || "Bot";
      list.append(
        h("div", { class: `msg ${m.role}${m.sentBy === "human" ? " human" : ""}` },
          h("div", { class: "who" }, h("strong", {}, sender), h("time", {}, time)),
          m.imageId ? h("a", { href: `/media/${m.imageId}`, target: "_blank", rel: "noopener" }, h("img", { src: `/media/${m.imageId}`, alt: "Imagen enviada", onLoad: () => nearEnd(list) && (list.scrollTop = list.scrollHeight) })) : m.content),
      );
    }

    const box = h("textarea", { id: "inboxDraft", rows: "2", placeholder: `Responder por ${channelName(current.channel)}`, "aria-label": "Tu respuesta" });
    box.value = draft;
    if (!sameChat(attachment?.chat, current)) attachment = null;
    const preview = h("div", { class: "c-attach", id: "inboxAttach" });

    let sending = false; // Enter no pasa por el botón, que es lo que action() bloquea.
    const submit = action(async () => {
      const text = box.value.trim();
      if (sending || (!text && !attachment)) return;
      sending = true;
      try {
        if (attachment) {
          await send("POST", chatPath(current, "send"), { image: attachment.dataUri });
          attachment = null;
          if (sameChat(current, chat)) paintAttachment();
        }
        if (text) await send("POST", chatPath(current, "send"), { text });
        box.value = "";
      } finally {
        sending = false;
      }
      if (!sameChat(current, chat)) return loadConversations();
      threadSignature = "";
      await Promise.all([loadThread(), loadConversations()]);
    });
    box.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        submit();
      }
    });
    const toggle = async () => {
      await send("POST", chatPath(current, data.paused ? "resume" : "pause"));
      threadSignature = "";
      await Promise.all([loadThread(), loadConversations()]);
    };

    $("inbox").classList.add("open");
    fill($("inboxThread"),
      h(
        "div",
        { class: "c-thread-head" },
        h("button", { class: "icon-btn c-back", "aria-label": "Volver a la lista", onClick: () => ((chat = null), $("inbox").classList.remove("open"), paintInboxList()) }, icon(ICONS.back)),
        avatar({ ...conv, channel: current.channel }),
        h("div", { class: "c-grow" }, data.contactId ? h("button", { class: "c-link", onClick: () => openContact(data.contactId) }, contactName(conv)) : h("strong", {}, contactName(conv)), h("div", { class: "c-row c-muted", style: "gap:8px;margin-top:2px" }, channelName(current.channel), botState(data.paused))),
        button(data.paused ? "Reactivar bot" : "Pausar bot", toggle, `${data.paused ? "btn-primary" : "btn-secondary"} c-small`),
        data.contactId && h("button", { class: "icon-btn c-info", "aria-label": "Ver ficha", onClick: () => openContact(data.contactId, () => loadConversations().catch(fail)) }, icon(ICONS.person)),
      ),
      list,
      data.windowOpen
        ? h("div", { class: "c-composer" }, preview, box, h("div", { class: "c-row nowrap" }, data.canSendImages && attachButton(current), emojiPicker(box), h("span", { class: "c-muted c-grow" }, data.paused ? "El bot está en pausa en este chat." : "Al enviar, el bot se pausa en este chat."), h("button", { type: "button", class: "btn-primary c-small", onClick: submit }, "Enviar")))
        : h(
            "div",
            { class: "c-composer closed" },
            h("div", { class: "c-note" }, `Pasaron más de 24 horas desde su último mensaje y ${channelName(current.channel)} ya no permite escribirle libremente. ${current.channel === "whatsapp" ? "Retoma la conversación con una plantilla aprobada." : "Podrás contestar cuando vuelva a escribir."}`),
            current.channel === "whatsapp" && data.contactId && h("div", {}, button("Enviar plantilla", () => openTemplateSend(data.contactId), "btn-primary c-small")),
          ),
    );
    if (data.windowOpen) paintAttachment();
    list.scrollTop = list.scrollHeight;
    if (hadFocus) box.focus();
    if (!background) await paintSide(data.contactId);
  }

  async function openTemplateSend(contactId) {
    let template = null;
    const picker = await window.RadChannels.approvedPicker((t) => (template = t));
    if (!picker) {
      toast("Todavía no tienes plantillas aprobadas. Créalas en Canales", true);
      return goTab("canales");
    }
    modal("Enviar plantilla", (close) =>
      h("div", { class: "c-stack" }, picker, h("div", {}, button("Enviar", async () => {
        if (!template) throw new Error("Elige una plantilla");
        if (template.params.some((p) => !p.trim())) throw new Error("Llena todos los datos de la plantilla");
        await send("POST", `/crm/contacts/${contactId}/send-template`, { template });
        close();
        toast("Enviada");
        threadSignature = "";
        await loadThread();
      }, "btn-primary"))),
    );
  }

  async function paintSide(contactId) {
    const side = $("inboxSide");
    if (!contactId) return fill(side, h("p", { class: "empty" }, "Este chat no tiene ficha (es un grupo o una prueba)."));
    fill(side, await contactCard(contactId, { compact: true, onChange: () => loadConversations().catch(fail) }));
  }

  // --- Ficha del contacto (panel de la bandeja y cajón lateral) ----------

  async function contactCard(id, opts = {}) {
    const root = h("div", { class: "c-card" });
    const paint = async () => {
      const { contact: c, notes, appointments, runs } = await api(`/crm/contacts/${id}`);
      const save = async (patch) => {
        await send("PUT", `/crm/contacts/${id}`, patch);
        toast("Guardado");
        if (opts.onChange) opts.onChange();
      };
      // Los campos se guardan al salir de cada uno; si el servidor rechaza el
      // valor se repinta con lo último guardado.
      const saver = (toPatch) => async (e) => {
        try {
          await save(toPatch(e.target.value));
        } catch (err) {
          fail(err);
          await paint();
        }
      };
      const text = (label, value, toPatch, type = "text") => field(label, h("input", { type, value: value || "", placeholder: "Agregar", onChange: saver(toPatch) }));
      const tagInput = h("input", { type: "text", placeholder: "Agregar etiqueta", list: "crmTags", "aria-label": "Agregar etiqueta" });
      const addTag = async (tag) => {
        if (!tag.trim()) return;
        await save({ addTags: [tag] });
        await reloadSettings();
        await paint();
      };
      tagInput.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), addTag(tagInput.value).catch(fail)));
      tagInput.addEventListener("change", () => addTag(tagInput.value).catch(fail));
      const noteInput = h("textarea", { rows: "2", placeholder: "Nota interna, el cliente no la ve", "aria-label": "Nota interna" });
      const flowSelect = select([["", "Enviar una automatización…"]], "", null, { "aria-label": "Automatización" });
      api("/crm/flows").then(({ flows }) => flows.filter((f) => f.active).forEach((f) => flowSelect.append(h("option", { value: String(f.id) }, f.name))), () => {});

      fill(root,
        h("div", { class: "c-card-head" }, avatar(c, true), h("h3", { class: "c-ellipsis" }, contactName(c)), h("div", { class: "c-muted" }, `${channelName(c.channel)} · desde ${shortDate(c.createdAt)}`), !opts.compact && button("Abrir chat", () => (opts.close && opts.close(), openChat(c.channel, c.chatId)), "btn-primary c-small", { style: "margin-top:8px" })),
        h(
          "div",
          { class: "c-props" },
          field("Etapa", select(settings.stages.map((s) => [s.id, s.label]), c.stage, (stage) => save({ stage }).catch(fail))),
          text("Nombre", c.name, (name) => ({ name })),
          text("Teléfono", c.phone, (phone) => ({ phone }), "tel"),
          text("Correo", c.email, (email) => ({ email }), "email"),
        ),
        h(
          "div",
          { class: "c-row nowrap", style: "justify-content:space-between;margin-top:14px" },
          h("div", { class: "c-grow" }, h("div", {}, c.optedOutAt ? "Pidió no recibir promociones" : c.optInAt ? "Acepta promociones" : "Sin permiso para promociones"), h("div", { class: "c-muted" }, c.optedOutAt ? `Desde ${shortDate(c.optedOutAt)}` : c.optInAt ? `${CONSENT[c.optInSource] || "Registrado"}, ${shortDate(c.optInAt)}` : "Sí recibe avisos de sus citas")),
          !c.optedOutAt && !c.optInAt && button("Registrar permiso", async () => { if (!confirm("¿Esta persona te dijo que acepta recibir promociones por mensaje? Si no lo hizo, Meta puede limitar tu número.")) return; await save({ promoConsent: true }); await paint(); }, "btn-secondary c-small"),
          c.optInAt && button("Dar de baja", async () => { if (!confirm("¿Dejar de mandarle promociones?")) return; await save({ optedOut: true }); await paint(); }, "btn-secondary c-small"),
        ),
        h("h4", {}, "Etiquetas"),
        h("div", { class: "c-row", style: "gap:6px;margin-bottom:8px" }, c.tags.map((t) => h("span", { class: "c-tag" }, t, h("button", { "aria-label": `Quitar etiqueta ${t}`, onClick: action(async () => (await save({ removeTags: [t] }), await paint())) }, "×")))),
        tagInput,
        settings.fields.length > 0 && h("h4", {}, "Datos"),
        h("div", { class: "c-props" }, settings.fields.map((f) => text(f.label, c.fields[f.key], (v) => ({ fields: { [f.key]: v || null } }), f.type === "date" ? "date" : "text"))),
        appointments.length > 0 && [h("h4", {}, "Citas"), appointments.slice(0, 5).map((a) => h("div", { class: "c-list-item" }, h("div", { class: "c-grow" }, h("div", {}, dateTime(a.startUtc)), h("div", { class: "c-muted" }, a.summary)), appointmentChip(a)))],
        h("h4", {}, "Notas"),
        noteInput,
        h("div", { style: "margin:8px 0" }, button("Guardar nota", async () => (await send("POST", `/crm/contacts/${id}/notes`, { body: noteInput.value }), await paint()), "btn-secondary c-small")),
        notes.map((n) => h("div", { class: "c-list-item" }, h("div", {}, h("div", { style: "white-space:pre-wrap" }, n.body), h("div", { class: "c-muted" }, dateTime(n.createdAt))))),
        h("h4", {}, "Automatizaciones"),
        h("div", { class: "c-row nowrap" }, h("div", { class: "c-grow" }, flowSelect), button("Enviar", async () => { if (!flowSelect.value) return; await send("POST", `/crm/contacts/${id}/run-flow`, { flowId: Number(flowSelect.value) }); toast("En camino: sale en menos de un minuto"); }, "btn-secondary c-small")),
        runs.slice(0, 4).map((r) => h("div", { class: "c-muted", style: "margin-top:6px" }, `${r.name}: ${RUN_STATUS[r.status] || r.status}${r.error ? ` (${r.error})` : ""} · ${shortDate(r.createdAt)}`)),
        !opts.compact &&
          h(
            "div",
            { style: "margin-top:26px" },
            button(
              "Borrar contacto y su historial",
              async () => {
                if (!confirm(`¿Borrar a ${contactName(c)}? Se eliminan su ficha, conversación, citas registradas y notas. No se puede deshacer.`)) return;
                await send("DELETE", `/crm/contacts/${id}`);
                toast("Contacto borrado");
                if (opts.close) opts.close();
                if (opts.onChange) opts.onChange();
              },
              "btn-danger c-small",
            ),
          ),
      );
    };
    await paint();
    return root;
  }
  const CONSENT = { importado: "Venía en tu lista", alta: "Escribió ALTA", conversacion: "Aceptó en el chat", manual: "Lo registraste tú", declarado: "Lo registraste tú", whatsapp: "Lo activó en WhatsApp" };
  const RUN_STATUS = { running: "en curso", waiting_reply: "espera su respuesta", waiting_time: "programada", done: "terminada", interrupted: "interrumpida", failed: "falló" };

  async function openContact(id, onChange) {
    try {
      const close = () => dismiss();
      const card = await contactCard(id, { onChange, close });
      const dismiss = overlay("c-drawer", (x) => [h("div", { style: "text-align:right" }, h("button", { class: "c-x", "aria-label": "Cerrar", onClick: x }, "×")), card], "Ficha del contacto");
    } catch (err) {
      fail(err);
    }
  }

  // --- Contactos ---------------------------------------------------------

  let contactFilter = {};
  let contactPage = 0;
  const PAGE = 50;

  // Controles de segmento: los mismos para la lista y para las difusiones.
  function segmentControls(segment, onChange) {
    const set = (key) => (value) => {
      segment[key] = Array.isArray(segment[key]) || ["stages", "tags", "excludeTags", "channels"].includes(key) ? (value ? [value] : []) : value;
      onChange();
    };
    const one = (key) => (segment[key] && segment[key][0]) || "";
    const field = (label, control) => {
      const mark = () => el.classList.toggle("set", Boolean(control.value));
      const el = h("label", { class: "c-field" }, h("span", {}, label), control);
      control.addEventListener("change", mark);
      mark();
      return el;
    };
    const tags = settings.tags.map((t) => [t.tag, `${t.tag} (${t.count})`]);
    return h(
      "div",
      { class: "c-filters" },
      field("Etapa", select([["", "Todas"], ...settings.stages.map((s) => [s.id, s.label])], one("stages"), set("stages"))),
      field("Con etiqueta", select([["", "Cualquiera"], ...tags], one("tags"), set("tags"))),
      field("Sin etiqueta", select([["", "Ninguna"], ...tags], one("excludeTags"), set("excludeTags"))),
      field("Canal", select([["", "Todos"], ...Object.entries(CHANNELS)], one("channels"), set("channels"))),
      field("Sin escribir", select([["", "Todos"], ["30", "30 días"], ["60", "60 días"], ["90", "90 días"], ["180", "6 meses"]], String(segment.inactiveDays || ""), (v) => ((segment.inactiveDays = v ? Number(v) : undefined), onChange()))),
    );
  }

  async function loadContacts() {
    const root = $("crm-contactos");
    await reloadSettings();
    contactPage = 0;
    const table = h("div", { class: "panel flush" });
    let timer;
    const search = h("input", { type: "search", placeholder: "Nombre, teléfono o correo", "aria-label": "Buscar contacto", value: contactFilter.search || "", onInput: (e) => { clearTimeout(timer); timer = setTimeout(() => { contactFilter.search = e.target.value; contactPage = 0; paint().catch(fail); }, 250); } });

    let request = 0;
    const paint = async () => {
      const mine = ++request;
      const { contacts, total } = await send("POST", "/crm/contacts/search", { segment: contactFilter, limit: PAGE, offset: contactPage * PAGE });
      if (mine !== request) return;
      if (!total) {
        fill(table, h("p", { class: "empty" }, "Nadie coincide. Los contactos se crean solos cuando alguien escribe; también puedes importar tu lista de WhatsApp."));
        return;
      }
      const pages = Math.ceil(total / PAGE);
      fill(table,
        h("div", { class: "c-panel-head" }, h("strong", {}, plural(total, "contacto", "contactos")), button("Enviarles una difusión", () => { draftSegment = { ...contactFilter }; goTab("difusiones"); openBroadcastForm(); }, "btn-secondary c-small")),
        h(
          "table",
          { class: "c-people" },
          h("thead", {}, h("tr", {}, ["Contacto", "Etapa", "Etiquetas", "Teléfono", "Último mensaje"].map((t) => h("th", {}, t)))),
          h(
            "tbody",
            {},
            contacts.map((c) => {
              const open = () => openContact(c.id, () => paint().catch(fail));
              return h(
                "tr",
                { class: "click", onClick: (e) => !e.target.closest("button") && open() },
                h("td", {}, person(c, channelName(c.channel), h("button", { class: "c-link", style: "color:var(--text)", onClick: open }, contactName(c)))),
                h("td", { class: "stage" }, stageChip(c.stage)),
                h("td", { class: "tags" }, h("div", { class: "c-row", style: "gap:5px" }, c.tags.map((t) => h("span", { class: "c-tag" }, t)))),
                h("td", { class: "opt" }, c.phone || c.email || "—"),
                h("td", { class: "when" }, c.lastInboundAt ? since(c.lastInboundAt) : "No ha escrito"),
              );
            }),
          ),
        ),
        pages > 1 &&
          h(
            "div",
            { class: "c-pager" },
            button("Anterior", async () => (contactPage--, await paint()), "btn-secondary c-small", { disabled: contactPage === 0 }),
            h("span", { class: "c-muted" }, `${contactPage + 1} de ${pages}`),
            button("Siguiente", async () => (contactPage++, await paint()), "btn-secondary c-small", { disabled: contactPage + 1 >= pages }),
          ),
      );
      // action() reactiva el botón al terminar; se respeta el límite real.
      table.querySelectorAll("button[disabled]").forEach((b) => b.setAttribute("aria-disabled", "true"));
    };

    fill(root,
      head("Contactos", "Todas las personas que te han escrito o que importaste.", button("Exportar", exportContacts), button("Importar lista", () => openImport(paint), "btn-primary")),
      h("div", { class: "c-toolbar" }, search, segmentControls(contactFilter, () => ((contactPage = 0), paint().catch(fail)))),
      table,
    );
    await paint();
  }

  // Excel ejecuta celdas que empiezan con = + - @: el nombre lo escribe un
  // desconocido, así que se neutraliza.
  function csvCell(value) {
    let s = String(value === null || value === undefined ? "" : value);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  }

  async function exportContacts() {
    const rows = [["Nombre", "Teléfono", "Correo", "Etapa", "Etiquetas", "Canal", "Alta", "Acepta promociones", ...settings.fields.map((f) => f.label)]];
    for (let offset = 0; ; offset += 200) {
      const { contacts, total } = await send("POST", "/crm/contacts/search", { segment: contactFilter, limit: 200, offset });
      contacts.forEach((c) => rows.push([c.name, c.phone, c.email, stageLabel(c.stage), c.tags.join(", "), channelName(c.channel), c.createdAt, c.optedOutAt ? "No" : c.optInAt ? "Sí" : "Sin registrar", ...settings.fields.map((f) => c.fields[f.key])]));
      if (offset + 200 >= total) break;
    }
    const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv" }));
    h("a", { href: url, download: "contactos.csv" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // Acepta lo que se pega desde Excel (tabulador), CSV o texto suelto: el
  // teléfono y el correo se reconocen por su forma, el resto es el nombre.
  function parseContacts(text) {
    return text
      .split(/\r?\n/)
      .map((line) => {
        const cells = line.split(/[\t,;]/).map((c) => c.trim().replace(/^"|"$/g, "")).filter(Boolean);
        const row = { name: "", phone: "", email: "" };
        for (const cell of cells) {
          if (!row.email && /^\S+@\S+\.\S+$/.test(cell)) row.email = cell;
          else if (!row.phone && /^[+()\d\s.-]+$/.test(cell) && cell.replace(/\D/g, "").length >= 7) row.phone = cell;
          else if (!row.name) row.name = cell;
        }
        return row;
      })
      .filter((r) => r.phone);
  }

  function openImport(done) {
    modal("Importar contactos de WhatsApp", (close) => {
      const area = h("textarea", { rows: "7", placeholder: "Ana López, 55 1234 5678, ana@correo.com\nLuis Pérez, 55 8765 4321" });
      const tag = h("input", { type: "text", placeholder: "ej. pacientes 2026", list: "crmTags" });
      const consent = h("input", { type: "checkbox", style: "width:auto;margin-top:4px" });
      const count = h("p", { class: "c-muted" }, "Pega desde Excel o sube un CSV. Una persona por renglón.");
      const update = () => (count.textContent = `${plural(parseContacts(area.value).length, "persona reconocida", "personas reconocidas")} con teléfono.`);
      area.addEventListener("input", update);
      const file = h("input", { type: "file", accept: ".csv,.txt,text/csv", onChange: async (e) => { if (!e.target.files[0]) return; area.value = await e.target.files[0].text(); update(); } });
      return h(
        "div",
        { class: "c-stack" },
        area,
        file,
        count,
        field("Etiqueta para reconocerlos", tag),
        h("label", { class: "c-row nowrap", style: "align-items:flex-start;color:var(--text);font-weight:400;margin:0" }, consent, h("span", {}, "Estas personas aceptaron recibir mensajes de mi negocio por WhatsApp. Escribirles sin permiso puede hacer que Meta bloquee tu número.")),
        h("p", { class: "c-muted" }, "Como aún no te han escrito, solo podrás enviarles plantillas aprobadas por WhatsApp."),
        button(
          "Importar",
          async () => {
            const rows = parseContacts(area.value);
            if (!rows.length) throw new Error("No reconocí ningún teléfono en la lista");
            const total = { created: 0, existing: 0, invalid: 0 };
            for (let i = 0; i < rows.length; i += 500) {
              const r = await send("POST", "/crm/contacts/import", { rows: rows.slice(i, i + 500), tag: tag.value, consent: consent.checked });
              for (const k of Object.keys(total)) total[k] += r[k];
            }
            close();
            await reloadSettings();
            await done();
            toast(`${plural(total.created, "contacto nuevo", "contactos nuevos")}, ${total.existing} ya existían${total.invalid ? `, ${total.invalid} con teléfono inválido` : ""}`);
          },
          "btn-primary",
        ),
      );
    });
  }

  // --- Embudo ------------------------------------------------------------

  async function loadBoard() {
    const root = $("crm-embudo");
    await reloadSettings();
    const columns = await Promise.all(settings.stages.map((s) => send("POST", "/crm/contacts/search", { segment: { stages: [s.id] }, limit: 50 })));
    const board = h(
      "div",
      { class: "c-board" },
      settings.stages.map((stage, i) => {
        const { contacts, total } = columns[i];
        const col = h(
          "div",
          { class: "c-col", style: `--c:${stageColor(stage.id)}` },
          h("h3", {}, h("span", {}, stage.label), h("span", {}, String(total))),
          contacts.map((c) =>
            h(
              "button",
              { class: "c-deal", draggable: "true", onClick: () => openContact(c.id, () => loadBoard().catch(fail)), onDragstart: (e) => e.dataTransfer.setData("text/plain", `${c.id}:${c.stage}`) },
              person(c, c.lastInboundAt ? since(c.lastInboundAt) : "No ha escrito"),
              c.tags.length > 0 && h("span", { class: "c-row", style: "gap:4px;margin-top:10px" }, c.tags.slice(0, 3).map((t) => h("span", { class: "c-tag" }, t))),
            ),
          ),
          total > contacts.length && h("button", { class: "c-link", onClick: () => goContacts({ stages: [stage.id] }) }, `Ver los ${total}`),
        );
        col.addEventListener("dragover", (e) => (e.preventDefault(), col.classList.add("over")));
        col.addEventListener("dragleave", (e) => !col.contains(e.relatedTarget) && col.classList.remove("over"));
        col.addEventListener("drop", async (e) => {
          e.preventDefault();
          col.classList.remove("over");
          const [id, from] = e.dataTransfer.getData("text/plain").split(":");
          if (!Number(id) || from === stage.id) return;
          try {
            await send("PUT", `/crm/contacts/${id}`, { stage: stage.id });
            await loadBoard();
          } catch (err) {
            fail(err);
          }
        });
        return col;
      }),
    );
    fill(root, head("Embudo", "Arrastra a cada persona a su etapa. Agendar y asistir a una cita la mueven solas.", button("Editar etapas", () => openStages())), board);
  }

  function openStages() {
    modal("Etapas del embudo", (close) => {
      const list = h("div", { class: "c-stack" });
      const rows = settings.stages.map((s) => ({ ...s }));
      const paint = () =>
        fill(list,
          ...rows.map((s, i) =>
            h(
              "div",
              { class: "c-row nowrap" },
              h("input", { type: "text", value: s.label, "aria-label": `Etapa ${i + 1}`, onInput: (e) => (s.label = e.target.value) }),
              h("button", { class: "btn-secondary c-small", "aria-label": "Subir", disabled: i === 0, onClick: () => (rows.splice(i - 1, 0, rows.splice(i, 1)[0]), paint()) }, "↑"),
              settings.systemStages.includes(s.id) ? h("span", { class: "c-chip", title: "El sistema la usa; puedes renombrarla" }, "Fija") : h("button", { class: "btn-danger c-small", "aria-label": `Quitar ${s.label}`, onClick: () => (rows.splice(i, 1), paint()) }, "×"),
            ),
          ),
        );
      paint();
      return h(
        "div",
        { class: "c-stack" },
        list,
        h("div", { class: "c-row" }, button("Agregar etapa", () => (rows.push({ label: "" }), paint())), button("Guardar", async () => { await send("PUT", "/crm/settings", { stages: rows }); close(); toast("Etapas guardadas"); await loadBoard(); }, "btn-primary")),
        h("p", { class: "c-muted" }, "Quien esté en una etapa que quites vuelve a la primera."),
      );
    });
  }

  // --- Citas -------------------------------------------------------------

  function appointmentChip(a) {
    if (a.attended === 1) return h("span", { class: "c-chip ok" }, "Asistió");
    if (a.attended === 0) return h("span", { class: "c-chip bad" }, "No asistió");
    if (a.rescheduleRequestedAt) return h("span", { class: "c-chip warn" }, "Pide cambiar");
    if (a.confirmedAt) return h("span", { class: "c-chip ok" }, "Confirmada");
    return h("span", { class: "c-chip" }, parseDate(a.startUtc) < new Date() ? "Sin registrar" : "Sin confirmar");
  }

  let appointmentTab = "upcoming";

  async function loadAppointments() {
    const root = $("crm-citas");
    const [data] = await Promise.all([api("/appointments"), reloadSettings()]);
    const slot = (a) => {
      const set = (body) => async () => (await send("PUT", `/crm/appointments/${a.id}`, body), await loadAppointments());
      const past = appointmentTab === "past";
      return h(
        "div",
        { class: "c-slot" },
        h("time", {}, fmt(a.startUtc, { hour: "2-digit", minute: "2-digit" })),
        person({ name: a.attendeeName, channel: a.channel, chatId: a.chatId }, a.attendeeContact),
        h("div", { class: "what" }, a.summary, a.staffMember && h("div", { class: "c-muted" }, `Con ${a.staffMember}`)),
        h("div", {}, appointmentChip(a)),
        h("div", { class: "c-row nowrap", style: "gap:6px" }, past ? [a.attended !== 1 && button("Asistió", set({ attended: true }), "btn-secondary c-small"), a.attended !== 0 && button("No asistió", set({ attended: false }), "btn-secondary c-small")] : !a.confirmedAt && button("Confirmar", set({ confirmed: true }), "btn-secondary c-small")),
      );
    };
    const days = new Map();
    for (const a of data[appointmentTab]) {
      const day = fmt(a.startUtc, { weekday: "long", day: "numeric", month: "long" });
      days.set(day, [...(days.get(day) || []), a]);
    }
    const tabs = [["upcoming", "Próximas"], ["past", "Pasadas"]];
    fill(root,
      head("Citas", "Lo que agendó el asistente, con quién confirmó y quién llegó."),
      reminderPanel(),
      h("div", { class: "c-seg", style: "width:max-content;margin-bottom:16px" }, tabs.map(([id, label]) => h("button", { class: appointmentTab === id ? "on" : "", "aria-pressed": String(appointmentTab === id), onClick: () => ((appointmentTab = id), loadAppointments().catch(fail)) }, `${label} (${data[id].length})`))),
      days.size
        ? h("div", { class: "c-agenda" }, [...days].map(([day, list]) => h("section", {}, h("h3", {}, day), h("div", { class: "panel" }, list.map(slot)))))
        : appointmentTab === "past"
          ? empty(ICONS.calendar, "Sin historial todavía", "Aquí verás quién llegó a su cita y quién no.")
          : empty(ICONS.calendar, "No hay citas próximas", "Cuando el asistente agende a alguien, aparece aquí."),
    );
  }

  function reminderPanel() {
    const s = settings;
    const hours = [[24, "1 día antes"], [48, "2 días antes"], [2, "2 horas antes"]];
    const chosen = new Set(s.reminderHours);
    let template = s.reminderTemplate;
    let followup = s.followupTemplate;
    const enabled = h("input", { type: "checkbox", class: "c-switch", checked: s.remindersEnabled, "aria-label": "Recordatorios de cita", onChange: async (e) => { try { await send("PUT", "/crm/settings", { remindersEnabled: e.target.checked }); s.remindersEnabled = e.target.checked; toast(e.target.checked ? "Recordatorios activos" : "Recordatorios apagados"); } catch (err) { e.target.checked = !e.target.checked; fail(err); } } });
    const text = h("textarea", { rows: "3" });
    text.value = s.reminderText || s.defaultReminderText;
    const wa = h("div", { class: "c-stack" });
    const box = h(
      "details",
      {
        style: "margin-top:12px",
        onToggle: async (e) => {
          if (!e.target.open || wa.childElementCount) return;
          try {
            const a = await window.RadChannels.templateBlock({ title: "Recordatorio de cita", category: "UTILITY", text: () => text.value, buttons: () => ["Confirmo", "Reagendar"] }, template, (t) => (template = t));
            if (!a) return;
            text.addEventListener("change", a.refresh);
            const b = await window.RadChannels.templateBlock({ title: "Seguimiento de cita", category: "UTILITY", text: () => s.followupText, buttons: () => [] }, followup, (t) => (followup = t));
            wa.append(h("div", { class: "c-field" }, h("span", {}, "En WhatsApp, recordatorio"), a), h("div", { class: "c-field" }, h("span", {}, "En WhatsApp, seguimiento después de la cita"), b));
          } catch (err) {
            fail(err);
          }
        },
      },
      h("summary", { class: "c-link", style: "cursor:pointer" }, "Cuándo y qué dice"),
      h(
        "div",
        { class: "c-stack", style: "margin-top:12px" },
        h("div", { class: "c-row" }, hours.map(([n, label]) => h("label", { class: "c-row nowrap", style: "margin:0;color:var(--text);gap:7px" }, h("input", { type: "checkbox", style: "width:auto", checked: chosen.has(n), onChange: (e) => (e.target.checked ? chosen.add(n) : chosen.delete(n)) }), label))),
        field("Mensaje", text, "Puedes usar {{nombre}}, {{negocio}}, {{fecha}}, {{hora}} y {{con}}. Lleva los botones Confirmo y Reagendar."),
        wa,
        h("div", {}, button("Guardar", async () => { await send("PUT", "/crm/settings", { reminderHours: [...chosen], reminderText: text.value === s.defaultReminderText ? "" : text.value, reminderTemplate: template, followupTemplate: followup }); await reloadSettings(); toast("Recordatorios guardados"); }, "btn-primary")),
      ),
    );
    return h("div", { class: "panel" }, h("div", { class: "c-row nowrap", style: "gap:14px" }, badge(ICONS.bell), h("div", { class: "c-grow" }, h("h3", { style: "margin:0" }, "Recordatorios de cita"), h("p", { class: "c-muted", style: "margin:4px 0 0" }, "Se mandan entre 8 de la mañana y 9 de la noche. Si alguien pide cambiar, el asistente le ofrece otro horario y te avisa.")), enabled), box);
  }

  // --- Difusiones --------------------------------------------------------

  let draftSegment = {};
  const BC_STATUS = { programada: ["Programada", "warn"], enviando: ["Enviando", "warn"], enviada: ["Terminada", "ok"], cancelada: ["Cancelada", "bad"] };

  async function loadBroadcasts() {
    const root = $("crm-difusiones");
    const [{ broadcasts }] = await Promise.all([api("/crm/broadcasts"), reloadSettings()]);
    const list = $("bcList") || h("div", { id: "bcList" });
    fill(list,
      ...(broadcasts.length
        ? broadcasts.map((b) => {
            const [label, cls] = BC_STATUS[b.status] || [b.status, ""];
            const live = b.status === "programada" || b.status === "enviando";
            const stat = (n, name) => h("div", { class: "c-stat" }, h("strong", {}, n), h("span", {}, name));
            const rate = b.stats.sent ? `${Math.round((100 * b.stats.replied) / b.stats.sent)}%` : "—";
            return h(
              "div",
              { class: "c-camp" },
              h(
                "div",
                {},
                h("div", { class: "c-row", style: "gap:8px" }, h("strong", {}, b.name), h("span", { class: `c-chip ${cls}` }, label)),
                h("div", { class: "c-muted c-ellipsis" }, b.message),
                b.status === "programada" && h("div", { class: "c-muted" }, `Sale el ${b.scheduledAtLocal.replace("T", " a las ").slice(0, 22)}`),
                b.stats.reasons.map((r) => h("div", { class: "c-muted" }, `${r.count} sin enviar: ${r.detail}`)),
              ),
              stat(`${b.stats.sent.toLocaleString("es-MX")} de ${b.stats.total.toLocaleString("es-MX")}`, "enviados"),
              stat(b.stats.delivered ? b.stats.read.toLocaleString("es-MX") : "—", "leídos"),
              stat(rate, "respondió"),
              h("div", {}, live && button("Detener", async () => (await send("POST", `/crm/broadcasts/${b.id}/cancel`), await loadBroadcasts()), "btn-danger c-small")),
            );
          })
        : [empty(ICONS.megaphone, "Tu primera difusión", "Manda un mensaje a un grupo de contactos: una promoción, un aviso o una campaña. Verás cuántos lo leyeron y cuántos contestaron.", button("Nueva difusión", () => ((draftSegment = {}), openBroadcastForm()), "btn-primary"))]),
    );
    list.className = broadcasts.length ? "panel" : "";
    if (!$("bcForm")) fill(root, head("Difusiones", "Un mensaje a un grupo de contactos: promociones, avisos, campañas de vacunación.", button("Nueva difusión", () => ((draftSegment = {}), openBroadcastForm()), "btn-primary")), h("div", { id: "bcForm" }), list);
  }

  async function openBroadcastForm() {
    if (!$("bcForm")) await loadBroadcasts();
    const segment = { ...draftSegment };
    let template = null;
    const reach = h("div", { class: "c-reach" });
    const name = h("input", { type: "text", placeholder: "ej. Campaña antirrábica" });
    const message = h("textarea", { rows: "5", maxlength: "1000", placeholder: "Hola {{nombre}}, esta semana…" });
    const photo = h("input", { type: "url", placeholder: "https://… (opcional)" });
    const when = h("input", { type: "datetime-local" });
    const bubble = h("div", { class: "c-bubble" });
    const preview = () => fill(bubble, ...[/^https:\/\/\S+$/.test(photo.value) && h("img", { src: photo.value, alt: "" }), sampleVars(message.value) || "Así se verá tu mensaje."].filter(Boolean));
    message.addEventListener("input", preview);
    photo.addEventListener("change", preview);
    preview();
    let request = 0;
    const count = async () => {
      const mine = ++request;
      const a = await send("POST", "/crm/broadcasts/preview", { segment, message: message.value });
      if (mine !== request) return;
      const line = (label, n) => n > 0 && h("div", {}, h("span", {}, label), h("strong", {}, n.toLocaleString("es-MX")));
      fill(reach, ...[h("div", {}, h("span", {}, "Lo recibirán"), h("strong", {}, (a.reachable + (template || a.templateReady ? a.needsTemplate : 0)).toLocaleString("es-MX"))), line(template || a.templateReady ? "de ellos, por plantilla de WhatsApp" : "Necesitan plantilla de WhatsApp", a.needsTemplate), a.needsConsent > 0 && h("div", {}, h("span", {}, "Sin permiso para promociones ", button("Registrar permiso", async () => { if (!confirm(`¿${plural(a.needsConsent, "persona aceptó", "personas aceptaron")} recibir promociones de tu negocio por WhatsApp? Escribirles sin permiso puede hacer que Meta bloquee tu número.`)) return; const r = await send("POST", "/crm/contacts/consent", { segment, attest: true }); toast(`Permiso registrado en ${plural(r.updated, "contacto", "contactos")}`); await count(); }, "c-link")), h("strong", {}, a.needsConsent.toLocaleString("es-MX"))), line("Pidieron no recibir promociones", a.optedOut), line("No se les puede escribir ahora", a.unreachable)].filter(Boolean));
    };
    const wa = h("div");
    const spec = { title: "Promoción", category: "MARKETING", text: () => message.value, buttons: () => [] };
    window.RadChannels.templateBlock(spec, null, (t) => ((template = t), count().catch(fail))).then((el) => {
      if (!el) return;
      fill(wa, h("div", { class: "c-field" }, h("span", {}, "WhatsApp, para quienes no han escrito en 24 horas"), el));
      message.addEventListener("change", () => (el.refresh(), count().catch(fail)));
    }, fail);
    fill($("bcForm"),
      h(
        "div",
        { class: "panel" },
        h("h3", {}, "Nueva difusión"),
        h("div", { class: "c-toolbar" }, segmentControls(segment, () => count().catch(fail))),
        h(
          "div",
          { class: "c-cols" },
          h("div", { class: "c-stack" }, field("Nombre interno", name), field("Mensaje", message), variableButtons(message, preview), field("Foto", photo), wa, field("Cuándo", when, "Vacío: sale de inmediato, unos 1,200 mensajes por hora.")),
          h("div", { class: "c-stack" }, reach, h("div", { class: "c-phone" }, bubble), h("p", { class: "c-muted" }, "Quien conteste BAJA deja de recibir difusiones.")),
        ),
        h(
          "div",
          { class: "c-row", style: "margin-top:16px" },
          button(
            "Enviar",
            async () => {
              await count();
              if (template && template.params.some((p) => !p.trim())) throw new Error("Llena todos los datos de la plantilla");
              const total = reach.querySelector("strong").textContent;
              if (total === "0") throw new Error("Nadie de este grupo puede recibir el mensaje ahora");
              if (!confirm(`¿${when.value ? "Programar" : "Enviar"} la difusión a ${total} ${total === "1" ? "contacto" : "contactos"}?`)) return;
              await send("POST", "/crm/broadcasts", { name: name.value, message: message.value, photoUrl: photo.value, segment, whatsappTemplate: template, scheduledAt: when.value || undefined });
              fill($("bcForm"));
              toast(when.value ? "Difusión programada" : "Difusión en camino");
              await loadBroadcasts();
            },
            "btn-primary",
          ),
          button("Cancelar", () => fill($("bcForm"))),
        ),
      ),
    );
    name.focus();
    await count();
  }

  // --- Variables en mensajes ---------------------------------------------

  const variables = () => [["nombre", "Nombre"], ["negocio", "Tu negocio"], ...settings.fields.map((f) => [f.key, f.label])];
  const sampleVars = (text) => text.replace(/\{\{\s*([\w]+)\s*(?:\|([^}]*))?\}\}/g, (_, key, alt) => ({ nombre: "Ana", nombre_completo: "Ana López", negocio: $("sidebarBrand").lastElementChild.textContent, fecha: "lunes 12 de enero", hora: "16:00", con: "Dra. Ruiz", texto: "[tu texto]" })[key] || alt || `[${(variables().find((v) => v[0] === key) || [0, key])[1]}]`);
  function variableButtons(target, onInsert) {
    return h(
      "div",
      { class: "c-row", style: "gap:5px" },
      variables().map(([key, label]) =>
        h("button", { type: "button", class: "c-tag", style: "color:var(--text)", onClick: () => { target.setRangeText(`{{${key}}}`, target.selectionStart, target.selectionEnd, "end"); target.focus(); target.dispatchEvent(new Event("input")); if (onInsert) onInsert(); } }, `+ ${label}`),
      ),
    );
  }

  // --- Campos de la ficha (Ajustes) --------------------------------------

  async function loadFieldSettings() {
    const root = $("crm-campos");
    await reloadSettings();
    const rows = settings.fields.map((f) => ({ ...f }));
    const list = h("div", { class: "c-stack" });
    const paint = () =>
      fill(list,
        ...rows.map((f, i) =>
          h(
            "div",
            { class: "c-row nowrap" },
            h("input", { type: "text", value: f.label, placeholder: "ej. Aseguradora", "aria-label": `Dato ${i + 1}`, onInput: (e) => (f.label = e.target.value) }),
            h("div", { style: "width:130px;flex:none" }, select([["text", "Texto"], ["date", "Fecha"], ["number", "Número"]], f.type, (v) => (f.type = v), { "aria-label": "Tipo" })),
            h("button", { class: "btn-danger c-small", "aria-label": `Quitar ${f.label}`, onClick: () => (rows.splice(i, 1), paint()) }, "×"),
          ),
        ),
      );
    paint();
    fill(root,
      h("h3", {}, "Datos de cada contacto"),
      h("p", { class: "page-sub", style: "margin-bottom:14px" }, "El asistente los llena cuando el cliente los menciona, y los puedes usar en mensajes y automatizaciones. No guardes aquí diagnósticos ni información clínica."),
      list,
      h("div", { class: "c-row", style: "margin-top:12px" }, button("Agregar dato", () => (rows.push({ label: "", type: "text" }), paint())), button("Guardar", async () => { await send("PUT", "/crm/settings", { fields: rows }); await loadFieldSettings(); toast("Datos guardados"); }, "btn-primary")),
    );
  }

  // --- Buscador ⌘K -------------------------------------------------------

  function openSearch() {
    if (!settings || document.querySelector(".c-modal, .f-editor")) return;
    const sections = [...document.querySelectorAll(".nav-item[data-tab]")].filter((b) => b.style.display !== "none").map((b) => ({ tab: b.dataset.tab, label: b.querySelector("svg").nextSibling.textContent.trim() }));
    const plain = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    let hits = [];
    let at = 0;
    let request = 0;
    let timer;
    const close = overlay("c-modal find", () => {
      const box = h("div", { class: "hits" });
      const input = h("input", { type: "search", placeholder: "Buscar contacto o sección", "aria-label": "Buscar contacto o sección" });
      const run = (hit) => (close(), hit.go());
      const paint = () => {
        fill(box, hits.length ? hits.map((hit, i) => h("button", { class: i === at ? "on" : "", onClick: () => run(hit) }, hit.icon, h("span", { class: "c-ellipsis" }, hit.label), h("small", {}, hit.hint))) : h("p", { class: "empty" }, "Sin resultados."));
        const on = box.querySelector(".on");
        if (on) on.scrollIntoView({ block: "nearest" });
      };
      const update = async () => {
        const mine = ++request;
        const q = input.value.trim();
        at = 0;
        const found = sections.filter((x) => plain(x.label).includes(plain(q))).map((x) => ({ label: x.label, hint: "Sección", icon: badge(ICONS.section), go: () => goTab(x.tab) }));
        hits = found;
        paint();
        if (q.length < 2) return;
        const { contacts } = await send("POST", "/crm/contacts/search", { segment: { search: q }, limit: 8, offset: 0 });
        if (mine !== request) return;
        hits = [...contacts.map((c) => ({ label: contactName(c), hint: stageLabel(c.stage), icon: avatar(c), go: () => openChat(c.channel, c.chatId) })), ...found];
        paint();
      };
      input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => update().catch(fail), 150); });
      input.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          at = (at + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % Math.max(1, hits.length);
          paint();
        } else if (e.key === "Enter" && hits[at]) {
          e.preventDefault();
          run(hits[at]);
        }
      });
      update().catch(fail);
      setTimeout(() => input.focus());
      return h("div", { class: "c-find" }, input, box);
    }, "Buscar");
  }

  function create(kind) {
    if (!settings) return;
    if (kind === "automatizacion") return window.RadFlows.create();
    if (kind === "importar") return goTab("contactos"), openImport(loadContacts);
    draftSegment = {};
    goTab("difusiones");
    openBroadcastForm().catch(fail);
  }

  // --- Arranque ----------------------------------------------------------

  const VIEWS = {
    inicio: loadHome,
    bandeja: loadInbox,
    contactos: loadContacts,
    embudo: loadBoard,
    citas: loadAppointments,
    automatizacion: () => window.RadFlows.load(),
    difusiones: loadBroadcasts,
    salud: loadFieldSettings,
    canales: () => window.RadChannels.load(),
  };
  let activeTab = "inicio";
  let timer;

  window.RadCRM = {
    async init(ctx) {
      ({ api, goTab, caps } = ctx);
      [settings, conversations, chat, contactFilter] = [null, [], null, {}];
      window.RadChannels.reset();
      ["crm-bandeja", "crm-difusiones", "crm-canales"].forEach((id) => fill($(id)));
      await reloadSettings();
      if (!$("crmTags")) document.body.append(h("datalist", { id: "crmTags" }));
      fill($("crmTags"), ...[...new Set([...settings.tags.map((t) => t.tag), ...settings.suggestedTags])].map((t) => h("option", { value: t })));
      loadConversations().catch(fail);
      this.show(activeTab);
      clearInterval(timer);
      timer = setInterval(() => {
        if (document.hidden || !localStorage.getItem("radamantisClientToken")) return;
        loadConversations().then(() => activeTab === "bandeja" && chat && loadThread(true)).catch(() => {});
      }, 10000);
    },
    show(tab) {
      activeTab = tab;
      if (settings && VIEWS[tab]) Promise.resolve(VIEWS[tab]()).catch(fail);
    },
    search: openSearch,
    create,
    // Para flows.js y channels.js.
    kit: { icon, badge, channelLogo, empty, ICONS, h, fill, $, send, field, select, button, head, modal, toast, fail, plural, variables, variableButtons, sampleVars, get caps() { return caps; }, get api() { return api; }, get settings() { return settings; } },
  };
})();
