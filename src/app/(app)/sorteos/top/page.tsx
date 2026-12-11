"use client";

/**
 * /sorteos/top — Top compradores (receta 185): quiénes compraron más boletas confirmadas, de un sorteo
 * o de todos. Una persona = su cédula; sin cédula, su teléfono.
 * Arriba un podio con los tres primeros; abajo el resto con una barra de cuánto compró cada uno.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Phone, Search, Ticket, Trophy, Users } from "lucide-react";
import { Podio, RenglonRanking } from "@/modules/sorteos/Podio";
import { apiFetch } from "@/lib/api/client-fetch";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { Select } from "@/components/Select";
import type { SorteoFila } from "@/modules/sorteos/tipos";
import { fechaHoraPY, gs, INPUT, telefonoLindo } from "@/modules/sorteos/ui";

type Comprador = {
  nombre: string; documento: string | null; telefono: string | null; ciudad: string | null;
  boletas: number; monto: number; compras: number; ultima: string;
};

const LIMITES: [string, string][] = [["20", "Top 20"], ["50", "Top 50"], ["100", "Top 100"], ["500", "Top 500"]];

const num = (n: number) => n.toLocaleString("es-PY");

export default function TopCompradoresPage() {
  const [sorteos, setSorteos] = useState<SorteoFila[]>([]);
  const [sorteo, setSorteo] = useState("");
  const [limite, setLimite] = useState("50");
  const [q, setQ] = useState("");
  const [filas, setFilas] = useState<Comprador[] | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pedido = useRef(0);

  useEffect(() => {
    apiFetch<SorteoFila[]>("/api/sorteos")
      .then((l) => {
        setSorteos(l);
        const activo = l.find((s) => s.estado === "activo");
        if (activo) setSorteo(activo.id);
      })
      .catch(() => setSorteos([]));
  }, []);

  useEffect(() => {
    const n = ++pedido.current;
    setCargando(true);
    setError(null);
    const p = new URLSearchParams({ limite });
    if (sorteo) p.set("sorteo", sorteo);
    apiFetch<Comprador[]>(`/api/sorteos/top?${p}`)
      .then((d) => { if (n === pedido.current) setFilas(d); })
      .catch((e) => { if (n === pedido.current) setError((e as Error).message); })
      .finally(() => { if (n === pedido.current) setCargando(false); });
  }, [sorteo, limite]);

  const total = useMemo(() => (filas ?? []).reduce((a, f) => ({ boletas: a.boletas + f.boletas, monto: a.monto + f.monto }), { boletas: 0, monto: 0 }), [filas]);
  const max = filas?.[0]?.boletas || 1;
  const resto = useMemo(() => {
    const l = (filas ?? []).map((f, i) => ({ ...f, puesto: i + 1 })).slice(3);
    const t = q.trim().toLowerCase();
    return t ? l.filter((f) => [f.nombre, f.documento, f.telefono, f.ciudad].some((v) => v?.toLowerCase().includes(t))) : l;
  }, [filas, q]);

  return (
    <div className="space-y-5 pb-10">
      <EncabezadoPagina titulo="Top compradores" subtitulo="Tus mejores clientes: quiénes compraron más boletas (solo compras confirmadas)." volver={{ href: "/sorteos/panel", label: "Sorteos" }} />

      <div className="flex flex-wrap items-center gap-2">
        <Select chip prefijo="Sorteo" textoVacio="Todos" value={sorteo} onChange={setSorteo} etiqueta="Sorteo"
          options={[["", "Todos los sorteos"], ...sorteos.map((s) => [s.id, s.nombre] as [string, string])]} />
        <Select chip prefijo="Mostrar" value={limite} onChange={setLimite} etiqueta="Cantidad" options={LIMITES} />
        {filas?.length ? (
          <div className="ml-auto flex flex-wrap gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 font-medium text-slate-700"><Users className="h-3.5 w-3.5" />{num(filas.length)} compradores</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 font-medium text-slate-700"><Ticket className="h-3.5 w-3.5" />{num(total.boletas)} boletas · {gs(total.monto)}</span>
          </div>
        ) : null}
      </div>

      {error ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}

      {!filas ? <div className="h-72 animate-pulse rounded-3xl bg-slate-50" /> : !filas.length ? (
        <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-50"><Trophy className="h-7 w-7 text-amber-500" /></span>
          <p className="font-semibold text-slate-800">Todavía no hay compras confirmadas</p>
          <p className="max-w-sm text-sm text-slate-500">Cuando se confirmen las primeras compras, acá vas a ver el podio de tus mejores clientes.</p>
        </div>
      ) : (
        <div className={`space-y-5 transition-opacity ${cargando ? "opacity-60" : ""}`}>
          <Podio lugares={filas.slice(0, 3).map((c) => ({
            nombre: c.nombre,
            sub: c.documento ? `CI ${c.documento}` : telefonoLindo(c.telefono),
            valor: <>{num(c.boletas)} <span className="text-xs font-medium text-slate-500">boletas</span></>,
            detalle: gs(c.monto),
          }))} />

          {filas.length > 3 ? (
            <section className="rounded-3xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                <h2 className="text-sm font-semibold text-slate-900">El resto del ranking</h2>
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input className={`${INPUT} pl-9`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar en el ranking" aria-label="Buscar comprador" />
                </div>
              </div>
              <ol className="divide-y divide-slate-100">
                {resto.map((f) => (
                  <RenglonRanking key={f.puesto} puesto={f.puesto} nombre={f.nombre} proporcion={f.boletas / max}
                    valor={<>{num(f.boletas)} <span className="font-normal text-slate-500">bol.</span></>}>
                    {f.documento ? <span>CI {f.documento}</span> : null}
                    {f.telefono ? <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" />{telefonoLindo(f.telefono)}</span> : null}
                    {f.ciudad ? <span>{f.ciudad}</span> : null}
                    <span>{num(f.compras)} {f.compras === 1 ? "compra" : "compras"} · {gs(f.monto)}</span>
                    <span className="hidden sm:inline">última {fechaHoraPY(f.ultima)}</span>
                  </RenglonRanking>
                ))}
                {!resto.length ? <li className="p-8 text-center text-sm text-slate-400">Nadie con ese nombre en el ranking.</li> : null}
              </ol>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
