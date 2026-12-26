import type { Contact } from "./types";

export interface VarContext {
  contact: Contact;
  fields: Record<string, string>;
  businessName: string;
  extra?: Record<string, string>;
}

// {{nombre}}, {{negocio}}, {{telefono}}, {{correo}} o cualquier campo propio.
// {{nombre|amigo}} usa "amigo" si el dato falta; sin alternativa queda vacío.
export function fillVars(text: string, ctx: VarContext): string {
  return text
    .replace(/\{\{\s*([\w-]+)\s*(?:\|([^}]*))?\}\}/g, (_, key: string, fallback?: string) => {
      const builtin: Record<string, string | null> = {
        nombre: ctx.contact.name?.split(/\s+/)[0] ?? null,
        nombre_completo: ctx.contact.name,
        telefono: ctx.contact.phone,
        correo: ctx.contact.email,
        negocio: ctx.businessName,
      };
      const value = ctx.extra?.[key] ?? (key in builtin ? builtin[key] : ctx.fields[key]);
      return value || fallback?.trim() || "";
    })
    // "Hola , ¿cómo estás?" cuando faltó el nombre.
    .replace(/ +([,.!?])/g, "$1");
}
