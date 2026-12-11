"use client";

/**
 * /sorteos/vendedores/ranking — Ranking de vendedores (receta 185): quién vendió más boletas confirmadas
 * en un sorteo (o en todos), con podio para los tres primeros, clics de su link y comisión ganada.
 * Usa la misma lista de /api/sorteos/vendedores (receta 123): no agrega nada a la base.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Award, MousePointerClick, Ticket, Wallet } from "lucide-react";
import { apiFetch } from "@/lib/api/client-fetch";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { Select } from "@/components/Select";
import type { SorteoFila, Vendedor } from "@/modules/sorteos/tipos";
import { Podio, RenglonRanking } from "@/modules/sorteos/Podio";
import { gs } from "@/modules/sorteos/ui";

const num = (n: number) => n.toLocaleString("es-PY");
const comision = (v: Vendedor) => Math.round((v.monto * v.comision_pct) / 100);

export default function RankingVendedoresPage() {
  const [sorteos, setSorteos] = useState<SorteoFila[]>([]);
  const [sorteo, setSorteo] = useState("");
  const [filas, setFilas] = useState<Vendedor[] | null>(null);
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
    apiFetch<Vendedor[]>(`/api/sorteos/vendedores${sorteo ? `?sorteo=${sorteo}` : ""}`)
      .then((d) => { if (n === pedido.current) setFilas(d); })
      .catch((e) => { if (n === pedido.current) setError((e as Error).message); })
      .finally(() => { if (n === pedido.current) setCargando(false); });
  }, [sorteo]);

  // Los que vendieron, de más a menos; los inactivos sin ventas no aparecen.
  const ranking = useMemo(
    () => (filas ?? []).filter((v) => v.boletas > 0 || v.activo).sort((a, b) => b.boletas - a.boletas || b.monto - a.monto || a.numero - b.numero),
    [filas],
  );
  const conVentas = ranking.filter((v) => v.boletas > 0);
  const total = conVentas.reduce((a, v) => ({ boletas: a.boletas + v.boletas, monto: a.monto + v.monto, clicks: a.clicks + v.clicks }), { boletas: 0, monto: 0, clicks: 0 });
  const max = conVentas[0]?.boletas || 1;

  return (
    <div className="space-y-5 pb-10">
      <EncabezadoPagina titulo="Ranking de vendedores" subtitulo="Quién vendió más boletas (solo compras confirmadas)." volver={{ href: "/sorteos/vendedores", label: "Vendedores" }} />

      <div className="flex flex-wrap items-center gap-2">
        <Select chip prefijo="Sorteo" textoVacio="Todos" value={sorteo} onChange={setSorteo} etiqueta="Sorteo"
          options={[["", "Todos los sorteos"], ...sorteos.map((s) => [s.id, s.nombre] as [string, string])]} />
        {conVentas.length ? (
          <div className="ml-auto flex flex-wrap gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 font-medium text-slate-700"><Ticket className="h-3.5 w-3.5" />{num(total.boletas)} boletas</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 font-medium text-slate-700"><Wallet className="h-3.5 w-3.5" />{gs(total.monto)}</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 font-medium text-slate-700"><MousePointerClick className="h-3.5 w-3.5" />{num(total.clicks)} clics en sus links</span>
          </div>
        ) : null}
      </div>

      {error ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}

      {!filas ? <div className="h-72 animate-pulse rounded-3xl bg-slate-50" /> : !conVentas.length ? (
        <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-violet-50"><Award className="h-7 w-7 text-violet-500" /></span>
          <p className="font-semibold text-slate-800">Ningún vendedor tiene ventas confirmadas {sorteo ? "en este sorteo" : "todavía"}</p>
          <p className="max-w-sm text-sm text-slate-500">Las ventas cuentan cuando entran con el link o el código del vendedor, o desde su punto de venta.</p>
        </div>
      ) : (
        <div className={`space-y-5 transition-opacity ${cargando ? "opacity-60" : ""}`}>
          <Podio lugares={conVentas.slice(0, 3).map((v) => ({
            nombre: v.nombre,
            sub: `Código ${v.codigo}`,
            valor: <>{num(v.boletas)} <span className="text-xs font-medium text-slate-500">boletas</span></>,
            detalle: gs(v.monto),
          }))} />

          {ranking.length > 3 ? (
            <section className="rounded-3xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <h2 className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-900">Todos los vendedores</h2>
              <ol className="divide-y divide-slate-100">
                {ranking.slice(3).map((v, i) => (
                  <RenglonRanking key={v.id} puesto={i + 4} nombre={v.nombre} proporcion={v.boletas / max}
                    valor={<>{num(v.boletas)} <span className="font-normal text-slate-500">bol.</span></>}>
                    <span>Código {v.codigo}</span>
                    <span>{gs(v.monto)}</span>
                    <span className="inline-flex items-center gap-1"><MousePointerClick className="h-3 w-3" />{num(v.clicks)} clics</span>
                    {v.comision_pct > 0 ? <span>comisión {gs(comision(v))}</span> : null}
                    {!v.activo ? <span className="text-rose-500">inactivo</span> : null}
                  </RenglonRanking>
                ))}
              </ol>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
