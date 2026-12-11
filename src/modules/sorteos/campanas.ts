/**
 * Campañas y plantillas de Sorteos (receta 188): tipos y reglas compartidos por la pantalla y el
 * servidor. Sin imports de servidor.
 */
import { z } from "zod";
import { filtrosAudiencia } from "./audiencias";

export type EncabezadoPlantilla = "ninguno" | "texto" | "imagen" | "video" | "documento";
export type BotonPlantilla = { tipo: "respuesta" | "enlace" | "llamada"; texto: string; valor?: string | null };

export type PlantillaFila = {
  id: string; canal_id: string; nombre: string; idioma: string; categoria: string | null; estado: string; motivo: string | null;
  cuerpo: string | null; variables: number; encabezado: EncabezadoPlantilla; encabezado_texto: string | null; pie: string | null;
  botones: BotonPlantilla[]; sincronizado_at: string | null;
};

export type EstadoCampana = "borrador" | "enviando" | "pausada" | "terminada" | "cancelada";
export type Conteos = { total: number; pendiente: number; enviado: number; entregado: number; leido: number; fallido: number; cancelado: number; respondieron: number };
export const CONTEOS_VACIOS: Conteos = { total: 0, pendiente: 0, enviado: 0, entregado: 0, leido: 0, fallido: 0, cancelado: 0, respondieron: 0 };

export type CampanaFila = {
  id: string; nombre: string; estado: EstadoCampana; canal_id: string | null; plantilla_id: string | null; plantilla_nombre: string | null;
  idioma: string | null; variables: string[]; encabezado_url: string | null; encabezado_path: string | null; ritmo: number;
  ultimo_error: string | null; created_at: string; iniciada_at: string | null; terminada_at: string | null; conteos: Conteos;
};

/** Datos de cada persona que se pueden poner en las variables: {nombre}, {telefono}, {detalle}… */
export const CAMPOS_PERSONA = [
  { clave: "nombre", label: "Nombre" },
  { clave: "primer_nombre", label: "Primer nombre" },
  { clave: "telefono", label: "Teléfono" },
  { clave: "detalle", label: "Detalle (boletas, monto…)" },
] as const;

/** Reemplaza {campo} por el dato de la persona (sin dato → `porDefecto`). */
export function completarTexto(plantilla: string, p: { nombre?: string | null; telefono?: string | null; datos?: Record<string, unknown> | null }, porDefecto = "") {
  const nombre = (p.nombre ?? "").trim();
  const valores: Record<string, string> = {
    nombre, primer_nombre: nombre.split(/\s+/)[0] ?? "", telefono: p.telefono ?? "",
  };
  for (const [k, v] of Object.entries(p.datos ?? {})) if (v != null && !(k in valores)) valores[normalizarClave(k)] = String(v);
  return plantilla.replace(/\{([^{}]{1,40})\}/g, (_, k: string) => {
    const v = valores[normalizarClave(k)];
    return v && v.trim() ? v : porDefecto;
  }).trim();
}

export const normalizarClave = (k: string) =>
  k.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** Texto de la plantilla con sus {{n}} reemplazados (para la vista previa). */
export const textoConVariables = (cuerpo: string, vars: string[]) =>
  cuerpo.replace(/\{\{(\d+)\}\}/g, (m, n: string) => (vars[Number(n) - 1]?.trim() ? vars[Number(n) - 1] : m));

// ── Crear plantilla ──────────────────────────────────────────────────────────
export const nuevaPlantilla = z.object({
  canal_id: z.string().uuid(),
  nombre: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, "El nombre va en minúsculas, sin espacios ni acentos (usá _), ej. promo_sorteo_navidad"),
  idioma: z.string().trim().min(2).max(10).default("es"),
  categoria: z.enum(["MARKETING", "UTILITY"]).default("MARKETING"),
  encabezado: z.enum(["ninguno", "texto", "imagen", "video", "documento"]).default("ninguno"),
  encabezado_texto: z.string().trim().max(60).nullish(),
  /** Archivo de ejemplo del encabezado (ya subido al sistema). */
  encabezado_path: z.string().max(400).nullish(),
  cuerpo: z.string().trim().min(1, "Escribí el mensaje").max(1024, "El mensaje no puede pasar de 1024 caracteres"),
  ejemplos: z.array(z.string().trim().max(200)).max(20).default([]),
  pie: z.string().trim().max(60).nullish(),
  botones: z.array(z.object({
    tipo: z.enum(["respuesta", "enlace", "llamada"]),
    texto: z.string().trim().min(1, "Cada botón necesita un texto").max(25, "El texto de un botón no puede pasar de 25 caracteres"),
    valor: z.string().trim().max(2000).nullish(),
  })).max(10).default([]),
});
export type NuevaPlantilla = z.infer<typeof nuevaPlantilla>;

/** Números {{n}} del texto, en orden y sin repetir. */
export const numerosVariables = (t: string) => [...new Set([...t.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);

/** Reglas de Meta que conviene avisar antes de mandar (null = todo bien). */
export function problemaPlantilla(p: NuevaPlantilla): string | null {
  const nums = numerosVariables(p.cuerpo);
  if (nums.some((n, i) => n !== i + 1)) return "Las variables van en orden: {{1}}, {{2}}, {{3}}…";
  if (nums.length && p.ejemplos.slice(0, nums.length).some((e) => !e?.trim())) return "Poné un ejemplo para cada variable (Meta los pide para aprobar)";
  if (nums.length > p.ejemplos.length) return "Poné un ejemplo para cada variable (Meta los pide para aprobar)";
  if (/^\s*\{\{\d+\}\}|\{\{\d+\}\}\s*$/.test(p.cuerpo)) return "El mensaje no puede empezar ni terminar con una variable";
  if (p.encabezado === "texto" && !p.encabezado_texto?.trim()) return "Escribí el texto del encabezado";
  if (["imagen", "video", "documento"].includes(p.encabezado) && !p.encabezado_path) return "Subí un archivo de ejemplo para el encabezado";
  const enlaces = p.botones.filter((b) => b.tipo === "enlace");
  const llamadas = p.botones.filter((b) => b.tipo === "llamada");
  if (enlaces.length > 2) return "Hasta 2 botones de enlace";
  if (llamadas.length > 1) return "Hasta 1 botón de llamada";
  for (const b of enlaces) if (!/^https:\/\/\S+$/.test(b.valor ?? "")) return `El enlace del botón "${b.texto}" tiene que empezar con https://`;
  for (const b of llamadas) if (!/^\+?\d{8,15}$/.test((b.valor ?? "").replace(/\s/g, ""))) return `El teléfono del botón "${b.texto}" va con código de país, ej. +595981123456`;
  const grupos = p.botones.map((b) => (b.tipo === "respuesta" ? "r" : "a")).filter((g, i, a) => i === 0 || g !== a[i - 1]);
  if (grupos.length > 2) return "Poné primero las respuestas rápidas y después los enlaces y la llamada (sin mezclarlos)";
  return null;
}

// ── Crear campaña ────────────────────────────────────────────────────────────
const personaImportada = z.object({
  telefono: z.string().max(40),
  nombre: z.string().max(200).nullish(),
  datos: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).nullish(),
});

export const nuevaCampana = z.object({
  nombre: z.string().trim().min(2, "Poné un nombre a la campaña").max(120),
  plantilla_id: z.string().uuid({ message: "Elegí la plantilla" }),
  variables: z.array(z.string().max(1000)).max(20).default([]),
  encabezado_url: z.string().url().max(2000).nullish(),
  encabezado_path: z.string().max(400).nullish(),
  ritmo: z.number().int().min(1).max(80).default(20),
  /** De dónde salen las personas: una audiencia o una lista importada (Excel). */
  audiencia: filtrosAudiencia.nullish(),
  personas: z.array(personaImportada).max(15000, "Hasta 15.000 personas por campaña").nullish(),
});
export type NuevaCampana = z.infer<typeof nuevaCampana>;

export const accionCampana = z.object({ accion: z.enum(["lanzar", "pausar", "reanudar", "cancelar"]) });

export const ESTADO_CAMPANA: Record<EstadoCampana, { label: string; tono: string }> = {
  borrador: { label: "Borrador", tono: "bg-slate-100 text-slate-700" },
  enviando: { label: "Enviando", tono: "bg-sky-100 text-sky-700" },
  pausada: { label: "Pausada", tono: "bg-amber-100 text-amber-800" },
  terminada: { label: "Terminada", tono: "bg-emerald-100 text-emerald-700" },
  cancelada: { label: "Cancelada", tono: "bg-rose-100 text-rose-700" },
};

export const ESTADO_PLANTILLA: Record<string, { label: string; tono: string }> = {
  APPROVED: { label: "Aprobada", tono: "bg-emerald-100 text-emerald-700" },
  PENDING: { label: "En revisión", tono: "bg-amber-100 text-amber-800" },
  IN_APPEAL: { label: "En apelación", tono: "bg-amber-100 text-amber-800" },
  REJECTED: { label: "Rechazada", tono: "bg-rose-100 text-rose-700" },
  PAUSED: { label: "Pausada", tono: "bg-slate-200 text-slate-700" },
  DISABLED: { label: "Desactivada", tono: "bg-slate-200 text-slate-700" },
};
