"use client";

/**
 * Inicio › Cómo le va al bot de WhatsApp (clienteConfig.panelBot + bot vendedor activo + permiso de reportes financieros).
 * Dos tarjetas (Hoy y Este mes) que se leen de izquierda a derecha como una cuenta:
 *   Vendido → Utilidad (unidades × utilidad por unidad) → − Bot (mensajes × costo estimado) = Ganancia real.
 * Debajo: la ganancia de cada día del mes y cuánto cobraríamos el bot a un cliente (costo + recargo).
 * El costo por mensaje es un estimado, no la factura de Anthropic.
 */
import { useMemo, useState } from "react";
import { Bot, Minus, Equal, ArrowRight, Sparkles } from "lucide-react";
import { clienteConfig } from "@/cliente.config";
import { diaSemana, gs, num } from "@/components/graficos/formato";
import { useReporte } from "@/modules/reportes/ui";
import type { PanelBot as Datos, DiaBot } from "@/lib/bot-vendedor/panel";

const VERDE = "#059669";
const NARANJA = "#f97316";

type Cfg = NonNullable<typeof clienteConfig.panelBot>;
type Totales = { ventas: number; unidades: number; monto: number; mensajes: number };

export function PanelBot() {
  const { data } = useReporte<{ panel: Datos | null }>("/api/dashboard/bot");
  return <PanelBotVista cfg={clienteConfig.panelBot!} cargado={!!data} p={data?.panel ?? null} />;
}

export function PanelBotVista({ cfg, cargado, p }: { cfg: Cfg; cargado: boolean; p: Datos | null }) {
  const utilidadU = cfg.utilidadPorUnidad;
  const costoMsg = cfg.costoPorMensaje ?? 130;
  const recargo = cfg.recargoCliente ?? 0.3;

  const t = useMemo(() => {
    if (!p) return null;
    const suma = (k: keyof Totales) => p.dias.reduce((a, d) => a + d[k], 0);
    const hoy: Totales = p.dias.find((d) => d.dia === p.hoy) ?? { ventas: 0, unidades: 0, monto: 0, mensajes: 0 };
    const mes: Totales = { ventas: suma("ventas"), unidades: suma("unidades"), monto: suma("monto"), mensajes: suma("mensajes") };
    const [y, m] = p.hoy.split("-").map(Number);
    const diasMes = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const conBot = p.dias.filter((d) => d.mensajes > 0).length;
    return { hoy, mes, diasMes, conBot };
  }, [p]);

  if (cargado && !p) return null; // bot apagado: no hay panel
  if (!p || !t) return <div className="h-[420px] animate-pulse rounded-3xl border border-slate-200 bg-white" />;

  const precioMsg = costoMsg * (1 + recargo);
  const promedioDia = t.conBot ? t.mes.mensajes / t.conBot : 0;
  const mesNombre = new Date(`${p.hoy}T12:00:00`).toLocaleDateString("es-PY", { month: "long" });

  return (
    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      {/* Encabezado */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-[var(--brand-50)] to-white px-4 py-4 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--brand)] text-white shadow-sm"><Bot className="h-5 w-5" /></span>
          <div>
            <h2 className="text-base font-semibold text-slate-900">Cómo nos va con el bot de WhatsApp</h2>
            <p className="text-xs text-slate-500">Cada pendrive nos deja {gs(utilidadU)} · cada mensaje del bot cuesta unos {gs(costoMsg)}</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" /> En vivo
        </span>
      </div>

      <div className="space-y-5 p-4 sm:p-6">
        {/* Hoy y el mes, como una cuenta */}
        <div className="grid gap-4 xl:grid-cols-2">
          <Cuenta titulo="Hoy" t={t.hoy} utilidadU={utilidadU} costoMsg={costoMsg} />
          <Cuenta titulo={`En ${mesNombre}`} t={t.mes} utilidadU={utilidadU} costoMsg={costoMsg} destacada />
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_330px]">
          <GananciaPorDia dias={p.dias} hoy={p.hoy} utilidadU={utilidadU} costoMsg={costoMsg} />

          {/* Vender el bot */}
          <div className="flex flex-col rounded-2xl bg-slate-900 p-5 text-white">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-300"><Sparkles className="h-3.5 w-3.5" /> Si vendemos el bot</p>
            <p className="mt-1 text-xs text-slate-400">Le cobramos al cliente nuestro costo + {Math.round(recargo * 100)} %</p>
            <div className="mt-4 flex items-baseline gap-2">
              <span className="text-3xl font-bold tabular-nums">{gs(precioMsg)}</span>
              <span className="text-sm text-slate-400">por mensaje</span>
            </div>
            <p className="text-xs text-slate-400">a nosotros nos cuesta {gs(costoMsg)}</p>
            <div className="mt-4 space-y-2.5 border-t border-white/10 pt-4 text-sm">
              <FilaOscura label="Con el uso de este mes" nota={`${num(t.mes.mensajes)} mensajes`} valor={gs(t.mes.mensajes * precioMsg)} />
              <FilaOscura label="Un mes entero así" nota={`~${num(Math.round(promedioDia))} mensajes por día`} valor={gs(promedioDia * t.diasMes * precioMsg)} />
            </div>
            <div className="mt-auto pt-4">
              <div className="rounded-xl bg-emerald-500/15 px-3.5 py-3 ring-1 ring-emerald-400/30">
                <p className="text-[11px] text-emerald-200">Lo que ganaríamos solo por el bot este mes</p>
                <p className="text-xl font-bold tabular-nums text-emerald-300">{gs(t.mes.mensajes * costoMsg * recargo)}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Vendido → Utilidad − Bot = Ganancia real, con la barra que muestra qué parte se lleva el bot. */
function Cuenta({ titulo, t, utilidadU, costoMsg, destacada }: { titulo: string; t: Totales; utilidadU: number; costoMsg: number; destacada?: boolean }) {
  const utilidad = t.unidades * utilidadU;
  const gasto = t.mensajes * costoMsg;
  const ganancia = utilidad - gasto;
  const pctBot = utilidad > 0 ? Math.min(100, (gasto / utilidad) * 100) : 0;
  return (
    <div className={`rounded-2xl border p-4 sm:p-5 ${destacada ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200 bg-white"}`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">{titulo} · ganancia real</p>
          <p className={`mt-1 text-3xl font-bold tabular-nums sm:text-4xl ${ganancia < 0 ? "text-rose-600" : "text-emerald-700"}`}>{gs(ganancia)}</p>
        </div>
        <div className="flex gap-2 text-center">
          <Chip valor={num(t.ventas)} label={t.ventas === 1 ? "venta" : "ventas"} />
          <Chip valor={num(t.unidades)} label={t.unidades === 1 ? "pendrive" : "pendrives"} />
        </div>
      </div>

      {/* La cuenta, como un ticket */}
      <dl className="mt-4 divide-y divide-dashed divide-slate-200 rounded-xl bg-white px-3.5 text-sm ring-1 ring-slate-200">
        <Linea label="Vendimos" valor={gs(t.monto)} />
        <Linea signo={<ArrowRight className="h-3 w-3" />} label="Nos deja" nota={`${num(t.unidades)} × ${gs(utilidadU)}`} valor={gs(utilidad)} />
        <Linea signo={<Minus className="h-3 w-3" />} label="Gasta el bot" nota={`${num(t.mensajes)} mensajes × ${gs(costoMsg)}`} valor={gs(gasto)} color={NARANJA} />
        <Linea signo={<Equal className="h-3 w-3" />} label="Nos queda" valor={gs(ganancia)} color={VERDE} fuerte />
      </dl>

      {/* Qué parte de lo que nos deja se lleva el bot */}
      <div className="mt-4">
        <div className="flex h-3 overflow-hidden rounded-full bg-slate-100">
          {utilidad > 0 ? <>
            <div style={{ width: `${100 - pctBot}%`, backgroundColor: VERDE }} />
            <div style={{ width: `${pctBot}%`, backgroundColor: NARANJA }} />
          </> : null}
        </div>
        <p className="mt-1.5 text-xs text-slate-500">
          {utilidad > 0
            ? <>El bot se lleva <b className="text-orange-600">{Math.round(pctBot)} %</b> de lo que nos dejan las ventas; nos queda el <b className="text-emerald-700">{Math.round(100 - pctBot)} %</b>.</>
            : t.mensajes ? "Todavía sin ventas: por ahora solo hay gasto del bot." : "Todavía sin movimiento."}
        </p>
      </div>
    </div>
  );
}

function Chip({ valor, label }: { valor: string; label: string }) {
  return (
    <span className="min-w-[68px] rounded-xl bg-white px-3 py-1.5 ring-1 ring-slate-200">
      <b className="block text-lg leading-tight tabular-nums text-slate-900">{valor}</b>
      <span className="text-[11px] text-slate-500">{label}</span>
    </span>
  );
}

function Linea({ signo, label, nota, valor, color, fuerte }: { signo?: React.ReactNode; label: string; nota?: string; valor: string; color?: string; fuerte?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <dt className="flex min-w-0 items-center gap-2">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500">{signo}</span>
        <span className={`truncate ${fuerte ? "font-semibold text-slate-900" : "text-slate-600"}`}>{label}</span>
        {nota ? <span className="truncate text-xs text-slate-400 max-sm:hidden">{nota}</span> : null}
      </dt>
      <dd className={`shrink-0 tabular-nums ${fuerte ? "text-base font-bold" : "font-semibold text-slate-900"}`} style={color ? { color } : undefined}>{valor}</dd>
    </div>
  );
}

/** Barras por día: verde lo que nos queda, naranja lo que se llevó el bot. Al pasar el mouse, el detalle. */
function GananciaPorDia({ dias, hoy, utilidadU, costoMsg }: { dias: DiaBot[]; hoy: string; utilidadU: number; costoMsg: number }) {
  const [sel, setSel] = useState<string | null>(null);
  const filas = dias.map((d) => ({ ...d, util: d.unidades * utilidadU, gasto: d.mensajes * costoMsg }));
  const max = Math.max(1, ...filas.map((f) => Math.max(f.util, f.gasto)));
  const mejor = filas.reduce((a, f) => (f.util - f.gasto > a.util - a.gasto ? f : a), filas[0]);
  const actual = filas.find((f) => f.dia === (sel ?? hoy)) ?? filas[filas.length - 1];
  return (
    <div className="min-w-0 rounded-2xl border border-slate-200 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-slate-900">Lo que nos quedó cada día</p>
          <p className="text-xs text-slate-500">Pasá el mouse por una barra para ver el día</p>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: VERDE }} /> Nos quedó</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: NARANJA }} /> Bot</span>
        </div>
      </div>

      {/* Detalle del día elegido */}
      <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
        <b className="text-slate-900">{actual.dia === hoy ? "Hoy" : diaSemana(actual.dia)}</b>
        <span>{num(actual.ventas)} venta{actual.ventas === 1 ? "" : "s"}</span>
        <span>vendido {gs(actual.monto)}</span>
        <span>bot {gs(actual.gasto)}</span>
        <span className="font-semibold text-emerald-700">nos quedó {gs(actual.util - actual.gasto)}</span>
      </div>

      <div className="mt-4 flex h-[190px] items-end gap-[3px]" onMouseLeave={() => setSel(null)}>
        {filas.map((f) => {
          const gan = Math.max(f.util - f.gasto, 0);
          const activo = f.dia === actual.dia;
          return (
            <button key={f.dia} type="button" onMouseEnter={() => setSel(f.dia)} onFocus={() => setSel(f.dia)} onClick={() => setSel(f.dia)}
              aria-label={`${diaSemana(f.dia)}: nos quedó ${gs(f.util - f.gasto)}`}
              className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end">
              <div className={`flex w-full max-w-[26px] flex-col-reverse overflow-hidden rounded-t-md transition ${activo ? "opacity-100" : "opacity-80 group-hover:opacity-100"}`}
                style={{ height: `${(Math.max(f.util, f.gasto) / max) * 100}%`, outline: activo ? `2px solid ${VERDE}` : undefined, outlineOffset: 1 }}>
                <div style={{ height: f.util ? `${(gan / Math.max(f.util, f.gasto)) * 100}%` : 0, backgroundColor: VERDE }} />
                <div style={{ height: `${(Math.min(f.gasto, Math.max(f.util, f.gasto)) / Math.max(f.util, f.gasto, 1)) * 100}%`, backgroundColor: NARANJA }} />
              </div>
            </button>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-[3px] text-center text-[10px] text-slate-400">
        {filas.map((f, i) => (
          <span key={f.dia} className={`min-w-0 flex-1 ${f.dia === hoy ? "font-bold text-slate-700" : ""}`}>
            {i % 2 === 0 || f.dia === hoy ? Number(f.dia.slice(8)) : ""}
          </span>
        ))}
      </div>
      {mejor.util - mejor.gasto > 0 ? (
        <p className="mt-3 text-xs text-slate-500">🏆 Mejor día: <b className="text-slate-700">{diaSemana(mejor.dia)}</b>, nos quedaron <b className="text-emerald-700">{gs(mejor.util - mejor.gasto)}</b> con {num(mejor.ventas)} ventas.</p>
      ) : null}
    </div>
  );
}

function FilaOscura({ label, nota, valor }: { label: string; nota: string; valor: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="min-w-0 text-slate-300">{label}<span className="block text-[11px] text-slate-500">{nota}</span></span>
      <b className="shrink-0 tabular-nums">{valor}</b>
    </div>
  );
}
