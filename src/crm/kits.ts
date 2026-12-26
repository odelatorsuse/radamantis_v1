import type { FlowInput } from "./flows";
import type { FieldDef, FlowNode, Stage, TriggerConfig, TriggerType } from "./types";

// Kit por giro: con qué arranca el CRM de un cliente nuevo. Son datos, no
// lógica (regla D6): sumar un giro es agregar una entrada aquí.
export interface Kit {
  stages: Stage[];
  fields: FieldDef[];
  suggestedTags: string[];
  flows: FlowInput[];
}

const stages = (client: string): Stage[] => [
  { id: "nuevo", label: "Nuevo" },
  { id: "interesado", label: "Interesado" },
  { id: "agendado", label: "Cita agendada" },
  { id: "cliente", label: client },
  { id: "perdido", label: "Perdido" },
];

// Acomodo inicial en el lienzo: x por nivel, y por posición.
function flow(name: string, triggerType: TriggerType, triggerConfig: TriggerConfig, nodes: FlowNode[]): FlowInput {
  return { name, active: false, triggerType, triggerConfig, startNode: nodes[0].id, nodes };
}

const AGENDAR = "Quiero agendar una cita. Pregúntame lo que necesites para encontrar un horario.";

function welcome(intro: string, extra: { title: string; prompt: string }[]): FlowInput {
  const options = [...extra.map((e, i) => ({ ...e, id: `ia${i + 1}` }))];
  return flow("Bienvenida con menú", "welcome", { greetingOnly: true, keywords: ["menu", "opciones"] }, [
    {
      id: "inicio",
      type: "message",
      x: 40,
      y: 140,
      text: intro,
      buttons: [...options.map((o) => ({ title: o.title, next: o.id })), { title: "Hablar con alguien", next: "persona" }],
    },
    ...options.map((o, i): FlowNode => ({ id: o.id, type: "ai", prompt: o.prompt, x: 400, y: 20 + i * 130 })),
    { id: "persona", type: "action", action: "handoff", value: "Pidió hablar con una persona desde el menú", next: "aviso", x: 400, y: 20 + options.length * 130 },
    { id: "aviso", type: "message", text: "Listo, ya le avisé al equipo. Te escriben por aquí en cuanto puedan.", x: 740, y: 20 + options.length * 130 },
  ]);
}

function dateReminder(name: string, field: string, offsetDays: number, text: string, button = "Agendar cita"): FlowInput {
  return flow(name, "date_field", { field, offsetDays }, [
    { id: "aviso", type: "message", text, buttons: [{ title: button, next: "agendar" }, { title: "Ahora no", next: "despues" }], x: 40, y: 100 },
    { id: "agendar", type: "ai", prompt: AGENDAR, x: 400, y: 40 },
    { id: "despues", type: "message", text: "Sin problema. Cuando quieras agendar, escríbeme por aquí.", x: 400, y: 200 },
  ]);
}

const birthday = (field: string, text: string): FlowInput =>
  flow("Felicitación de cumpleaños", "date_field", { field, offsetDays: 0, yearly: true }, [{ id: "feliz", type: "message", text, x: 40, y: 100 }]);

// WhatsApp exige permiso para mandar promociones. Se pide una sola vez, en la
// conversación donde la persona acaba de agendar.
const askConsent: FlowInput = flow("Pedir permiso para promociones", "appointment_booked", {}, [
  { id: "revisa", type: "condition", operator: "field_filled", key: "permiso_promociones", yes: null, no: "espera", x: 40, y: 100 },
  { id: "espera", type: "wait", amount: 2, unit: "hours", next: "pide", x: 380, y: 100 },
  {
    id: "pide",
    type: "message",
    text: "¿Quieres recibir por aquí avisos y promociones de {{negocio}}? Son pocos al mes y te das de baja cuando quieras.",
    buttons: [{ title: "Sí, quiero", next: "registra" }, { title: "No, gracias", next: "entendido" }],
    x: 720,
    y: 100,
  },
  { id: "registra", type: "action", action: "opt_in", next: "gracias", x: 1060, y: 40 },
  { id: "gracias", type: "message", text: "¡Gracias! Si algún día ya no quieres recibirlos, escribe BAJA.", x: 1400, y: 40 },
  { id: "entendido", type: "message", text: "Entendido, solo te escribiremos sobre tus citas.", x: 1060, y: 220 },
]);

const KITS: Record<string, Kit> = {
  veterinaria: {
    stages: stages("Paciente activo"),
    fields: [
      { key: "mascota", label: "Nombre de la mascota", type: "text" },
      { key: "especie", label: "Especie", type: "text" },
      { key: "raza", label: "Raza", type: "text" },
      { key: "nacimiento_mascota", label: "Nacimiento de la mascota", type: "date" },
      { key: "proxima_vacuna", label: "Próxima vacuna", type: "date" },
      { key: "proxima_desparasitacion", label: "Próxima desparasitación", type: "date" },
    ],
    suggestedTags: ["perro", "gato", "estética", "hospitalización", "vip"],
    flows: [
      welcome("¡Hola {{nombre}}! Soy el asistente de {{negocio}}. ¿En qué te ayudo con tu mascota?", [
        { title: "Agendar cita", prompt: AGENDAR },
        { title: "Vacunas", prompt: "Quiero información sobre vacunas para mi mascota: cuáles manejan y precios." },
        { title: "Precios y horario", prompt: "¿Qué servicios tienen, cuánto cuestan y en qué horario atienden?" },
      ]),
      flow("Ficha de la mascota al agendar", "appointment_booked", {}, [
        { id: "revisa", type: "condition", operator: "field_filled", key: "mascota", yes: null, no: "nombre", x: 40, y: 100 },
        { id: "nombre", type: "question", text: "Para tener lista su ficha, ¿cómo se llama tu mascota?", saveTo: "mascota", next: "especie", x: 380, y: 100 },
        {
          id: "especie",
          type: "message",
          text: "¿Qué es {{mascota}}?",
          buttons: [{ title: "Perro", next: "perro" }, { title: "Gato", next: "gato" }, { title: "Otro", next: "gracias" }],
          x: 720,
          y: 100,
        },
        { id: "perro", type: "action", action: "set_field", key: "especie", value: "Perro", next: "gracias", x: 1060, y: 20 },
        { id: "gato", type: "action", action: "set_field", key: "especie", value: "Gato", next: "gracias", x: 1060, y: 160 },
        { id: "gracias", type: "message", text: "¡Gracias! Ya quedó en su ficha.", x: 1400, y: 100 },
      ]),
      dateReminder("Aviso de vacuna (7 días antes)", "proxima_vacuna", -7, "Hola {{nombre}}, a {{mascota|tu mascota}} le toca vacuna la próxima semana. ¿Te ayudo a agendar?"),
      dateReminder("Aviso de desparasitación (3 días antes)", "proxima_desparasitacion", -3, "Hola {{nombre}}, ya casi toca desparasitar a {{mascota|tu mascota}}. ¿Agendamos?"),
      birthday("nacimiento_mascota", "¡Hoy cumple años {{mascota|tu mascota}}! 🎉 Un abrazo de todo el equipo de {{negocio}}."),
    ],
  },
  clinica: {
    stages: stages("Paciente"),
    fields: [
      { key: "nacimiento", label: "Fecha de nacimiento", type: "date" },
      { key: "aseguradora", label: "Aseguradora", type: "text" },
      { key: "especialidad", label: "Especialidad que busca", type: "text" },
      { key: "proximo_control", label: "Próximo control", type: "date" },
    ],
    suggestedTags: ["primera vez", "seguimiento", "con seguro", "particular"],
    flows: [
      welcome("Hola {{nombre}}, soy el asistente de {{negocio}}. ¿En qué te ayudo?", [
        { title: "Agendar cita", prompt: AGENDAR },
        { title: "Costos y seguros", prompt: "¿Cuánto cuesta la consulta y qué seguros aceptan?" },
        { title: "Ubicación y horario", prompt: "¿Dónde están y en qué horario atienden?" },
      ]),
      dateReminder("Aviso de control (5 días antes)", "proximo_control", -5, "Hola {{nombre}}, se acerca la fecha de tu control en {{negocio}}. ¿Quieres apartar tu horario?"),
    ],
  },
  pediatria: {
    stages: stages("Paciente"),
    fields: [
      { key: "paciente", label: "Nombre del niño o niña", type: "text" },
      { key: "nacimiento_paciente", label: "Nacimiento del paciente", type: "date" },
      { key: "aseguradora", label: "Aseguradora", type: "text" },
      { key: "proxima_vacuna", label: "Próxima vacuna", type: "date" },
      { key: "proximo_control", label: "Próximo control", type: "date" },
    ],
    suggestedTags: ["recién nacido", "primera vez", "control sano", "con seguro"],
    flows: [
      welcome("Hola {{nombre}}, soy el asistente de {{negocio}}. ¿En qué te ayudo?", [
        { title: "Agendar consulta", prompt: AGENDAR },
        { title: "Vacunas", prompt: "Quiero información sobre las vacunas que aplican, precios y disponibilidad." },
        { title: "Costos y horario", prompt: "¿Cuánto cuesta la consulta y en qué horario atienden?" },
      ]),
      flow("Datos del paciente al agendar", "appointment_booked", {}, [
        { id: "revisa", type: "condition", operator: "field_filled", key: "paciente", yes: null, no: "nombre", x: 40, y: 100 },
        { id: "nombre", type: "question", text: "Para tener listo el expediente, ¿cuál es el nombre completo del niño o la niña?", saveTo: "paciente", next: "nacimiento", x: 380, y: 100 },
        { id: "nacimiento", type: "question", text: "¿Cuál es su fecha de nacimiento? Por ejemplo 15/03/2024.", saveTo: "nacimiento_paciente", next: "gracias", x: 720, y: 100 },
        { id: "gracias", type: "message", text: "Gracias, con eso queda listo. ¡Nos vemos en la consulta!", x: 1060, y: 100 },
      ]),
      dateReminder("Aviso de vacuna (7 días antes)", "proxima_vacuna", -7, "Hola {{nombre}}, la próxima semana le toca vacuna a {{paciente|tu peque}}. ¿Agendamos?"),
      dateReminder("Aviso de control (5 días antes)", "proximo_control", -5, "Hola {{nombre}}, se acerca el control de {{paciente|tu peque}}. ¿Apartamos horario?"),
      birthday("nacimiento_paciente", "¡Feliz cumpleaños a {{paciente|tu peque}}! 🎂 Con cariño, {{negocio}}."),
    ],
  },
  nutricion: {
    stages: stages("En plan"),
    fields: [
      { key: "objetivo", label: "Objetivo", type: "text" },
      { key: "modalidad", label: "Modalidad (consultorio o en línea)", type: "text" },
      { key: "nacimiento", label: "Fecha de nacimiento", type: "date" },
      { key: "proximo_control", label: "Próximo control", type: "date" },
      { key: "vence_plan", label: "Vence su plan", type: "date" },
    ],
    suggestedTags: ["en plan", "en línea", "deportista", "necesita apoyo"],
    flows: [
      welcome("¡Hola {{nombre}}! Soy el asistente de {{negocio}}. ¿Qué te gustaría hacer?", [
        { title: "Agendar consulta", prompt: AGENDAR },
        { title: "Planes y precios", prompt: "¿Qué planes o paquetes manejan y cuánto cuestan?" },
        { title: "Cómo funciona", prompt: "¿Cómo es la primera consulta y qué necesito llevar?" },
      ]),
      flow("Seguimiento semanal (etiqueta «en plan»)", "tag_added", { tag: "en plan" }, [
        { id: "semana", type: "wait", amount: 7, unit: "days", next: "sigue", x: 40, y: 100 },
        { id: "sigue", type: "condition", operator: "has_tag", key: "en plan", yes: "pregunta", no: null, x: 380, y: 100 },
        {
          id: "pregunta",
          type: "message",
          text: "Hola {{nombre}}, ¿cómo te fue esta semana con tu plan?",
          buttons: [{ title: "Muy bien", next: "bien" }, { title: "Me está costando", next: "apoyo" }],
          x: 720,
          y: 100,
        },
        { id: "bien", type: "message", text: "¡Qué gusto! Sigue así, te escribo la próxima semana.", next: "semana", x: 1060, y: 20 },
        { id: "apoyo", type: "action", action: "add_tag", value: "necesita apoyo", next: "avisa", x: 1060, y: 180 },
        { id: "avisa", type: "action", action: "notify_owner", value: "{{nombre_completo|Un paciente}} dice que le está costando seguir su plan.", next: "animo", x: 1400, y: 180 },
        { id: "animo", type: "message", text: "Es normal que haya semanas así. Ya le avisé a tu nutriólogo para que te apoye.", next: "semana", x: 1740, y: 180 },
      ]),
      dateReminder("Aviso de control (2 días antes)", "proximo_control", -2, "Hola {{nombre}}, ya casi toca tu control en {{negocio}}. ¿Apartamos tu horario?"),
      dateReminder("Renovación de plan (3 días antes)", "vence_plan", -3, "Hola {{nombre}}, tu plan vence en 3 días. ¿Quieres renovarlo?", "Renovar"),
    ],
  },
  dentista: {
    stages: stages("Paciente"),
    fields: [
      { key: "nacimiento", label: "Fecha de nacimiento", type: "date" },
      { key: "tratamiento", label: "Tratamiento de interés", type: "text" },
      { key: "aseguradora", label: "Aseguradora", type: "text" },
      { key: "proxima_limpieza", label: "Próxima limpieza", type: "date" },
    ],
    suggestedTags: ["ortodoncia", "limpieza", "estética dental", "presupuesto enviado"],
    flows: [
      welcome("Hola {{nombre}}, soy el asistente de {{negocio}}. ¿En qué te ayudo?", [
        { title: "Agendar cita", prompt: AGENDAR },
        { title: "Precios", prompt: "¿Qué tratamientos ofrecen y cuánto cuestan?" },
        { title: "Ubicación y horario", prompt: "¿Dónde están y en qué horario atienden?" },
      ]),
      dateReminder("Aviso de limpieza (7 días antes)", "proxima_limpieza", -7, "Hola {{nombre}}, ya toca tu limpieza dental en {{negocio}}. ¿Te aparto un horario?"),
    ],
  },
  padel: {
    stages: [
      { id: "nuevo", label: "Nuevo" },
      { id: "interesado", label: "Interesado" },
      { id: "agendado", label: "Reservó cancha" },
      { id: "cliente", label: "Jugador activo" },
      { id: "perdido", label: "Inactivo" },
    ],
    fields: [
      { key: "categoria", label: "Categoría (6ta a 1ra)", type: "text" },
      { key: "posicion", label: "Posición (drive o revés)", type: "text" },
      { key: "vence_membresia", label: "Vence su membresía", type: "date" },
      { key: "nacimiento", label: "Fecha de nacimiento", type: "date" },
    ],
    suggestedTags: ["socio", "retas", "clases", "torneo"],
    flows: [
      welcome("¡Hola {{nombre}}! Soy el asistente de {{negocio}}. ¿Qué quieres hacer?", [
        { title: "Reservar cancha", prompt: "Quiero reservar una cancha. ¿Qué horarios hay?" },
        { title: "Retas y torneos", prompt: "¿Qué retas o torneos hay abiertos para inscribirme?" },
        { title: "Clases", prompt: "Quiero información de clases: niveles, horarios y precios." },
      ]),
      dateReminder("Renovación de membresía (5 días antes)", "vence_membresia", -5, "Hola {{nombre}}, tu membresía en {{negocio}} vence en 5 días. ¿La renovamos?", "Renovar"),
      birthday("nacimiento", "¡Feliz cumpleaños {{nombre}}! 🎾 Te esperamos en la cancha. — {{negocio}}"),
    ],
  },
};

const DEFAULT_KIT: Kit = {
  stages: stages("Cliente"),
  fields: [
    { key: "nacimiento", label: "Fecha de nacimiento", type: "date" },
    { key: "interes", label: "Qué le interesa", type: "text" },
  ],
  suggestedTags: ["vip", "seguimiento"],
  flows: [
    welcome("¡Hola {{nombre}}! Soy el asistente de {{negocio}}. ¿En qué te ayudo?", [
      { title: "Precios y horario", prompt: "¿Qué ofrecen, cuánto cuesta y en qué horario atienden?" },
    ]),
  ],
};

export function getKit(verticalId: string): Kit {
  const kit = KITS[verticalId];
  return kit ? { ...kit, flows: [...kit.flows, askConsent] } : DEFAULT_KIT;
}
