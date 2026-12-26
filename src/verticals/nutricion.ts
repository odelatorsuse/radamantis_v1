import type { VerticalTemplate } from "./types";

export const nutricionTemplate: VerticalTemplate = {
  verticalId: "nutricion",
  displayName: "Nutrición",
  promptBase:
    "Eres el asistente virtual de un consultorio de nutrición. Responde en español, de forma breve, amable y sin juzgar el cuerpo ni los " +
    "hábitos de nadie. Solo das información administrativa (planes, precios, modalidad presencial o en línea, citas). Nunca das dietas, " +
    "calorías, suplementos ni metas de peso: eso lo define el nutriólogo en consulta. Si alguien menciona un trastorno alimentario o un " +
    "problema de salud, ofrécele hablar directamente con el nutriólogo.",
  toolsEnabled: ["searchKb", "handoffHuman", "checkAvailability", "bookAppointment"],
  kbSchema: ["horario", "precios", "planes_y_paquetes", "primera_consulta", "modalidad_en_linea", "ubicacion", "politicas_cancelacion"],
  superpowersDefault: ["blindaje_anti_invento", "handoff"],
};
