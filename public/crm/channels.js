// Pestaña "Canales" y plantillas de WhatsApp. Mismas reglas que crm.js: texto
// ajeno solo con h(), y todo pasa por /api/client/*.
(function () {
  "use strict";
  const K = window.RadCRM.kit;
  const { h, fill, $, send, field, button, head, modal, toast, fail } = K;

  const ABOUT = {
    whatsapp: "Contesta, recuerda citas y manda promociones desde el número de tu negocio.",
    instagram: "Contesta los mensajes directos de tu cuenta profesional.",
    facebook: "Contesta Messenger en la Página de tu negocio.",
    telegram: "Un bot con el nombre de tu negocio. Gratis y sin trámites.",
    web: "Una burbuja de chat en tu página.",
    whatsapp_qr: "Prueba por QR, no es la conexión oficial de Meta. Si se cae, tu proveedor la vuelve a conectar.",
  };
  const ORDER = ["whatsapp", "whatsapp_qr", "instagram", "facebook", "telegram", "web"];
  let state = null;

  async function load() {
    const [data, health] = await Promise.all([K.api("/channels"), K.api("/health")]);
    state = data;
    const cards = [...data.channels].sort((a, b) => ORDER.indexOf(a.channel) - ORDER.indexOf(b.channel));
    fill($("crm-canales"),
      head("Canales", "Dónde te escriben tus clientes. Todo llega a la misma bandeja."),
      h("div", { class: "c-grid" }, cards.map(card), K.caps.bookingEnabled && calendarCard(health.health.calendarConnected)),
      h("div", { id: "waTemplates", style: "margin-top:26px" }),
    );
    if (cards.some((c) => c.channel === "whatsapp" && c.connected)) await paintTemplates();
    else if (state.whatsappVia === "meta") preloadFacebook().catch(() => {});
  }
  const reload = () => load().catch(fail);

  const cardShell = (logo, name, connected, problem, about, ...rest) =>
    h(
      "div",
      { class: "panel" },
      h("div", { class: "c-row nowrap" }, logo, h("h3", { class: "c-grow" }, name), connected ? h("span", { class: `c-chip ${problem ? "bad" : "ok"}` }, problem ? "Revisar" : "Conectado") : h("span", { class: "c-chip" }, "Sin conectar")),
      h("p", { class: "c-muted" }, about),
      ...rest,
    );

  function card(c) {
    if (c.connected) {
      return cardShell(K.channelLogo(c.channel, "c-badge logo"), c.displayName, true, c.problem, ABOUT[c.channel] || "",
        c.label && h("strong", { class: "c-ellipsis" }, c.label),
        c.problem && h("div", { class: "c-note" }, c.problem),
        c.channel === "web" && snippet(),
        h(
          "div",
          { class: "c-row", style: "margin-top:auto" },
          c.channel !== "web" && button("Probar conexión", () => check(c), "btn-secondary c-small"),
          c.channel === "whatsapp" && /PIN|activar el número/i.test(c.problem || "") && button("Escribir PIN", () => askPin(), "btn-primary c-small"),
          c.problem && c.channel !== "whatsapp" && c.kind !== "qr" && button("Volver a conectar", () => connect(c), "btn-primary c-small"),
          button("Desconectar", () => disconnect(c), "btn-secondary c-small"),
        ),
      );
    }
    return cardShell(K.channelLogo(c.channel, "c-badge logo"), c.displayName, false, null, ABOUT[c.channel] || "",
      !c.available && h("div", { class: "c-note" }, "Tu proveedor aún no termina de activar esta conexión con Meta. En cuanto lo haga, aquí la conectas con un botón."),
      h(
        "div",
        { class: "c-row", style: "margin-top:auto" },
        c.available && button("Conectar", () => connect(c), "btn-primary"),
        !c.available && c.fields.length > 0 && button("Conectar con mis datos de Meta", () => fieldsForm(c), "btn-secondary c-small"),
      ),
    );
  }

  const calendarCard = (connected) =>
    cardShell(K.badge(K.ICONS.calendar), "Google Calendar", connected, null, "El asistente ve tus horarios libres y agenda ahí.",
      h("div", { class: "c-row", style: "margin-top:auto" }, button(connected ? "Cambiar de cuenta" : "Conectar", () => openLogin("/channels/google/connect-url"), connected ? "btn-secondary c-small" : "btn-primary")),
    );

  function snippet() {
    const code = `<script src="${location.origin}/widget.js" data-tenant="${state.tenantId}"></` + "script>";
    return [
      h("code", { class: "c-code" }, code),
      h("div", {}, button("Copiar código", async () => (await navigator.clipboard.writeText(code), toast("Copiado. Pégalo antes de </body>")), "btn-secondary c-small")),
    ];
  }

  function connect(c) {
    if (c.kind === "whatsapp_signup") return whatsappForm(c);
    if (c.kind === "facebook_login") return facebookForm(c);
    return fieldsForm(c);
  }

  const stepList = (steps) => h("ol", { class: "c-steps" }, steps.map((s) => h("li", {}, s)));

  function fieldsForm(c) {
    modal(`Conectar ${c.displayName}`, (close) => {
      const values = {};
      return h(
        "div",
        { class: "c-stack" },
        stepList(c.steps),
        c.fields.map((f) => field(f.label, h("input", { type: f.secret ? "password" : "text", autocomplete: "off", spellcheck: "false", placeholder: f.placeholder || "", onInput: (e) => (values[f.key] = e.target.value) }), f.hint)),
        h("div", {}, button("Conectar", async () => finish(await send("POST", `/channels/${c.channel}`, { fields: values }), close), "btn-primary")),
      );
    });
  }

  function finish(result, close) {
    if (close) close();
    toast(result.problem || `Conectado${result.label ? `: ${result.label}` : ""}`, Boolean(result.problem));
    reload();
    if (result.needsPin) askPin();
  }

  // --- Facebook, Instagram y Google: ventana de autorización -------------

  async function openLogin(path) {
    // Se abre antes de pedir la dirección: después, el navegador la bloquea.
    const win = window.open("", "conectar-canal", "width=680,height=760");
    if (!win) throw new Error("Tu navegador bloqueó la ventana. Permite ventanas emergentes para esta página");
    try {
      win.location = (await K.api(path)).url;
    } catch (err) {
      win.close();
      throw err;
    }
    // Hay navegadores que cortan el aviso entre ventanas: al volver se revisa.
    window.addEventListener("focus", () => setTimeout(reload, 600), { once: true });
  }
  window.addEventListener("message", (e) => {
    if (e.origin === location.origin && e.data === "canal-conectado") reload();
  });

  function facebookForm(c) {
    modal(`Conectar ${c.displayName}`, (close) =>
      h("div", { class: "c-stack" }, stepList(c.steps), h("p", { class: "c-muted" }, "Un solo permiso conecta Messenger y el Instagram vinculado a tu Página."), h("div", {}, button("Continuar con Facebook", async () => (await openLogin("/channels/facebook/connect-url"), close()), "btn-primary"))),
    );
  }

  // --- WhatsApp: ventana de registro de Meta (wa-signup.js) -------------

  const preloadFacebook = () => window.RadSignup.preload(state.meta);

  async function launchSignup(newNumber, close) {
    const authorization = await window.RadSignup.launch(state.meta, { newNumber });
    toast("Terminando la conexión…");
    finish(await send("POST", "/channels/whatsapp/signup", authorization), close);
  }

  function moveToBusiness(c) {
    const guide = window.RadWaGuide;
    modal("Pasa tu número a WhatsApp Business", (close) =>
      h(
        "div",
        { class: "c-stack" },
        h("p", { class: "c-muted" }, "Es la app oficial y gratuita de WhatsApp para negocios. Conservas tu mismo número y tus chats."),
        stepList([...guide.steps, "Vuelve aquí y conecta tu número."]),
        h("ul", { class: "c-muted" }, guide.notes.map((note) => h("li", {}, note))),
        h(
          "div",
          { class: "c-row" },
          h("a", { class: "btn-primary", href: guide.storeUrl(), target: "_blank", rel: "noopener" }, "Instalar WhatsApp Business"),
          button("Volver", () => (close(), whatsappForm(c))),
        ),
      ),
    );
  }

  // Con Kapso se conecta en la misma página que se manda por enlace.
  const kapsoForm = (c) =>
    modal("Conectar WhatsApp", (close) =>
      h(
        "div",
        { class: "c-stack" },
        h("p", {}, "Conservas tu número y tus chats, y sigues contestando desde tu teléfono. Si contestas tú, el asistente se calla en ese chat."),
        h("p", { class: "c-muted" }, "Hazlo desde una computadora, con tu teléfono a la mano. ¿Usas WhatsApp normal? Primero pasa tu número a WhatsApp Business."),
        h(
          "div",
          { class: "c-row" },
          button("Conectar mi número", async () => (await openLogin("/channels/whatsapp/connect-url"), close()), "btn-primary"),
          button("Ver cómo pasarlo", () => (close(), moveToBusiness(c))),
        ),
      ),
    );

  function whatsappForm(c) {
    if (state.whatsappVia === "kapso") return kapsoForm(c);
    preloadFacebook().catch(() => {});
    modal("Conectar WhatsApp", (close) =>
      h(
        "div",
        { class: "c-stack" },
        h("p", {}, "¿Qué número vas a usar?"),
        h(
          "div",
          { class: "c-choice" },
          h("strong", {}, "El que ya uso con mis clientes"),
          h("p", { class: "c-muted" }, "Conservas tu número y tus chats, y sigues contestando desde tu teléfono. Si contestas tú, el asistente se calla en ese chat."),
          h("p", {}, "¿Usas WhatsApp normal? Primero pasa tu número a WhatsApp Business."),
          button("Ver cómo pasarlo", () => (close(), moveToBusiness(c))),
          button("Conectar mi número actual", () => launchSignup(false, close), "btn-primary"),
        ),
        h(
          "div",
          { class: "c-choice" },
          h("strong", {}, "Un número nuevo"),
          h("p", { class: "c-muted" }, "Uno que no esté en ninguna app de WhatsApp y que pueda recibir un SMS o una llamada."),
          button("Registrar número nuevo", () => launchSignup(true, close)),
        ),
        h("p", { class: "c-muted" }, "Se abre una ventana de Meta. Entra con el Facebook de tu negocio y sigue los pasos."),
        h("div", {}, h("button", { type: "button", class: "c-link", onClick: () => (close(), fieldsForm(c)) }, "Ya tengo los datos de mi cuenta y prefiero escribirlos")),
      ),
    );
  }

  function askPin() {
    modal("PIN de WhatsApp", (close) => {
      const pin = h("input", { type: "text", inputmode: "numeric", maxlength: "6", autocomplete: "off", placeholder: "6 números" });
      return h(
        "div",
        { class: "c-stack" },
        h("p", { class: "c-muted" }, "Este número ya tenía verificación en dos pasos. Escribe ese PIN. Si no lo recuerdas, cámbialo en WhatsApp Manager, en Números de teléfono, Verificación en dos pasos."),
        field("PIN", pin),
        h("div", {}, button("Activar número", async () => {
          const result = await send("POST", "/channels/whatsapp/register", { pin: pin.value });
          if (result.problem) throw new Error(result.problem);
          finish(result, close);
        }, "btn-primary")),
      );
    });
  }

  async function check(c) {
    const s = await send("POST", `/channels/${c.channel}/check`);
    toast(s.problem || ["Funciona", ...(s.details || [])].join(" · "), !s.ok);
    if (Boolean(c.problem) !== Boolean(s.problem)) reload();
  }

  async function disconnect(c) {
    const extra = c.channel === "telegram" ? " Tus avisos por Telegram también dejan de llegar." : "";
    if (!confirm(`¿Desconectar ${c.displayName}? El asistente deja de contestar ahí. Tus contactos y conversaciones se conservan.${extra}`)) return;
    await send("DELETE", `/channels/${c.channel}`);
    toast(`${c.displayName} desconectado`);
    reload();
  }

  // --- Plantillas --------------------------------------------------------

  const STATUS = { APPROVED: ["Aprobada", "ok"], PENDING: ["En revisión", "warn"], IN_APPEAL: ["En apelación", "warn"], REJECTED: ["Rechazada", "bad"], PAUSED: ["Pausada por Meta", "bad"], DISABLED: ["Desactivada", "bad"], PENDING_DELETION: ["Borrándose", ""] };
  const CATEGORY = { UTILITY: "Aviso", MARKETING: "Promoción", AUTHENTICATION: "Código" };
  const statusChip = (t) => {
    const [label, cls] = STATUS[t.status] || [t.status, ""];
    return h("span", { class: `c-chip ${cls}` }, label);
  };

  let cache = null;
  const templates = async (fresh) => (cache && !fresh ? cache : (cache = await K.api("/crm/whatsapp-templates")));

  async function paintTemplates() {
    const root = $("waTemplates");
    fill(root, h("p", { class: "c-muted" }, "Consultando tus plantillas en Meta…"));
    const data = await templates(true);
    const used = new Set(data.templates.map((t) => t.sourceText));
    const missing = data.presets.filter((p) => !used.has(p.text.trim()));
    fill(root,
      h(
        "div",
        { class: "c-head" },
        h("div", {}, h("h2", { style: "font-size:1.15rem;margin:0 0 4px" }, "Plantillas de WhatsApp"), h("p", { class: "page-sub", style: "max-width:62ch" }, "Si alguien no te ha escrito en 24 horas, WhatsApp solo deja mandarle un mensaje que Meta aprobó antes. Suele tardar minutos, a veces un día.")),
        button("Nueva plantilla", () => templateForm({}), "btn-primary"),
      ),
      data.error && h("div", { class: "c-note", style: "margin-bottom:14px" }, data.error),
      h("div", { class: "c-note", style: "margin-bottom:14px" }, "Meta te cobra a ti cada plantilla que entregas. Referencia para México: cerca de US$0.04 por promoción y menos de US$0.01 por aviso. ", h("a", { href: "https://business.facebook.com/wa/manage/home/", target: "_blank", rel: "noopener", class: "c-link" }, "Agrega tu forma de pago en WhatsApp Manager"), "."),
      missing.length > 0 && h("div", { class: "panel" }, h("h3", {}, "Listas para tu giro"), missing.map((p) => h("div", { class: "c-list-item" }, h("div", { class: "c-grow" }, h("div", {}, h("strong", {}, p.title), " ", h("span", { class: "c-chip" }, CATEGORY[p.category])), h("div", { class: "c-muted" }, p.hint)), button("Revisar y enviar", () => templateForm(p), "btn-secondary c-small")))),
      data.templates.length > 0 && h("div", { class: "panel" }, h("h3", {}, "Las tuyas"), data.templates.map(templateRow)),
    );
  }

  const templateRow = (t) =>
    h(
      "div",
      { class: "c-list-item", style: "align-items:flex-start" },
      h(
        "div",
        { class: "c-grow" },
        h("div", { class: "c-row", style: "gap:6px;margin-bottom:5px" }, statusChip(t), h("span", { class: "c-chip" }, CATEGORY[t.category] || t.category), h("span", { class: "c-muted c-ellipsis" }, t.name)),
        h("div", { style: "white-space:pre-wrap;overflow-wrap:anywhere" }, K.sampleVars(t.sourceText || t.body)),
        t.buttons.length > 0 && h("div", { class: "c-row", style: "gap:5px;margin-top:7px" }, t.buttons.map((b) => h("span", { class: "c-tag" }, b))),
        t.reason && t.status !== "APPROVED" && h("div", { class: "c-muted", style: "margin-top:6px" }, t.reason),
        !t.usable && h("div", { class: "c-muted", style: "margin-top:6px" }, "Se hizo fuera de la consola con un formato que aquí no se puede llenar."),
      ),
      button("Borrar", async () => {
        if (!confirm("¿Borrar esta plantilla también en Meta? Los envíos que la usan dejarán de salir.")) return;
        await send("DELETE", `/crm/whatsapp-templates/${t.id}`);
        await paintTemplates();
      }, "btn-danger c-small"),
    );

  function templateForm(draft, done) {
    modal("Nueva plantilla", (close) => {
      const title = h("input", { type: "text", maxlength: "60", value: draft.title || "", placeholder: "ej. Aviso de vacuna" });
      const text = h("textarea", { rows: "5", maxlength: "1024" });
      text.value = draft.text || "";
      let category = draft.category || "MARKETING";
      const buttons = [0, 1, 2].map((i) => h("input", { type: "text", maxlength: "20", value: (draft.buttons || [])[i] || "", placeholder: `Botón ${i + 1}`, "aria-label": `Botón ${i + 1}` }));
      const bubble = h("div", { class: "c-bubble" });
      const preview = () => {
        const marketing = category === "MARKETING";
        const labels = [...buttons.map((b) => b.value.trim()).filter(Boolean), marketing && "No más promociones"].filter(Boolean);
        fill(bubble, K.sampleVars(text.value) || "Así se verá tu mensaje.", marketing && h("div", { class: "c-muted", style: "margin-top:6px" }, "Responde BAJA para no recibir promociones"), labels.length > 0 && h("div", { class: "c-row", style: "gap:5px;margin-top:9px" }, labels.map((l) => h("span", { class: "c-tag" }, l))));
      };
      [text, ...buttons].forEach((el) => el.addEventListener("input", preview));
      preview();
      return h(
        "div",
        { class: "c-stack" },
        field("Nombre", title),
        field("Qué es", K.select([["UTILITY", "Aviso: sobre una cita o algo que la persona ya pidió"], ["MARKETING", "Promoción: ofertas, invitaciones a volver, felicitaciones"]], category, (v) => ((category = v), preview())), "Si mandas una promoción como aviso, Meta la cambia de tipo o la rechaza."),
        field("Mensaje", text, "No puede empezar ni terminar con un dato variable. Usa {{texto}} para dejar un hueco que llenas en cada envío."),
        K.variableButtons(text, preview),
        h("div", { class: "c-field" }, h("span", {}, "Botones de respuesta (opcional)"), h("div", { class: "c-row nowrap" }, buttons)),
        bubble,
        h("div", {}, button("Enviar a aprobación", async () => {
          await send("POST", "/crm/whatsapp-templates", { title: title.value, category, text: text.value, buttons: buttons.map((b) => b.value) });
          cache = null;
          close();
          toast("Enviada a Meta. Aquí verás cuando la apruebe");
          if (done) done();
          else await paintTemplates();
        }, "btn-primary")),
      );
    });
  }

  // Bloque "plantilla" de recordatorios, difusiones y automatizaciones.
  // spec: { title, category, text(), buttons() }. Si ya hay una con el mismo
  // texto se usa sola; elegir otra a mano queda como opción.
  async function templateBlock(spec, current, onPick) {
    if (!(await templates()).connected) return null;
    const root = h("div", { class: "c-stack" });
    const paint = async () => {
      const data = await templates();
      const same = data.templates.find((t) => t.sourceText === spec.text().trim() && t.usable);
      const others = data.templates.filter((t) => t.status === "APPROVED" && t.usable);
      const create = button(same ? "Corregir y volver a enviar" : "Crear plantilla con este texto", () => templateForm({ title: spec.title, category: spec.category, text: spec.text(), buttons: spec.buttons() }, () => paint().catch(fail)), "btn-secondary c-small");
      fill(root,
        data.error && h("div", { class: "c-note" }, data.error),
        same
          ? h("div", { class: "c-row" }, statusChip(same), h("span", { class: "c-muted" }, same.status === "APPROVED" ? "Se usa sola cuando pasaron 24 horas." : same.status === "PENDING" ? "Saldrá sola en cuanto Meta la apruebe." : same.reason || ""), ["REJECTED", "DISABLED"].includes(same.status) && create)
          : !current && h("div", { class: "c-row" }, h("span", { class: "c-muted" }, "Sin plantilla, quien no ha escrito en 24 horas no lo recibe por WhatsApp."), create),
        others.length > 0 && manualPicker(others, current, (t) => onPick((current = t))),
      );
    };
    await paint();
    root.refresh = () => paint().catch(fail);
    return root;
  }

  function manualPicker(list, current, onPick, label = "Usar otra plantilla aprobada") {
    const key = (t) => `${t.name}|${t.language}`;
    const params = h("div", { class: "c-stack" });
    const pick = (value) => {
      const t = list.find((x) => key(x) === value);
      if (!t) return fill(params), onPick(null);
      const kept = current && current.name === t.name ? current.params : t.params || [];
      const picked = { name: t.name, language: t.language, buttons: t.buttons, params: Array.from({ length: t.paramCount }, (_, i) => kept[i] || (!t.params && i === 0 ? "{{nombre}}" : "")) };
      onPick(picked);
      fill(params, h("p", { class: "c-muted", style: "white-space:pre-wrap" }, t.body), picked.params.map((p, i) => field(`Dato {{${i + 1}}}`, h("input", { type: "text", value: p, placeholder: "ej. {{nombre}} o un texto", onInput: (e) => (picked.params[i] = e.target.value) }))));
    };
    const value = current ? `${current.name}|${current.language}` : "";
    const el = h("details", { open: Boolean(value) }, h("summary", { class: "c-link", style: "cursor:pointer" }, label), h("div", { class: "c-stack", style: "margin-top:10px" }, K.select([["", "Ninguna"], ...list.map((t) => [key(t), `${t.name} (${CATEGORY[t.category] || t.category})`])], value, pick, { "aria-label": "Plantilla aprobada" }), params));
    if (value) pick(value);
    return el;
  }

  // Selector suelto para retomar una conversación cerrada.
  async function approvedPicker(onPick) {
    const data = await templates(true);
    const list = data.templates.filter((t) => t.status === "APPROVED" && t.usable);
    if (!list.length) return null;
    const el = manualPicker(list, null, onPick, "Elige la plantilla");
    el.open = true;
    return el;
  }

  window.RadChannels = { load, templateBlock, approvedPicker, reset: () => (cache = null) };
})();
