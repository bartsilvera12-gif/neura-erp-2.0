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

        {/* Ventas por un lado y lo que cuesta el bot por otro */}
        <div className="grid gap-4 xl:grid-cols-2">
          <VentasPorDia dias={p.dias} hoy={p.hoy} utilidadU={utilidadU} />
          <CostoBot dias={p.dias} hoy={p.hoy} costoMsg={costoMsg} recargo={recargo} mesMensajes={t.mes.mensajes} proyeccion={promedioDia * t.diasMes} />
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

/** Ventas por día: lo que nos dejaron (pendrives × utilidad). Al pasar el mouse, el detalle del día. */
function VentasPorDia({ dias, hoy, utilidadU }: { dias: DiaBot[]; hoy: string; utilidadU: number }) {
  const [sel, setSel] = useState<string | null>(null);
  const filas = dias.map((d) => ({ ...d, util: d.unidades * utilidadU }));
  const max = Math.max(1, ...filas.map((f) => f.util));
  const mejor = filas.reduce((a, f) => (f.util > a.util ? f : a), filas[0]);
  const actual = filas.find((f) => f.dia === (sel ?? hoy)) ?? filas[filas.length - 1];
  return (
    <div className="flex min-w-0 flex-col rounded-2xl border border-slate-200 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-slate-900">Ventas por día</p>
          <p className="text-xs text-slate-500">Lo que nos dejaron las ventas · pasá el mouse por una barra</p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-500"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: VERDE }} /> Nos dejaron</span>
      </div>

      <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
        <b className="text-slate-900">{actual.dia === hoy ? "Hoy" : diaSemana(actual.dia)}</b>
        <span>{num(actual.ventas)} venta{actual.ventas === 1 ? "" : "s"} · {num(actual.unidades)} pendrive{actual.unidades === 1 ? "" : "s"}</span>
        <span>vendido {gs(actual.monto)}</span>
        <span className="font-semibold text-emerald-700">nos dejaron {gs(actual.util)}</span>
      </div>

      <div className="mt-4 flex h-[250px] items-end gap-[3px]" onMouseLeave={() => setSel(null)}>
        {filas.map((f) => {
          const activo = f.dia === actual.dia;
          return (
            <button key={f.dia} type="button" onMouseEnter={() => setSel(f.dia)} onFocus={() => setSel(f.dia)} onClick={() => setSel(f.dia)}
              aria-label={`${diaSemana(f.dia)}: ${num(f.ventas)} ventas, nos dejaron ${gs(f.util)}`}
              className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
              {f.ventas ? <span className={`mb-0.5 text-[10px] font-semibold tabular-nums ${activo ? "text-emerald-700" : "text-slate-400"}`}>{f.ventas}</span> : null}
              <div className={`w-full max-w-[26px] rounded-t-md transition ${activo ? "" : "opacity-75 group-hover:opacity-100"}`}
                style={{ height: `${(f.util / max) * 88}%`, minHeight: f.util ? 3 : 0, backgroundColor: VERDE, outline: activo && f.util ? `2px solid ${VERDE}` : undefined, outlineOffset: 1 }} />
            </button>
          );
        })}
      </div>
      <EjeDias dias={filas.map((f) => f.dia)} hoy={hoy} />
      {mejor.util > 0 ? (
        <p className="mt-3 text-xs text-slate-500">🏆 Mejor día: <b className="text-slate-700">{diaSemana(mejor.dia)}</b>, {num(mejor.ventas)} ventas y nos dejaron <b className="text-emerald-700">{gs(mejor.util)}</b>.</p>
      ) : null}
    </div>
  );
}

function EjeDias({ dias, hoy, oscuro }: { dias: string[]; hoy: string; oscuro?: boolean }) {
  return (
    <div className={`mt-1.5 flex gap-[3px] text-center text-[10px] ${oscuro ? "text-slate-500" : "text-slate-400"}`}>
      {dias.map((d, i) => (
        <span key={d} className={`min-w-0 flex-1 ${d === hoy ? `font-bold ${oscuro ? "text-white" : "text-slate-700"}` : ""}`}>
          {i % 2 === 0 || d === hoy ? Number(d.slice(8)) : ""}
        </span>
      ))}
    </div>
  );
}

const corto = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString("es-PY", { maximumFractionDigits: 1 })} M` : n >= 1000 ? `${Math.round(n / 1000)} k` : String(Math.round(n)));

/**
 * Costo del bot por día, en líneas rectas (en punta): lo que nos cuesta y lo que le cobraríamos a un
 * cliente (costo + recargo). Arriba el precio por mensaje; abajo los totales del mes.
 */
function CostoBot({ dias, hoy, costoMsg, recargo, mesMensajes, proyeccion }: {
  dias: DiaBot[]; hoy: string; costoMsg: number; recargo: number; mesMensajes: number; proyeccion: number;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const precio = costoMsg * (1 + recargo);
  const W = 560, H = 200, PT = 12, PB = 8, PL = 4, PR = 4;
  const n = dias.length;
  const max = Math.max(1, ...dias.map((d) => d.mensajes * precio)) * 1.1;
  // Cada día en el centro de su franja: coincide con los números del eje de abajo.
  const x = (i: number) => PL + ((i + 0.5) * (W - PL - PR)) / n;
  const y = (v: number) => PT + (H - PT - PB) * (1 - v / max);
  const linea = (f: (d: DiaBot) => number) => dias.map((d, i) => `${x(i).toFixed(1)},${y(f(d)).toFixed(1)}`).join(" ");
  const iSel = dias.findIndex((d) => d.dia === (sel ?? hoy));
  const actual = dias[iSel >= 0 ? iSel : n - 1];
  const ticks = [max / 1.1, max / 2.2];
  const pct = Math.round(recargo * 100);
  return (
    <div className="flex min-w-0 flex-col rounded-2xl bg-slate-900 p-4 text-white sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-300"><Sparkles className="h-3.5 w-3.5" /> Costo del bot</p>
          <p className="mt-1 text-xs text-slate-400">Lo que gastamos y lo que cobraríamos a un cliente (+{pct} %)</p>
        </div>
        <div className="text-right">
          <p className="text-2xl font-bold tabular-nums">{gs(precio)} <span className="text-xs font-normal text-slate-400">por mensaje</span></p>
          <p className="text-[11px] text-slate-400">a nosotros nos cuesta {gs(costoMsg)}</p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-xl bg-white/5 px-3 py-2 text-xs text-slate-300">
        <b className="text-white">{actual.dia === hoy ? "Hoy" : diaSemana(actual.dia)}</b>
        <span>{num(actual.mensajes)} mensajes</span>
        <span style={{ color: NARANJA }}>gastamos {gs(actual.mensajes * costoMsg)}</span>
        <span className="text-emerald-300">cobraríamos {gs(actual.mensajes * precio)}</span>
      </div>

      <div className="relative mt-3" onMouseLeave={() => setSel(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-[190px] w-full" preserveAspectRatio="none" role="img" aria-label="Costo del bot por día: lo que gastamos y lo que cobraríamos">
          {ticks.map((v) => <line key={v} x1={0} x2={W} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,.08)" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />)}
          <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="rgba(255,255,255,.15)" vectorEffect="non-scaling-stroke" />
          {iSel >= 0 ? <line x1={x(iSel)} x2={x(iSel)} y1={PT} y2={y(0)} stroke="rgba(255,255,255,.25)" vectorEffect="non-scaling-stroke" /> : null}
          <polyline points={`${x(0)},${y(0)} ${linea((d) => d.mensajes * precio)} ${x(n - 1)},${y(0)}`} fill="#34d399" fillOpacity={0.1} stroke="none" />
          <polyline points={linea((d) => d.mensajes * precio)} fill="none" stroke="#34d399" strokeWidth={2.25} strokeLinejoin="miter" vectorEffect="non-scaling-stroke" />
          <polyline points={linea((d) => d.mensajes * costoMsg)} fill="none" stroke={NARANJA} strokeWidth={2.25} strokeLinejoin="miter" vectorEffect="non-scaling-stroke" />
        </svg>
        {/* Puntos (en HTML para que no se deformen) y zonas para pasar el mouse */}
        <div className="pointer-events-none absolute inset-0">
          {dias.map((d, i) => d.mensajes ? (
            <span key={d.dia}>
              <span className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-slate-900" style={{ left: `${(x(i) / W) * 100}%`, top: `${(y(d.mensajes * precio) / H) * 100}%`, backgroundColor: "#34d399" }} />
              <span className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-slate-900" style={{ left: `${(x(i) / W) * 100}%`, top: `${(y(d.mensajes * costoMsg) / H) * 100}%`, backgroundColor: NARANJA }} />
            </span>
          ) : null)}
          {ticks.map((v) => <span key={v} className="absolute left-0 -translate-y-full pb-0.5 text-[10px] text-slate-500" style={{ top: `${(y(v) / H) * 100}%` }}>{corto(v)}</span>)}
        </div>
        <div className="absolute inset-0 flex">
          {dias.map((d) => <button key={d.dia} type="button" aria-label={`${diaSemana(d.dia)}: gastamos ${gs(d.mensajes * costoMsg)}`} className="h-full flex-1" onMouseEnter={() => setSel(d.dia)} onFocus={() => setSel(d.dia)} onClick={() => setSel(d.dia)} />)}
        </div>
      </div>
      <EjeDias dias={dias.map((d) => d.dia)} hoy={hoy} oscuro />
      <div className="mt-2 flex items-center gap-4 text-xs text-slate-400">
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded" style={{ backgroundColor: NARANJA }} /> Gastamos</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-emerald-400" /> Cobraríamos (+{pct} %)</span>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/10 pt-4 text-center">
        <div><p className="text-[11px] text-slate-400">Gastamos este mes</p><p className="text-sm font-bold tabular-nums" style={{ color: NARANJA }}>{gs(mesMensajes * costoMsg)}</p></div>
        <div><p className="text-[11px] text-slate-400">Cobraríamos</p><p className="text-sm font-bold tabular-nums text-emerald-300">{gs(mesMensajes * precio)}</p></div>
        <div><p className="text-[11px] text-slate-400">Ganaríamos</p><p className="text-sm font-bold tabular-nums text-white">{gs(mesMensajes * costoMsg * recargo)}</p></div>
      </div>
      <p className="mt-2 text-center text-[11px] text-slate-500">Un mes entero así: cobraríamos {gs(proyeccion * precio)} ({num(Math.round(proyeccion))} mensajes)</p>
    </div>
  );
}
