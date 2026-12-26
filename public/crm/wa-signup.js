// Ventana de Meta para conectar WhatsApp (Embedded Signup v5). La usan la
// pestaña Canales y la página /conectar/.
(function () {
  "use strict";
  const NOT_OPENED = "No se pudo abrir la ventana de Meta. Revisa si tu navegador bloquea Facebook";
  let sdk = null;

  function preload(meta) {
    if (sdk) return sdk;
    sdk = new Promise((resolve, reject) => {
      window.fbAsyncInit = () => {
        window.FB.init({ appId: meta.appId, autoLogAppEvents: false, xfbml: false, version: meta.version });
        resolve(window.FB);
      };
      const script = document.createElement("script");
      script.src = "https://connect.facebook.net/es_LA/sdk.js";
      script.crossOrigin = "anonymous";
      script.async = true;
      script.onerror = () => {
        sdk = null;
        script.remove();
        reject(new Error(NOT_OPENED));
      };
      document.head.append(script);
    });
    return sdk;
  }

  // Meta avisa por mensaje qué cuenta y número se eligieron, y aparte
  // entrega el código de autorización.
  let session = {};
  window.addEventListener("message", (e) => {
    if (!/^https:\/\/([\w-]+\.)*facebook\.com$/.test(e.origin)) return;
    try {
      const data = JSON.parse(e.data);
      if (data.type === "WA_EMBEDDED_SIGNUP") session = { event: data.event, ...data.data };
    } catch {
      // Otros mensajes del SDK no son JSON.
    }
  });

  // La v5 deja usar un número que ya está en la app WhatsApp Business sin
  // pedirlo aparte; para un número nuevo se apaga esa opción.
  async function launch(meta, { newNumber = false } = {}) {
    const FB = await preload(meta);
    session = {};
    const extras = { version: "v5", setup: {} };
    if (newNumber) extras.features = [{ name: "whatsapp_business_app_onboarding", enabled: false }];
    const code = await new Promise((resolve) =>
      FB.login((response) => resolve(response.authResponse && response.authResponse.code), {
        config_id: meta.whatsappConfigId,
        response_type: "code",
        override_default_response_type: true,
        extras,
      }),
    );
    if (!code) throw new Error(session.error_message || "No se terminó la conexión con Meta. Puedes intentarlo de nuevo");
    return {
      code,
      wabaId: session.waba_id || (session.messaging_account_ids || session.waba_ids || [])[0],
      phoneNumberId: session.phone_number_id,
      sharedWithApp: session.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" || session.is_on_biz_app === true,
    };
  }

  window.RadSignup = { preload, launch };
})();
