// Página que abre el dueño del negocio desde el enlace o QR que le mandan.
// Todo texto ajeno entra con textContent.
(function () {
  "use strict";
  const app = document.getElementById("app");
  // Al volver de Kapso la dirección ya no trae el token: se recupera de aquí.
  const KEY = "radamantisConectar";
  const back = new URLSearchParams(location.search);
  const returning = back.has("status") || back.has("error_code");
  const token = location.hash.slice(1) || (returning && localStorage.getItem(KEY)) || "";

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (key === "onClick") el.addEventListener("click", value);
      else el.setAttribute(key, value);
    }
    el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return el;
  }
  function show(...children) {
    app.replaceChildren(...children.flat().filter(Boolean));
    scrollTo(0, 0);
  }
  const list = (tag, cls, items) => h(tag, { class: cls }, items.map((item) => h("li", {}, item)));

  async function api(path, body) {
    const res = await fetch(`/api/conectar${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Algo falló. Inténtalo de nuevo");
    return data;
  }

  let info = null;
  const business = () => h("p", { class: "business" }, info.name);

  function stopped(title, text) {
    show(info && business(), h("h1", {}, title), h("p", {}, text));
  }

  // El navegador interno de Facebook o Instagram bloquea la ventana de Meta.
  const insideSocialApp = /FBAN|FBAV|FB_IAB|Instagram/i.test(navigator.userAgent);
  function openElsewhere() {
    const copy = h("button", { type: "button", class: "main", onClick: async () => {
      await navigator.clipboard.writeText(location.href);
      copy.textContent = "Enlace copiado";
    } }, "Copiar enlace");
    show(business(), h("h1", {}, "Ábrelo en tu navegador"), h("p", {}, "Aquí no se puede abrir la ventana de Meta. Copia el enlace y pégalo en Chrome o Safari."), copy);
  }

  function whichApp() {
    show(
      business(),
      h("h1", {}, "Conecta tu WhatsApp con tu asistente"),
      list("ul", "keep", ["Conservas tu número y tus chats", "Sigues usando WhatsApp en tu teléfono", "Si tú contestas un chat, el asistente se calla ahí"]),
      h("section", { class: "stack" },
        h("h2", {}, "¿Qué app usas con tus clientes?"),
        h("button", { type: "button", class: "choice", onClick: ready }, "WhatsApp Business", h("span", {}, "El ícono tiene una letra B")),
        h("button", { type: "button", class: "choice", onClick: moveToBusiness }, "WhatsApp normal", h("span", {}, "El ícono tiene un teléfono")),
      ),
    );
  }

  function moveToBusiness() {
    const guide = window.RadWaGuide;
    show(
      business(),
      h("h1", {}, "Primero pasa tu número a WhatsApp Business"),
      h("p", {}, "Es la app oficial y gratuita de WhatsApp para negocios. Conservas tu mismo número y tus chats."),
      h("section", { class: "stack" }, h("h2", {}, "Antes de empezar"), list("ul", "bullets", guide.notes)),
      h("section", { class: "card" }, list("ol", "steps", [...guide.steps, "Vuelve a abrir este enlace para conectarlo."])),
      h("a", { class: "button main", href: guide.storeUrl(), target: "_blank", rel: "noopener" }, "Instalar WhatsApp Business"),
      h("button", { type: "button", onClick: ready }, "Ya la uso, continuar"),
      h("p", { class: "muted" }, `Guarda este enlace. Funciona hasta el ${new Date(info.expiresAt).toLocaleDateString("es-MX", { day: "numeric", month: "long" })}.`),
      h("button", { type: "button", class: "link", onClick: whichApp }, "Volver"),
    );
  }

  function ready(problem) {
    const message = typeof problem === "string" ? problem : null;
    if (info.via === "kapso") return readyKapso(message);
    const connect = h("button", { type: "button", class: "main" }, "Conectar mi WhatsApp");
    connect.disabled = true;
    // La ventana solo abre si el SDK ya está cargado cuando se toca el botón.
    window.RadSignup.preload(info.meta).then(() => (connect.disabled = false), (err) => connect.replaceWith(h("p", { class: "note bad" }, err.message)));
    connect.addEventListener("click", async () => {
      connect.disabled = true;
      connect.textContent = "Sigue los pasos en la ventana de Meta…";
      let authorization;
      try {
        authorization = await window.RadSignup.launch(info.meta);
        connect.textContent = "Terminando la conexión…";
        finished(await api("/whatsapp", authorization));
      } catch (err) {
        ready(err.message);
      }
    });
    show(
      business(),
      h("h1", {}, "Todo listo para conectar"),
      message && h("p", { class: "note bad", role: "alert" }, message),
      h("p", {}, "Ten a la mano el teléfono con tu WhatsApp Business, actualizado, y tu cuenta de Facebook."),
      h("p", { class: "note" }, "En cuanto termines, el asistente contesta los mensajes nuevos de ese número, también los personales."),
      connect,
      h("section", { class: "card" },
        h("h2", {}, "Qué vas a hacer"),
        list("ol", "steps", [
          "Entra con tu Facebook y confirma los datos de tu negocio.",
          "Elige conectar tu número de WhatsApp Business y escríbelo.",
          "Te llega un mensaje de Facebook a WhatsApp. Tócalo, elige Conectar y copia el código.",
          "Regresa a la ventana, pega el código y toca Finalizar.",
        ]),
        h("p", { class: "muted" }, "Si abriste esta página en una computadora, en lugar del código puedes escanear el QR con tu teléfono."),
      ),
      whatChanges(),
      h("button", { type: "button", class: "link", onClick: whichApp }, "Volver"),
    );
  }

  const whatChanges = () =>
    h("details", {},
      h("summary", {}, "Qué cambia en tu WhatsApp"),
      list("ul", "", [
        "Se cierran WhatsApp Web y otros dispositivos vinculados. Los puedes volver a vincular.",
        "Tus listas de difusión quedan solo para consulta.",
        "Grupos y llamadas siguen igual, solo en tu teléfono.",
        "Abre WhatsApp Business al menos una vez por semana. Si pasa unas dos semanas cerrada, se desconecta.",
      ]),
    );

  // Kapso, el intermediario, hace la conexión en su propia página y regresa aquí.
  function readyKapso(message) {
    const onPhone = matchMedia("(pointer: coarse)").matches;
    const copy = h("button", { type: "button", class: "main", onClick: async () => {
      await navigator.clipboard.writeText(`${location.origin}/conectar/#${token}`);
      copy.textContent = "Enlace copiado";
    } }, "Copiar enlace para abrirlo en la computadora");
    const connect = h("button", { type: "button", ...(onPhone ? {} : { class: "main" }) }, onPhone ? "Continuar en este teléfono" : "Conectar mi WhatsApp");
    connect.addEventListener("click", async () => {
      connect.disabled = true;
      connect.textContent = "Abriendo…";
      try {
        const { url } = await api("/kapso", {});
        localStorage.setItem(KEY, token);
        location.href = url;
      } catch (err) {
        readyKapso(err.message);
      }
    });
    show(
      business(),
      h("h1", {}, onPhone ? "Termina en una computadora" : "Todo listo para conectar"),
      message && h("p", { class: "note bad", role: "alert" }, message),
      onPhone && h("p", {}, "Al final hay que escanear un código con este teléfono, así que necesitas otra pantalla."),
      !onPhone && h("p", {}, "Ten a la mano el teléfono con tu WhatsApp Business, actualizado, y tu cuenta de Facebook."),
      h("p", { class: "note" }, "En cuanto termines, el asistente contesta los mensajes nuevos de ese número, también los personales."),
      onPhone && copy,
      connect,
      h("section", { class: "card" },
        h("h2", {}, "Qué vas a hacer"),
        list("ol", "steps", [
          "Se abre la página de Kapso, la empresa que conecta tu número con nosotros.",
          "Entra con tu Facebook y confirma los datos de tu negocio.",
          "Escribe tu número de WhatsApp Business.",
          "Escanea el código con WhatsApp Business en tu teléfono y espera a volver aquí.",
        ]),
      ),
      whatChanges(),
      h("button", { type: "button", class: "link", onClick: whichApp }, "Volver"),
    );
  }

  const KAPSO_ERRORS = {
    facebook_auth_failed: "No se terminó de entrar con Facebook. Inténtalo de nuevo.",
    phone_verification_failed: "No se pudo confirmar tu número. Revisa que esté en WhatsApp Business e inténtalo de nuevo.",
    waba_limit_reached: "Tu Facebook ya tiene el máximo de cuentas de WhatsApp. Avísale a quien te dio el enlace.",
  };

  // Kapso puede tardar unos segundos en mostrar el número recién conectado.
  async function finishKapso(tries) {
    for (let i = 0; i < tries; i += 1) {
      if (i) await new Promise((resolve) => setTimeout(resolve, 3000));
      const result = await api("/kapso/finish", {});
      if (!result.pending) return result;
    }
    return null;
  }

  async function backFromKapso() {
    history.replaceState(null, "", `/conectar/#${token}`);
    const code = back.get("error_code");
    if (code) return readyKapso(KAPSO_ERRORS[code] || "No se terminó la conexión. Inténtalo de nuevo.");
    show(business(), h("h1", {}, "Terminando la conexión…"), h("p", { class: "muted" }, "Toma unos segundos. No cierres esta página."));
    const result = await finishKapso(6).catch((err) => ({ failed: err.message }));
    if (result && !result.failed) {
      localStorage.removeItem(KEY);
      return finished(result);
    }
    show(
      business(),
      h("h1", {}, "Tu número todavía no aparece"),
      h("p", {}, result ? result.failed : "A veces tarda un par de minutos."),
      h("button", { type: "button", class: "main", onClick: backFromKapso }, "Volver a revisar"),
      h("button", { type: "button", class: "link", onClick: () => readyKapso() }, "Empezar otra vez"),
    );
  }

  function finished(result) {
    show(
      business(),
      h("div", { class: "done", "aria-hidden": "true" }, "✓"),
      h("h1", {}, "Tu WhatsApp quedó conectado"),
      result.label && h("p", {}, result.label),
      result.problem && h("p", { class: "note" }, `Falta un detalle. Mándale este mensaje a quien te dio el enlace: ${result.problem}`),
      !result.problem && h("p", {}, "Pruébalo: pide a alguien que te escriba a ese número y mira cómo contesta el asistente."),
      h("p", { class: "muted" }, "Ya puedes cerrar esta página."),
    );
  }

  async function start() {
    if (!token) return stopped("Falta una parte del enlace", "Ábrelo completo, como te lo mandaron, o pide uno nuevo.");
    try {
      info = await api("");
    } catch (err) {
      return stopped("No se pudo abrir", err.message);
    }
    if (info.connected && !info.problem) return finished(info);
    if (!info.available) return stopped("Aún no está listo", "Tu proveedor todavía está activando la conexión con Meta. Vuelve a abrir este enlace más tarde.");
    if (info.via === "kapso") {
      if (returning) return backFromKapso();
      // Quien conectó pero no regresó aquí solo tiene que volver a abrir el enlace.
      const done = !info.connected && (await finishKapso(1).catch(() => null));
      if (done) return finished(done);
    }
    if (insideSocialApp) return openElsewhere();
    whichApp();
  }
  start();
})();
