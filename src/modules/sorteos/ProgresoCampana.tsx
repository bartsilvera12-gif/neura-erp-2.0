"use client";

/** Barra apilada del avance de una campaña: leídos, entregados, enviados, fallidos y lo que falta. */
import type { Conteos } from "./campanas";

export const pct = (n: number, de: number) => (de ? Math.round((n / de) * 100) : 0);

export const SEGMENTOS = [
  { clave: "leido", label: "Leídos", color: "bg-emerald-500" },
  { clave: "entregado", label: "Entregados", color: "bg-sky-500" },
  { clave: "enviado", label: "Enviados", color: "bg-sky-300" },
  { clave: "fallido", label: "Fallidos", color: "bg-rose-400" },
  { clave: "pendiente", label: "Por enviar", color: "bg-slate-200" },
] as const;

/** Partes exclusivas (los conteos son acumulados: enviado incluye entregado y leído). */
export function partes(c: Conteos) {
  return {
    leido: c.leido,
    entregado: Math.max(c.entregado - c.leido, 0),
    enviado: Math.max(c.enviado - c.entregado, 0),
    fallido: c.fallido,
    pendiente: c.pendiente + c.cancelado,
  };
}

export function ProgresoCampana({ conteos, alto = "h-2.5" }: { conteos: Conteos; alto?: string }) {
  const p = partes(conteos);
  const total = Math.max(conteos.total, 1);
  return (
    <div className={`flex w-full overflow-hidden rounded-full bg-slate-100 ${alto}`} role="img"
      aria-label={`${conteos.enviado} de ${conteos.total} enviados, ${conteos.leido} leídos, ${conteos.fallido} fallidos`}>
      {SEGMENTOS.map((s) => (p[s.clave] ? <span key={s.clave} className={`${s.color} transition-all duration-700`} style={{ width: `${(p[s.clave] / total) * 100}%` }} /> : null))}
    </div>
  );
}
