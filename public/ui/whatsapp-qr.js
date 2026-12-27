// WhatsApp por QR (prueba, no oficial) en /admin: la tarjeta para escanear
// en el detalle de cada cliente y el apartado de llaves en Plataforma.
// Es distinto del enlace oficial de Meta (tarjeta "WhatsApp"): ese conecta
// por la API de Meta; este vincula el teléfono como en WhatsApp Web.
(function () {
  var POLL_MS = 3000;
  var MAX_POLL_MS = 4 * 60 * 1000;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function note(text) {
    var p = el("p", null, text);
    p.style.cssText = "font-size:0.8rem;color:var(--text-muted);margin:0";
    return p;
  }

  function warning() {
    var box = el("div", "panel");
    box.style.cssText = "flex-basis:100%;margin:0;border-left:3px solid var(--warn, #d97706);display:grid;gap:6px";
    box.append(
      el("strong", null, "Prueba no oficial"),
      note(
        "Vincula el teléfono como WhatsApp Web. WhatsApp no lo permite en sus términos y puede bloquear el número. " +
          "Usa un número sin importancia, nunca el de un cliente real todavía, y no mandes mensajes masivos ni en frío. " +
          "Para la conexión oficial usa la tarjeta WhatsApp."
      )
    );
    return box;
  }

  function scanSteps() {
    var ol = el("ol");
    ol.style.cssText = "font-size:0.85rem;color:var(--text-muted);padding-left:18px;margin:0";
    ["Abre WhatsApp en el teléfono de prueba.", "Ve a Ajustes, Dispositivos vinculados, Vincular un dispositivo.", "Apunta la cámara a este código. Se renueva solo cada pocos segundos."].forEach(function (t) {
      ol.appendChild(el("li", null, t));
    });
    return ol;
  }

  var STATUS_TEXT = {
    none: "Sin conectar.",
    connecting: "Preparando el código…",
    qr: "Escanea el código con el teléfono de prueba.",
    connected: "Conectado.",
    disconnected: "Desconectado. Si el código venció, pide uno nuevo.",
    logged_out: "Se cerró la sesión desde el teléfono. Hay que volver a escanear.",
  };

  // opts: { api, tenantId, isCurrent(tenantId) -> bool, onConnected() }
  function connector(container, opts) {
    var tenantId = opts.tenantId;
    var root = el("div");
    root.style.cssText = "flex-basis:100%;display:grid;gap:12px;justify-items:start";
    var status = el("p", null, "Consultando…");
    status.style.margin = "0";
    var qrBox = el("div");
    qrBox.style.cssText = "display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start";
    var actions = el("div");
    actions.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
    var msg = el("p", "error");
    msg.style.margin = "0";
    root.append(warning(), status, qrBox, actions, msg);
    container.appendChild(root);

    var timer = null;
    var pollStarted = 0;
    var alive = function () { return document.body.contains(root) && opts.isCurrent(tenantId); };
    var path = "/tenants/" + encodeURIComponent(tenantId) + "/whatsapp-qr";

    function button(text, cls, onClick) {
      var b = el("button", cls, text);
      b.type = "button";
      b.onclick = function () {
        msg.textContent = "";
        b.disabled = true;
        Promise.resolve(onClick()).catch(function (err) { msg.textContent = err.message; }).then(function () { b.disabled = false; });
      };
      return b;
    }

    function render(state) {
      status.textContent = STATUS_TEXT[state.status] || state.status;
      if (state.status === "connected" && state.phoneNumber) status.textContent = "Conectado: +" + state.phoneNumber;
      qrBox.replaceChildren();
      if (state.status === "qr" && state.qrSvg) {
        var qr = el("div");
        qr.style.cssText = "width:240px;background:#fff;border-radius:10px;overflow:hidden;line-height:0";
        qr.innerHTML = state.qrSvg; // Lo dibuja nuestro servidor a partir del código del gateway.
        qrBox.append(qr, scanSteps());
      }
      actions.replaceChildren();
      if (state.status === "connected") {
        actions.appendChild(button("Desconectar", "secondary", disconnect));
      } else if (state.status === "qr" || state.status === "connecting") {
        actions.appendChild(button("Cancelar", "secondary", disconnect));
      } else {
        actions.appendChild(button(state.status === "none" ? "Mostrar QR para escanear" : "Pedir un QR nuevo", null, start));
      }
    }

    function schedule() {
      clearTimeout(timer);
      if (!alive()) return;
      if (Date.now() - pollStarted > MAX_POLL_MS) return;
      timer = setTimeout(refresh, POLL_MS);
    }

    function refresh() {
      if (!alive()) return Promise.resolve();
      return opts.api(path).then(function (state) {
        if (!alive()) return;
        render(state);
        if (state.status === "connected" && pollStarted) {
          pollStarted = 0;
          opts.onConnected();
          return;
        }
        if (state.status === "qr" || state.status === "connecting") {
          pollStarted = pollStarted || Date.now();
          schedule();
        }
      }).catch(function (err) {
        if (!alive()) return;
        status.textContent = "";
        msg.textContent = err.message;
        actions.replaceChildren(button("Mostrar QR para escanear", null, start));
      });
    }

    function start() {
      return opts.api(path, { method: "POST" }).then(function (state) {
        pollStarted = Date.now();
        render(state);
        schedule();
      });
    }

    function disconnect() {
      if (!window.confirm("¿Desconectar esta línea? El teléfono deja de estar vinculado.")) return;
      clearTimeout(timer);
      return opts.api(path, { method: "DELETE" }).then(function () {
        render({ status: "none" });
        opts.onConnected();
      });
    }

    refresh();
  }

  // Plataforma: estado del gateway, llaves y pasos para encenderlo en la Mac.
  function platform(container, opts) {
    container.replaceChildren();
    container.appendChild(warning());
    var status = el("p", null, "Consultando el gateway…");
    status.style.margin = "12px 0";
    var out = el("div");
    out.style.cssText = "display:grid;gap:8px";
    var msg = el("p", "error");

    var steps = el("ol");
    steps.style.cssText = "font-size:0.85rem;color:var(--text-muted);padding-left:18px";
    [
      "Instala Docker Desktop en la Mac.",
      "Descarga el repositorio y entra a la carpeta gateway. Copia .env.example como .env.",
      "Aprieta «Generar llaves» y pega las tres líneas en .env. Agrega POSTGRES_PASSWORD (en Terminal: openssl rand -hex 32).",
      "En Terminal, dentro de gateway: docker compose up -d --build",
      "En un minuto este apartado dice «En línea». Luego, en cada cliente: Conectores, WhatsApp por QR.",
    ].forEach(function (t) { steps.appendChild(el("li", null, t)); });

    var generate = el("button", null, "Generar llaves");
    generate.type = "button";
    generate.style.marginTop = "12px";
    generate.onclick = function () {
      if (generate.dataset.configured === "1" && !window.confirm("Las llaves anteriores dejan de funcionar y hay que pegarlas de nuevo en el .env del gateway. ¿Continuar?")) return;
      msg.textContent = "";
      generate.disabled = true;
      opts.api("/whatsapp-qr/gateway/keys", { method: "POST" })
        .then(function (data) { showEnv(data.envBlock); load(); })
        .catch(function (err) { msg.textContent = err.message; })
        .then(function () { generate.disabled = false; });
    };

    function showEnv(text) {
      var pre = el("textarea");
      pre.readOnly = true;
      pre.value = text;
      pre.rows = 3;
      pre.style.cssText = "width:100%;font-family:'Fira Code',monospace;font-size:0.78rem";
      var copy = el("button", "secondary", "Copiar");
      copy.type = "button";
      copy.onclick = function () { navigator.clipboard.writeText(text).then(function () { copy.textContent = "Copiado"; }); };
      out.replaceChildren(note("Cópialas ahora: por seguridad no se vuelven a mostrar."), pre, copy);
    }

    function load() {
      return opts.api("/whatsapp-qr/gateway").then(function (g) {
        generate.dataset.configured = g.configured ? "1" : "";
        if (!g.configured) status.textContent = "Sin llaves todavía.";
        else if (g.online) status.textContent = "En línea en " + g.url + ".";
        else if (g.url) status.textContent = "Fuera de línea (última dirección: " + g.url + "). ¿Está encendida la Mac?";
        else status.textContent = "Llaves listas. Falta encender el gateway.";
      }).catch(function (err) { status.textContent = ""; msg.textContent = err.message; });
    }

    container.append(
      status,
      steps,
      note("Si la Mac se duerme o se apaga, la línea se corta hasta que vuelva. Para una prueba larga, desactiva el reposo automático. Para clientes reales hace falta un servidor encendido todo el día."),
      generate,
      out,
      msg
    );
    load();
  }

  window.RadWaQr = { connector: connector, platform: platform };
})();
