"use client";

/** Podio de los tres primeros y avatar con iniciales: Top compradores y Ranking de vendedores (receta 185). */
import type { ReactNode } from "react";
import { Crown, Medal } from "lucide-react";

export const iniciales = (n: string) => n.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";

export function Avatar({ nombre, grande = false, aro = "ring-slate-200" }: { nombre: string; grande?: boolean; aro?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--brand-50,#eef7f7)] font-bold text-[var(--brand)] ring-2 ${aro} ${grande ? "h-16 w-16 text-xl" : "h-9 w-9 text-xs"}`}>
      {iniciales(nombre)}
    </span>
  );
}

// Oro, plata y bronce: aro, fondo del pedestal, alto del pedestal y lugar (el 1º va al medio).
const PUESTOS = [
  { aro: "ring-amber-400", fondo: "from-amber-300 to-amber-500", alto: "h-28", orden: "order-2", icono: <Crown className="h-5 w-5 text-amber-500" /> },
  { aro: "ring-slate-300", fondo: "from-slate-200 to-slate-400", alto: "h-20", orden: "order-1", icono: <Medal className="h-5 w-5 text-slate-400" /> },
  { aro: "ring-orange-300", fondo: "from-orange-200 to-orange-400", alto: "h-14", orden: "order-3", icono: <Medal className="h-5 w-5 text-orange-500" /> },
];

export type LugarPodio = { nombre: string; sub?: string | null; valor: ReactNode; detalle?: ReactNode };

export function Podio({ lugares }: { lugares: LugarPodio[] }) {
  return (
    <section className="relative overflow-hidden rounded-3xl border border-slate-200 bg-gradient-to-b from-[var(--brand-50,#eef7f7)] to-white px-4 pt-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:px-10">
      <div className="mx-auto flex max-w-2xl items-end gap-3 sm:gap-6">
        {lugares.slice(0, 3).map((l, i) => {
          const p = PUESTOS[i];
          return (
            <div key={i} className={`flex min-w-0 flex-1 flex-col items-center ${p.orden}`}>
              <div className="mb-1">{p.icono}</div>
              <Avatar nombre={l.nombre} grande aro={p.aro} />
              <p className="mt-2 w-full truncate px-1 text-center text-sm font-semibold text-slate-900" title={l.nombre}>{l.nombre}</p>
              <p className="w-full truncate text-center text-xs text-slate-500">{l.sub || " "}</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">{l.valor}</p>
              {l.detalle ? <p className="text-xs tabular-nums text-slate-500">{l.detalle}</p> : null}
              <div className={`mt-2 flex w-full items-start justify-center rounded-t-xl bg-gradient-to-b pt-2 text-2xl font-black text-white/90 shadow-inner ${p.fondo} ${p.alto}`}>{i + 1}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Renglón del resto del ranking: puesto, avatar, nombre, valor y una barra relativa al primero. */
export function RenglonRanking({ puesto, nombre, valor, proporcion, children }: { puesto: number; nombre: string; valor: ReactNode; proporcion: number; children?: ReactNode }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className="w-7 shrink-0 text-center text-sm font-bold tabular-nums text-slate-400">{puesto}</span>
      <Avatar nombre={nombre} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className="truncate font-medium text-slate-900">{nombre}</p>
          <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{valor}</p>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
          <span className="block h-full rounded-full bg-[var(--brand)]" style={{ width: `${Math.max(Math.min(proporcion, 1) * 100, 2)}%` }} />
        </div>
        {children ? <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500">{children}</div> : null}
      </div>
    </li>
  );
}
