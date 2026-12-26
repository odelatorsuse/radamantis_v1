// Automatizaciones: lista, plantillas del giro y editor visual.
(function () {
  "use strict";
  const K = window.RadCRM.kit;
  const { h, fill, $, send, field, select, button, head, toast, fail } = K;

  const TRIGGERS = {
    welcome: ["Alguien escribe por primera vez", "Saluda y ofrece un menú"],
    keyword: ["El mensaje contiene una palabra", "Ej. promo, precios, vacunas"],
    appointment_booked: ["Se agenda una cita", "Pide datos o manda indicaciones"],
    date_field: ["Llega una fecha de su ficha", "Vacunas, controles, cumpleaños"],
    tag_added: ["Se le pone una etiqueta", "Seguimientos por grupo"],
    manual: ["Solo cuando yo lo envíe", "Desde la ficha del contacto"],
  };
  const TYPES = {
    message: "Mensaje",
    question: "Pregunta",
    condition: "Condición",
    action: "Acción",
    wait: "Espera",
    ai: "Asistente IA",
  };
  const ACTIONS = { add_tag: "Poner etiqueta", remove_tag: "Quitar etiqueta", set_field: "Guardar un dato", set_stage: "Mover en el embudo", handoff: "Pasar a una persona", notify_owner: "Avisarme por Telegram", opt_in: "Registrar permiso para promociones" };
  const OPERATORS = { has_tag: "Tiene la etiqueta", not_has_tag: "No tiene la etiqueta", stage_is: "Está en la etapa", field_filled: "Ya tiene el dato", field_is: "El dato es igual a" };
  const UNITS = { minutes: "minutos", hours: "horas", days: "días" };

  const stageLabel = (id) => (K.settings.stages.find((s) => s.id === id) || { label: id || "?" }).label;
  const fieldOptions = () => [["nombre", "Nombre"], ["telefono", "Teléfono"], ["correo", "Correo"], ...K.settings.fields.map((f) => [f.key, f.label])];
  const conditionFields = () => [...fieldOptions(), ["permiso_promociones", "Permiso para promociones"]];
  const fieldLabel = (key) => (conditionFields().find((f) => f[0] === key) || [0, key || "?"])[1];

  function describeTrigger(f) {
    const c = f.triggerConfig || {};
    if (f.triggerType === "keyword") return `Cuando el mensaje contiene: ${(c.keywords || []).join(", ") || "(sin definir)"}`;
    if (f.triggerType === "tag_added") return `Cuando se pone la etiqueta «${c.tag || "?"}»`;
    if (f.triggerType === "date_field") {
      const days = Math.abs(c.offsetDays || 0);
      const when = !c.offsetDays ? "El día de" : `${days} ${days === 1 ? "día" : "días"} ${c.offsetDays < 0 ? "antes de" : "después de"}`;
      return `${when} ${fieldLabel(c.field)}${c.yearly ? ", cada año" : ""}`;
    }
    return TRIGGERS[f.triggerType][0];
  }

  // --- Lista -------------------------------------------------------------

  const create = () => openEditor({ name: "Nueva automatización", active: false, triggerType: "keyword", triggerConfig: { keywords: [] }, startNode: null, nodes: [] });

  const TRIGGER_ICONS = {
    welcome: K.ICONS.chat,
    keyword: "M4 9h16M4 15h16M10 4L8 20M16 4l-2 16",
    appointment_booked: K.ICONS.calendar,
    date_field: K.ICONS.bell,
    tag_added: "M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9zM7.5 7.5h.01",
    manual: "M22 2 11 13M22 2l-7 20-4-9-9-4z",
  };
  const title = (f) => h("div", { class: "c-person c-grow" }, K.badge(TRIGGER_ICONS[f.triggerType]), h("div", {}, h("h3", {}, f.name), h("div", { class: "c-muted" }, describeTrigger(f))));

  async function load() {
    const [{ flows, templates }, settings] = await Promise.all([K.api("/crm/flows"), K.api("/crm/settings")]);
    Object.assign(K.settings, settings);
    const available = templates.filter((t) => !t.installed);
    fill($("crm-automatizacion"),
      head("Automatización", "Conversaciones que corren solas. Si el cliente se sale del guion, contesta el asistente.", button("Crear desde cero", create, "btn-primary")),
      flows.length > 0 &&
        h(
          "div",
          { class: "c-grid", style: "margin-bottom:28px" },
          flows.map((f) =>
            h(
              "div",
              { class: "panel" },
              h("div", { class: "c-row nowrap", style: "align-items:flex-start" }, title(f), h("input", { type: "checkbox", class: "c-switch", checked: f.active, "aria-label": `Activar ${f.name}`, onChange: (e) => toggle(f, e.target) })),
              h("div", { class: "c-muted", style: "margin-top:auto" }, f.stats.started ? `${f.stats.started} iniciadas · ${f.stats.completed} terminadas · ${f.stats.active} en curso${f.stats.failed ? ` · ${f.stats.failed} con error` : ""}` : "Aún no se ha usado"),
              h("div", { class: "c-row" }, button("Editar", () => openEditor(f), "btn-secondary c-small"), button("Borrar", async () => { if (!confirm(`¿Borrar «${f.name}» y su historial de uso?`)) return; await send("DELETE", `/crm/flows/${f.id}`); await load(); }, "btn-danger c-small")),
            ),
          ),
        ),
      available.length > 0 && [
        h("h3", { style: "margin-bottom:12px" }, "Listas para tu giro"),
        h(
          "div",
          { class: "c-grid" },
          available.map((t) =>
            h(
              "div",
              { class: "panel" },
              title(t),
              h("p", { class: "c-bubble", style: "margin:0" }, K.sampleVars((t.nodes.find((n) => n.text) || { text: "" }).text)),
              h("div", { class: "c-row", style: "margin-top:auto" }, button("Activar", async () => { await send("POST", "/crm/flows", { ...t, active: true }); toast(`«${t.name}» está activa`); await load(); }, "btn-primary c-small"), button("Revisar antes", () => openEditor({ ...t, active: false }), "btn-secondary c-small")),
            ),
          ),
        ),
      ],
    );
  }

  async function toggle(f, input) {
    try {
      await send("PUT", `/crm/flows/${f.id}`, { ...f, active: input.checked });
      f.active = input.checked;
      toast(f.active ? "Activa" : "Apagada");
    } catch (err) {
      input.checked = !input.checked;
      fail(err);
    }
  }

  // --- Editor ------------------------------------------------------------

  const NODE_W = 250;

  function openEditor(source) {
    const flow = JSON.parse(JSON.stringify(source));
    // El disparador se dibuja como un paso más: la primera vez se le hace
    // lugar a la izquierda.
    if (flow.triggerConfig.sx === undefined) {
      if (flow.nodes.some((n) => (n.x || 0) < 320)) flow.nodes.forEach((n) => (n.x = (n.x || 0) + 320));
      Object.assign(flow.triggerConfig, { sx: 30, sy: (flow.nodes[0] && flow.nodes[0].y) || 60 });
    }
    const original = JSON.stringify(flow);
    let selected = "start";
    let zoom = window.innerWidth < 800 ? 0.7 : 1;
    const byId = (id) => flow.nodes.find((n) => n.id === id);

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const stage = h("div", { class: "f-stage" });
    const canvas = h("div", { class: "f-canvas", onPointerdown: (e) => { if (e.target === canvas || e.target === stage) { selected = null; paint(); } } }, stage);
    const side = h("div", { class: "f-side" });
    const name = h("input", { type: "text", value: flow.name, "aria-label": "Nombre de la automatización", onInput: (e) => (flow.name = e.target.value) });
    const active = h("input", { type: "checkbox", class: "c-switch", checked: flow.active, "aria-label": "Activa", onChange: (e) => (flow.active = e.target.checked) });

    const dirty = () => JSON.stringify(flow) !== original;
    const close = () => {
      if (dirty() && !confirm("Tienes cambios sin guardar. ¿Salir de todos modos?")) return;
      root.remove();
    };
    const save = async () => {
      if (flow.id) await send("PUT", `/crm/flows/${flow.id}`, flow);
      else await send("POST", "/crm/flows", flow);
      root.remove();
      toast(flow.active ? "Guardada y activa" : "Guardada como borrador");
      await load();
    };

    const startPos = () => ({ x: flow.triggerConfig.sx, y: flow.triggerConfig.sy });

    // Salidas de un paso: [texto, leer destino, escribir destino].
    function outputs(node) {
      if (node === "start") return [["Empieza", () => flow.startNode, (v) => (flow.startNode = v)]];
      if (node.type === "message" && node.buttons && node.buttons.length) return node.buttons.map((b) => [b.title || "(botón)", () => b.next, (v) => (b.next = v)]);
      if (node.type === "condition") return [["Sí", () => node.yes, (v) => (node.yes = v)], ["No", () => node.no, (v) => (node.no = v)]];
      if (node.type === "ai") return [];
      return [[node.type === "question" ? "Cuando conteste" : "Después", () => node.next, (v) => (node.next = v)]];
    }

    function summary(n) {
      if (n.type === "message" || n.type === "question") return K.sampleVars(n.text || "") || "(sin texto)";
      if (n.type === "condition") return `${OPERATORS[n.operator]}: ${n.operator === "stage_is" ? stageLabel(n.value || n.key) : n.operator.startsWith("field") ? fieldLabel(n.key) + (n.operator === "field_is" ? ` = ${n.value || "?"}` : "") : n.key || n.value || "?"}`;
      if (n.type === "wait") return `${n.amount} ${UNITS[n.unit]}`;
      if (n.type === "ai") return n.prompt || "Contesta lo que el cliente escribió";
      const v = n.action === "set_stage" ? stageLabel(n.value || n.key) : n.action === "set_field" ? `${fieldLabel(n.key)} = ${n.value || "?"}` : n.value || n.key || "";
      return `${ACTIONS[n.action]}${v ? `: ${v}` : ""}`;
    }

    function nodeEl(id) {
      const isStart = id === "start";
      const n = isStart ? null : byId(id);
      const pos = isStart ? startPos() : { x: n.x || 0, y: n.y || 0 };
      const header = h("header", {}, isStart ? "Cuándo empieza" : TYPES[n.type]);
      const el = h(
        "div",
        { class: `f-node${selected === id ? " on" : ""}`, "data-id": id, style: `left:${pos.x}px;top:${pos.y}px`, tabindex: "0", role: "button", "aria-label": isStart ? "Disparador" : `${TYPES[n.type]}: ${summary(n)}` },
        header,
        h("div", { class: "body" }, isStart ? describeTrigger(flow) : summary(n)),
        outputs(isStart ? "start" : n).map(([label, get, set], i) =>
          h("div", { class: "f-out" }, h("span", { class: "c-ellipsis", style: "display:block" }, label), h("button", { type: "button", class: `f-port${get() ? " linked" : ""}`, "data-port": `${id}:${i}`, title: "Arrastra hasta otro paso para conectarlos", "aria-label": `Conectar «${label}»`, onPointerdown: (e) => startLink(e, id, set) })),
        ),
      );
      el.addEventListener("keydown", (e) => {
        if (e.target !== el) return;
        if (e.key === "Enter") { selected = id; paint(); }
        if ((e.key === "Delete" || e.key === "Backspace") && !isStart) removeNode(id);
      });
      el.addEventListener("click", () => { if (selected !== id) { selected = id; paint(); } });
      header.addEventListener("pointerdown", (e) => {
        const from = { x: e.clientX, y: e.clientY };
        header.setPointerCapture(e.pointerId);
        const move = (ev) => {
          pos.x = Math.max(0, pos.x + (ev.clientX - from.x) / zoom);
          pos.y = Math.max(0, pos.y + (ev.clientY - from.y) / zoom);
          [from.x, from.y] = [ev.clientX, ev.clientY];
          el.style.left = `${pos.x}px`;
          el.style.top = `${pos.y}px`;
          drawLinks();
        };
        const up = () => {
          header.removeEventListener("pointermove", move);
          if (isStart) [flow.triggerConfig.sx, flow.triggerConfig.sy] = [Math.round(pos.x), Math.round(pos.y)];
          else [n.x, n.y] = [Math.round(pos.x), Math.round(pos.y)];
          resizeStage();
        };
        header.addEventListener("pointermove", move);
        header.addEventListener("pointerup", up, { once: true });
      });
      return el;
    }

    const point = (clientX, clientY) => {
      const r = stage.getBoundingClientRect();
      return { x: (clientX - r.left) / zoom, y: (clientY - r.top) / zoom };
    };
    const curve = (a, b) => {
      const d = Math.max(50, Math.abs(b.x - a.x) / 2);
      return `M${a.x},${a.y} C${a.x + d},${a.y} ${b.x - d},${b.y} ${b.x},${b.y}`;
    };
    const portPoint = (key) => {
      const r = stage.querySelector(`[data-port="${key}"]`).getBoundingClientRect();
      return point(r.left + r.width / 2, r.top + r.height / 2);
    };
    const addPath = (d, cls) => {
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", d);
      if (cls) p.setAttribute("class", cls);
      svg.append(p);
      return p;
    };

    function drawLinks() {
      fill(svg);
      for (const id of ["start", ...flow.nodes.map((n) => n.id)]) {
        outputs(id === "start" ? "start" : byId(id)).forEach(([, get], i) => {
          const target = get() && stage.querySelector(`.f-node[data-id="${get()}"]`);
          if (!target) return;
          const r = target.getBoundingClientRect();
          addPath(curve(portPoint(`${id}:${i}`), point(r.left, r.top + 20 * zoom)));
        });
      }
    }

    function startLink(e, fromId, set) {
      e.preventDefault();
      e.stopPropagation();
      const port = e.currentTarget;
      const a = portPoint(port.dataset.port);
      const line = addPath(curve(a, a), "live");
      let over = null;
      const move = (ev) => {
        line.setAttribute("d", curve(a, point(ev.clientX, ev.clientY)));
        const hit = document.elementFromPoint(ev.clientX, ev.clientY);
        const node = hit && hit.closest(".f-node");
        if (over) over.classList.remove("target");
        over = node && node.dataset.id !== "start" && node.dataset.id !== fromId ? node : null;
        if (over) over.classList.add("target");
      };
      const up = (ev) => {
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointercancel", up);
        if (over && ev.type === "pointerup") set(over.dataset.id);
        else if (ev.type === "pointerup") {
          const p = point(ev.clientX, ev.clientY);
          // Soltar en el vacío desconecta; un simple toque no cambia nada.
          if (Math.hypot(p.x - a.x, p.y - a.y) > 25) set(null);
        }
        selected = fromId;
        paint();
      };
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up, { once: true });
      document.addEventListener("pointercancel", up, { once: true });
    }

    function resizeStage() {
      const xs = flow.nodes.map((n) => n.x || 0);
      const ys = flow.nodes.map((n) => n.y || 0);
      stage.style.width = `${Math.max(1100, ...xs.map((x) => x + 500))}px`;
      stage.style.height = `${Math.max(700, ...ys.map((y) => y + 500))}px`;
      stage.style.transform = `scale(${zoom})`;
      drawLinks();
    }

    function paint() {
      const focusId = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.id : null;
      fill(stage, svg, nodeEl("start"), ...flow.nodes.map((n) => nodeEl(n.id)));
      resizeStage();
      if (focusId) { const el = stage.querySelector(`.f-node[data-id="${focusId}"]`); if (el) el.focus({ preventScroll: true }); }
      fill(side, ...[].concat(inspector()).flat(Infinity).filter(Boolean));
    }
    // Al escribir en el panel solo se redibuja el lienzo, para no perder el foco.
    const refresh = () => {
      fill(stage, svg, nodeEl("start"), ...flow.nodes.map((n) => nodeEl(n.id)));
      drawLinks();
    };

    function addNode(type) {
      let i = flow.nodes.length + 1;
      while (byId(`p${i}`)) i += 1;
      const base = { id: `p${i}`, type };
      const defaults = { message: { text: "", next: null }, question: { text: "", saveTo: "nombre", next: null }, condition: { operator: "has_tag", key: "", yes: null, no: null }, action: { action: "add_tag", value: "", next: null }, wait: { amount: 1, unit: "days", next: null }, ai: { prompt: "" } };
      const from = selected === "start" ? "start" : selected && byId(selected);
      const pos = from === "start" ? startPos() : from ? { x: from.x || 0, y: from.y || 0 } : { x: canvas.scrollLeft / zoom, y: canvas.scrollTop / zoom + 60 };
      const free = from && outputs(from).find(([, get]) => !get());
      const taken = from ? outputs(from).filter(([, get]) => get()).length : 0;
      const node = { ...base, ...defaults[type], x: Math.round(pos.x + NODE_W + 80), y: Math.round(pos.y + taken * 150) };
      while (flow.nodes.some((n) => Math.abs(n.x - node.x) < 200 && Math.abs(n.y - node.y) < 120)) node.y += 140;
      flow.nodes.push(node);
      if (free) free[2](node.id);
      selected = node.id;
      paint();
      const el = stage.querySelector(`.f-node[data-id="${node.id}"]`);
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      const input = side.querySelector("textarea, input, select");
      if (input) input.focus();
    }

    function removeNode(id) {
      flow.nodes = flow.nodes.filter((n) => n.id !== id);
      for (const n of ["start", ...flow.nodes]) outputs(n).forEach(([, get, set]) => get() === id && set(null));
      selected = null;
      paint();
    }

    // --- Panel lateral ---

    const area = (value, onInput, rows = 4, placeholder = "") => {
      const el = h("textarea", { rows: String(rows), placeholder, maxlength: "1000", onInput: (e) => (onInput(e.target.value), refresh()) });
      el.value = value || "";
      return el;
    };
    const input = (value, onInput, extra = {}) => h("input", { type: "text", value: value === undefined || value === null ? "" : String(value), onInput: (e) => (onInput(e.target.value), refresh()), ...extra });
    const choose = (options, value, onChange) => select(options, value, (v) => (onChange(v), paint()));
    const targetSelect = (label, get, set) => field(label, choose([["", "Nada, aquí termina"], ...flow.nodes.filter((n) => n.id !== selected).map((n) => [n.id, `${TYPES[n.type]}: ${summary(n).slice(0, 40)}`])], get() || "", (v) => set(v || null)));

    function inspector() {
      if (!selected) return h("p", { class: "c-muted" }, "Elige un paso para editarlo. Arrastra el círculo de un paso hasta otro para conectarlos.");
      if (selected === "start") return triggerInspector();
      const n = byId(selected);
      const body = {
        message: () => {
          const text = area(n.text, (v) => (n.text = v));
          return [
            field("Mensaje", text),
            h("div", { style: "margin-bottom:14px" }, K.variableButtons(text)),
            field("Foto (enlace https, opcional)", input(n.photoUrl, (v) => (n.photoUrl = v.trim() || null))),
            h("div", { class: "c-field" }, h("span", {}, "Botones")),
            (n.buttons || []).map((b, i) =>
              h(
                "div",
                { class: "f-btnrow" },
                h("div", { class: "c-row nowrap" }, input(b.title, (v) => (b.title = v), { maxlength: "20", "aria-label": `Botón ${i + 1}` }), h("button", { type: "button", class: "btn-danger c-small", "aria-label": "Quitar botón", onClick: () => { n.buttons.splice(i, 1); if (!n.buttons.length) delete n.buttons; paint(); } }, "×")),
              ),
            ),
            (n.buttons || []).length < 10 && button("Agregar botón", () => { n.buttons = [...(n.buttons || []), { title: "", next: n.buttons ? null : n.next || null }]; paint(); }, "btn-secondary c-small", { style: "margin-bottom:14px" }),
            (n.buttons || []).length > 3 && h("p", { class: "c-muted" }, "Con más de 3 botones, WhatsApp los muestra como lista."),
            ["date_field", "tag_added", "manual"].includes(flow.triggerType) && templateField(n),
          ];
        },
        question: () => {
          const text = area(n.text, (v) => (n.text = v), 3);
          return [field("Pregunta", text), h("div", { style: "margin-bottom:14px" }, K.variableButtons(text)), field("Guardar la respuesta en", choose(fieldOptions(), n.saveTo, (v) => (n.saveTo = v)), "Si es fecha, número, correo o teléfono se valida solo.")];
        },
        condition: () => [
          field("Si el contacto…", choose(Object.entries(OPERATORS), n.operator, (v) => { n.operator = v; n.key = v.startsWith("field") ? "nombre" : ""; n.value = v === "stage_is" ? "nuevo" : ""; })),
          n.operator === "stage_is"
            ? field("Etapa", choose(K.settings.stages.map((s) => [s.id, s.label]), n.value, (v) => (n.value = v)))
            : n.operator.startsWith("field")
              ? [field("Dato", choose(conditionFields(), n.key, (v) => (n.key = v))), n.operator === "field_is" && field("Es igual a", input(n.value, (v) => (n.value = v)))]
              : field("Etiqueta", input(n.key, (v) => (n.key = v), { list: "crmTags" })),
        ],
        action: () => [
          field("Qué hacer", choose(Object.entries(ACTIONS), n.action, (v) => { n.action = v; n.key = v === "set_field" ? "nombre" : ""; n.value = v === "set_stage" ? "interesado" : ""; if (v === "set_stage" && !K.settings.stages.some((s) => s.id === "interesado")) n.value = K.settings.stages[0].id; })),
          n.action === "set_stage" && field("Etapa", choose(K.settings.stages.map((s) => [s.id, s.label]), n.value, (v) => (n.value = v))),
          n.action === "set_field" && [field("Dato", choose(fieldOptions(), n.key, (v) => (n.key = v))), field("Valor", input(n.value, (v) => (n.value = v)))],
          (n.action === "add_tag" || n.action === "remove_tag") && field("Etiqueta", input(n.value, (v) => (n.value = v), { list: "crmTags" })),
          (n.action === "handoff" || n.action === "notify_owner") && field(n.action === "handoff" ? "Motivo que verás" : "Aviso", area(n.value, (v) => (n.value = v), 2), "Los avisos llegan por Telegram si activaste las alertas en Ajustes."),
          n.action === "handoff" && h("p", { class: "c-muted" }, "El asistente se pausa en ese chat. El siguiente mensaje sí se envía, como despedida."),
        ],
        wait: () => h("div", { class: "c-row nowrap" }, field("Esperar", input(n.amount, (v) => (n.amount = Number(v)), { type: "number", min: "1" })), field("Unidad", choose(Object.entries(UNITS), n.unit, (v) => (n.unit = v)))),
        ai: () => [field("Qué debe resolver", area(n.prompt, (v) => (n.prompt = v), 5, "Ej. Quiero agendar una cita."), "Escríbelo como si lo pidiera el cliente. Vacío: contesta lo último que escribió."), h("p", { class: "c-muted" }, "Desde aquí sigue el asistente: consulta tu información, agenda y responde libremente.")],
      }[n.type]();
      return [
        h("div", { class: "c-row nowrap", style: "justify-content:space-between;margin-bottom:14px" }, h("h3", {}, TYPES[n.type]), h("button", { type: "button", class: "btn-danger c-small", onClick: () => removeNode(n.id) }, "Quitar")),
        body,
        outputs(n).map(([label, get, set]) => targetSelect(n.type === "message" && n.buttons ? `Al tocar «${label}»` : n.type === "condition" ? `Si la respuesta es ${label.toLowerCase()}` : label, get, set)),
      ];
    }

    function templateField(n) {
      const slot = h("div");
      const spec = { title: flow.name, category: "MARKETING", text: () => n.text || "", buttons: () => (n.buttons || []).map((b) => b.title) };
      window.RadChannels.templateBlock(spec, n.template || null, (t) => (n.template = t)).then((el) => el && fill(slot, h("div", { class: "c-field" }, h("span", {}, "En WhatsApp, pasadas 24 horas"), el)), fail);
      return slot;
    }

    function triggerInspector() {
      const c = flow.triggerConfig;
      const words = () => field("Palabras, separadas por comas", input((c.keywords || []).join(", "), (v) => (c.keywords = v.split(",").map((k) => k.trim()).filter(Boolean)), { placeholder: "promo, precios" }));
      return [
        h("h3", { style: "margin-bottom:14px" }, "Cuándo empieza"),
        field("Disparador", choose(Object.entries(TRIGGERS).map(([id, [label]]) => [id, label]), flow.triggerType, (v) => { flow.triggerType = v; flow.triggerConfig = { sx: c.sx, sy: c.sy, ...(v === "date_field" ? { field: (K.settings.fields.find((f) => f.type === "date") || {}).key, offsetDays: -1 } : v === "welcome" ? { greetingOnly: true } : {}) }; })),
        h("p", { class: "c-muted" }, TRIGGERS[flow.triggerType][1]),
        flow.triggerType === "keyword" && words(),
        flow.triggerType === "welcome" && [
          h("label", { class: "c-row nowrap", style: "align-items:flex-start;color:var(--text);font-weight:400;margin:0 0 14px" }, h("input", { type: "checkbox", style: "width:auto;margin-top:4px", checked: !!c.greetingOnly, onChange: (e) => (c.greetingOnly = e.target.checked) }), h("span", {}, "Solo si empieza con un saludo. Si llega con una pregunta, la contesta el asistente.")),
          words(),
        ],
        flow.triggerType === "tag_added" && field("Etiqueta", input(c.tag, (v) => (c.tag = v), { list: "crmTags" })),
        flow.triggerType === "date_field" && dateTrigger(c),
        targetSelect("Primer paso", () => flow.startNode, (v) => (flow.startNode = v)),
      ];
    }

    function dateTrigger(c) {
      const dates = K.settings.fields.filter((f) => f.type === "date");
      if (!dates.length) return h("div", { class: "c-note" }, "Primero agrega un dato de tipo fecha en Ajustes, en «Datos de cada contacto».");
      const apply = (days, side) => (c.offsetDays = side === "before" ? -days : days);
      const sideValue = (c.offsetDays || 0) <= 0 ? "before" : "after";
      return [
        field("Fecha", choose(dates.map((f) => [f.key, f.label]), c.field, (v) => (c.field = v))),
        h("div", { class: "c-row nowrap" }, field("Días", input(Math.abs(c.offsetDays || 0), (v) => apply(Math.max(0, Math.floor(Number(v) || 0)), sideValue), { type: "number", min: "0" })), field("Momento", choose([["before", "antes"], ["after", "después"]], sideValue, (v) => apply(Math.abs(c.offsetDays || 0) || 1, v)))),
        h("label", { class: "c-row nowrap", style: "color:var(--text);font-weight:400;margin:0 0 14px" }, h("input", { type: "checkbox", style: "width:auto", checked: !!c.yearly, onChange: (e) => ((c.yearly = e.target.checked), refresh()) }), "Repetir cada año"),
        h("p", { class: "c-muted" }, "Sale después de las 9 de la mañana."),
      ];
    }

    const setZoom = (z) => { zoom = Math.min(1.2, Math.max(0.4, z)); resizeStage(); };
    const root = h(
      "div",
      { class: "f-editor", role: "dialog", "aria-modal": "true", "aria-label": "Editor de automatización" },
      h("div", { class: "f-bar" }, button("← Salir", close, "btn-secondary c-small"), name, h("label", { class: "c-row nowrap", style: "margin:0;color:var(--text)" }, active, "Activa"), h("span", { class: "c-grow" }), button("−", () => setZoom(zoom - 0.15), "btn-secondary c-small", { "aria-label": "Alejar" }), button("+", () => setZoom(zoom + 0.15), "btn-secondary c-small", { "aria-label": "Acercar" }), button("Guardar", save, "btn-primary")),
      h("div", { class: "f-add" }, h("span", { class: "c-muted" }, "Agregar:"), Object.entries(TYPES).map(([type, label]) => h("button", { type: "button", class: "btn-secondary c-small", onClick: () => addNode(type) }, label))),
      h("div", { class: "f-body" }, canvas, side),
    );
    document.body.append(root);
    paint();
  }

  window.RadFlows = { load, create };
})();
