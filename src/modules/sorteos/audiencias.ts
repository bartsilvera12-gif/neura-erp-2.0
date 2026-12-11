/**
 * Audiencias de Sorteos (receta 187): tipos, filtros y período. Lo usan la pantalla, las rutas y
 * (tanda de campañas) el armado de destinatarios. Sin imports de servidor.
 */
import { z } from "zod";

export const TIPOS_AUDIENCIA = ["escribieron", "compraron", "en_revision", "no_pagaron", "no_compraron", "compraron_antes", "anuncio", "respondieron"] as const;
export type TipoAudiencia = (typeof TIPOS_AUDIENCIA)[number];

/** sessionStorage: la audiencia que se lleva de Audiencias a una campaña nueva. */
export const CLAVE_AUDIENCIA = "campana:audiencia";

export const PERIODOS = ["hoy", "ayer", "7", "30", "todo", "personalizado"] as const;
export type Periodo = (typeof PERIODOS)[number];

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export const filtrosAudiencia = z.object({
  tipos: z.array(z.enum(TIPOS_AUDIENCIA)).min(1, "Elegí qué personas querés").max(TIPOS_AUDIENCIA.length),
  periodo: z.enum(PERIODOS).default("30"),
  desde: z.string().regex(FECHA).nullish(),
  hasta: z.string().regex(FECHA).nullish(),
  hora_desde: z.string().regex(HORA).nullish(),
  hora_hasta: z.string().regex(HORA).nullish(),
  sorteos: z.array(z.string().uuid()).max(50).default([]),
  sorteos_anteriores: z.array(z.string().uuid()).max(50).default([]),
  boletas_min: z.number().int().min(0).nullish(),
  boletas_max: z.number().int().min(0).nullish(),
  excluir: z.array(z.string().max(30)).max(20000).default([]),
  agregar: z.array(z.string().max(30)).max(20000).default([]),
  excluir_campana_horas: z.number().int().min(1).max(720).nullish(),
  campana: z.string().uuid().nullish(),
});
export type FiltrosAudiencia = z.infer<typeof filtrosAudiencia>;

export type PersonaAudiencia = { telefono: string; nombre: string | null; ultimo: string | null; detalle: string | null; origen: string | null };
export type ResultadoAudiencia = { total: number; filas: PersonaAudiencia[] };

/** Paraguay es UTC−3 todo el año. */
const PY = "-03:00";
const hoyPY = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/**
 * Período → { desde, hasta } (timestamptz, hasta excluido). Por días: del inicio del primer día
 * (o de `hora_desde`) al final del último (o hasta `hora_hasta`, ese minuto incluido).
 */
export function rangoDe(f: Pick<FiltrosAudiencia, "periodo" | "desde" | "hasta" | "hora_desde" | "hora_hasta">): { desde: string | null; hasta: string | null } {
  if (f.periodo === "todo") return { desde: null, hasta: null };
  const hoy = hoyPY();
  const [primero, ultimo] =
    f.periodo === "hoy" ? [hoy, hoy]
    : f.periodo === "ayer" ? [sumarDias(hoy, -1), sumarDias(hoy, -1)]
    : f.periodo === "7" ? [sumarDias(hoy, -6), hoy]
    : f.periodo === "30" ? [sumarDias(hoy, -29), hoy]
    : [f.desde ?? hoy, f.hasta ?? f.desde ?? hoy];
  const desde = `${primero}T${f.hora_desde ?? "00:00"}:00${PY}`;
  const hasta = f.hora_hasta
    ? new Date(Date.parse(`${ultimo}T${f.hora_hasta}:00${PY}`) + 60_000).toISOString()
    : `${sumarDias(ultimo, 1)}T00:00:00${PY}`;
  return { desde, hasta };
}

/** Lista de teléfonos pegada (renglones, comas o punto y coma; "0981 123 456" es uno solo). */
export function telefonosDeTexto(t: string): string[] {
  return t
    .split(/[\n,;]+/)
    .flatMap((x) => (x.replace(/\D/g, "").length > 12 ? x.split(/\s+/) : [x]))
    .map((x) => x.replace(/\D/g, ""))
    .filter((x) => x.length >= 6);
}

/** Lo que va a la función de la base. */
export function parametrosAudiencia(f: FiltrosAudiencia, limite?: number) {
  const { desde, hasta } = rangoDe(f);
  return {
    tipos: f.tipos, desde, hasta, sorteos: f.sorteos, sorteos_anteriores: f.sorteos_anteriores,
    boletas_min: f.boletas_min ?? null, boletas_max: f.boletas_max ?? null,
    excluir: f.excluir, agregar: f.agregar, excluir_campana_horas: f.excluir_campana_horas ?? null, campana: f.campana ?? null,
    limite: limite ?? 15000,
  };
}
