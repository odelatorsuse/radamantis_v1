// Guía para pasar un número de WhatsApp normal a WhatsApp Business, paso previo
// para conectarlo. La comparten Canales, /conectar/ y el mensaje que copia /admin.
// Pasos de https://faq.whatsapp.com/3059780464322392. La semana de uso no es
// oficial: es lo mínimo que reportan los proveedores de WhatsApp.
(function () {
  "use strict";
  const STORE_ANDROID = "https://play.google.com/store/apps/details?id=com.whatsapp.w4b";
  const STORE_IPHONE = "https://apps.apple.com/app/whatsapp-business/id1386412985";

  const steps = [
    "En tu WhatsApp, haz una copia de seguridad: Ajustes, Chats, Copia de seguridad.",
    "Instala WhatsApp Business en ese mismo teléfono. Es gratis. No borres todavía tu WhatsApp normal.",
    "Ábrela, elige tu mismo número y permite que pase tus chats.",
    "Escribe el nombre de tu negocio y revisa que tus chats estén ahí. Después ya puedes borrar WhatsApp normal.",
    "Úsala con tus clientes al menos una semana. Meta puede rechazar un número recién pasado.",
  ];
  const notes = [
    "Tu número funciona en una sola app: al pasarlo, deja de abrir en WhatsApp normal.",
    "Los contactos que guardaste solo dentro de WhatsApp no pasan. Guárdalos antes en la agenda del teléfono.",
  ];

  const storeUrl = () => (/iPhone|iPad|iPod/.test(navigator.userAgent) ? STORE_IPHONE : STORE_ANDROID);

  function message(link) {
    return [
      "Vamos a conectar tu WhatsApp con tu asistente. Conservas tu número y tus chats.",
      "Primero pasa tu número a WhatsApp Business:",
      steps.map((step, i) => `${i + 1}. ${step}`).join("\n"),
      `Android: ${STORE_ANDROID}\niPhone: ${STORE_IPHONE}`,
      `Ten en cuenta:\n${notes.map((note) => `- ${note}`).join("\n")}\n- Al conectarlo, el asistente contesta todos los mensajes nuevos de ese número, también los personales.`,
      `Después de esa semana, abre este enlace para conectarlo: ${link}`,
    ].join("\n\n");
  }

  window.RadWaGuide = { steps, notes, storeUrl, message };
})();
