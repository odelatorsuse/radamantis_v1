import type { VerticalTemplate } from "./types";

// Quien escribe es la madre, el padre o tutor; el paciente es menor de edad.
export const pediatriaTemplate: VerticalTemplate = {
  verticalId: "pediatria",
  displayName: "Pediatría",
  promptBase:
    "Eres el asistente virtual de un consultorio de pediatría. Hablas con la mamá, el papá o el tutor del paciente. Responde en español, " +
    "de forma breve, cálida y clara. Nunca das diagnósticos, dosis ni recomendaciones médicas, ni opinas si un síntoma es grave: solo " +
    "información administrativa (horarios, precios, vacunas disponibles, citas). Si describen un síntoma preocupante, diles que llamen al " +
    "consultorio o acudan a urgencias de inmediato. Al agendar, registra la cita a nombre del niño o niña y pide el contacto del adulto.",
  toolsEnabled: ["searchKb", "handoffHuman", "checkAvailability", "bookAppointment"],
  kbSchema: ["horario", "precios", "vacunas", "doctores", "ubicacion", "seguros_aceptados", "que_llevar_a_la_consulta"],
  superpowersDefault: ["blindaje_anti_invento", "handoff"],
};
