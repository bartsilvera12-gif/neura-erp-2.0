"use client";

/**
 * Inicio › Ventas del bot de WhatsApp (clienteConfig.panelBot + bot vendedor activo + permiso de reportes financieros).
 *   · Ventas pagadas de hoy y del mes (contra el mes pasado a la misma altura).
 *   · Utilidad = unidades vendidas × utilidad por unidad (supuesto del cliente).
 *   · Gasto del bot = mensajes que mandó el bot × costo estimado por mensaje (no es la factura de Anthropic).
 *   · Ganancia real = utilidad − gasto del bot.
 *   · Vendido a un cliente: el mismo gasto con el recargo (ej. +30 %), y lo que nos queda de ese recargo.
 */
import { useMemo } from "react";
import { Bot } from "lucide-react";
import { clienteConfig } from "@/cliente.config";
import { GrillaKpis } from "@/components/EncabezadoPagina";
import { Columnas, Leyenda } from "@/components/graficos/Graficos";
import { diaSemana, gs, num } from "@/components/graficos/formato";
import { Kpi, Tarjeta, useReporte } from "@/modules/reportes/ui";
import type { PanelBot as Datos } from "@/lib/bot-vendedor/panel";

const C_GANANCIA = "#059669";
const C_GASTO = "#eb6834";

export function PanelBot() {
  const { data } = useReporte<{ panel: Datos | null }>("/api/dashboard/bot");
  return <PanelBotVista cfg={clienteConfig.panelBot!} cargado={!!data} p={data?.panel ?? null} />;
}

export function PanelBotVista({ cfg, cargado, p }: { cfg: NonNullable<typeof clienteConfig.panelBot>; cargado: boolean; p: Datos | null }) {
  const utilidadU = cfg.utilidadPorUnidad;
  const costoMsg = cfg.costoPorMensaje ?? 130;
  const recargo = cfg.recargoCliente ?? 0.3;

  const t = useMemo(() => {
    if (!p) return null;
    const suma = (k: "ventas" | "unidades" | "monto" | "mensajes") => p.dias.reduce((a, d) => a + d[k], 0);
    const hoy = p.dias.find((d) => d.dia === p.hoy) ?? { ventas: 0, unidades: 0, monto: 0, mensajes: 0 };
    const mes = { ventas: suma("ventas"), unidades: suma("unidades"), monto: suma("monto"), mensajes: suma("mensajes") };
    const [y, m] = p.hoy.split("-").map(Number);
    const diasMes = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const conBot = p.dias.filter((d) => d.mensajes > 0).length;
    return {
      hoy, mes, diasMes, conBot,
      utilidadHoy: hoy.unidades * utilidadU, gastoHoy: hoy.mensajes * costoMsg,
      utilidadMes: mes.unidades * utilidadU, gastoMes: mes.mensajes * costoMsg,
      utilidadAnt: p.mes_anterior.unidades * utilidadU - p.mes_anterior.mensajes * costoMsg,
    };
  }, [p, utilidadU, costoMsg]);

  if (cargado && !p) return null; // bot apagado: no hay panel
  if (!p || !t) return <div className="h-[260px] animate-pulse rounded-2xl border border-slate-200 bg-white" />;

  const ganHoy = t.utilidadHoy - t.gastoHoy;
  const ganMes = t.utilidadMes - t.gastoMes;
  const precioMsg = costoMsg * (1 + recargo);
  const promedioDia = t.conBot ? t.mes.mensajes / t.conBot : 0;
  const datos = p.dias.map((d) => {
    const gasto = d.mensajes * costoMsg;
    const util = d.unidades * utilidadU;
    return {
      x: d.dia,
      valores: [Math.max(util - gasto, 0), Math.min(gasto, util)],
      nota: `${num(d.ventas)} venta${d.ventas === 1 ? "" : "s"} · ${num(d.mensajes)} mensajes del bot · ganancia real ${gs(util - gasto)}${d.dia === p.hoy ? " · hoy, en curso" : ""}`,
    };
  });

  return (
    <Tarjeta
      titulo={<span className="inline-flex items-center gap-2"><Bot className="h-4 w-4 text-[var(--brand)]" /> Ventas del bot de WhatsApp</span>}
      sub={`Este mes · utilidad de ${gs(utilidadU)} por pendrive · el bot cuesta unos ${gs(costoMsg)} por mensaje`}
    >
      <GrillaKpis columnas={5}>
        <Kpi acento label="Ventas de hoy" valor={`${num(t.hoy.ventas)} venta${t.hoy.ventas === 1 ? "" : "s"}`}
          hint={`${num(t.hoy.unidades)} pendrive${t.hoy.unidades === 1 ? "" : "s"} · ${gs(t.hoy.monto)}`} href="/caja/pedidos-whatsapp" />
        <Kpi label="Ventas del mes" valor={`${num(t.mes.ventas)} ventas`}
          delta={p.mes_anterior.ventas ? { actual: t.mes.ventas, anterior: p.mes_anterior.ventas, texto: "vs. mes pasado" } : null}
          hint={`${num(t.mes.unidades)} pendrives · ${gs(t.mes.monto)}`} />
        <Kpi label="Utilidad del mes" valor={gs(t.utilidadMes)} hint={`${num(t.mes.unidades)} pendrives × ${gs(utilidadU)}`} />
        <Kpi label="Gasto del bot" valor={gs(t.gastoMes)} tono="alerta" hint={`${num(t.mes.mensajes)} mensajes · hoy ${gs(t.gastoHoy)}`} />
        <div className="col-span-2 min-w-0 sm:col-span-1 [&>*]:h-full">
          <Kpi label="Ganancia real del mes" valor={gs(ganMes)} tono={ganMes < 0 ? "malo" : "bueno"}
            delta={t.utilidadAnt > 0 ? { actual: ganMes, anterior: t.utilidadAnt, texto: "vs. mes pasado" } : null}
            hint={`utilidad − bot · hoy ${gs(ganHoy)}`} />
        </div>
      </GrillaKpis>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-600">Utilidad por día: lo que queda y lo que se lleva el bot</p>
            <Leyenda items={[{ color: C_GANANCIA, label: "Ganancia real" }, { color: C_GASTO, label: "Gasto del bot" }]} />
          </div>
          <Columnas datos={datos} series={[{ label: "Ganancia real", color: C_GANANCIA }, { label: "Gasto del bot", color: C_GASTO }]}
            ariaLabel="Ganancia real y gasto del bot por día del mes" etiquetaX={(x) => String(Number(x.slice(8, 10)))}
            tituloTooltip={(x) => diaSemana(x)} resaltar={p.hoy} alto={270} />
        </div>

        <div className="rounded-2xl border border-[var(--brand-100)] bg-[var(--brand-50)] p-4">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[var(--brand)]">Si vendemos el bot a un cliente</p>
          <p className="mt-1 text-xs text-slate-500">Nuestro costo + {Math.round(recargo * 100)} %, con el uso de este mes</p>
          <dl className="mt-3 space-y-2 text-sm">
            <Fila label="Por mensaje" valor={gs(precioMsg)} nota={`costo ${gs(costoMsg)}`} />
            <Fila label="Hoy" valor={gs(t.hoy.mensajes * precioMsg)} nota={`${num(t.hoy.mensajes)} mensajes`} />
            <Fila label="Este mes" valor={gs(t.mes.mensajes * precioMsg)} nota={`${num(t.mes.mensajes)} mensajes`} />
            <Fila label="Mes completo (proyección)" valor={gs(promedioDia * t.diasMes * precioMsg)} nota={`${num(Math.round(promedioDia))} mensajes por día con bot`} />
          </dl>
          <div className="mt-3 rounded-xl bg-white px-3 py-2.5">
            <p className="text-[11px] text-slate-500">Nos queda de ese {Math.round(recargo * 100)} % este mes</p>
            <p className="text-lg font-semibold tabular-nums text-emerald-700">{gs(t.mes.mensajes * costoMsg * recargo)}</p>
          </div>
        </div>
      </div>
    </Tarjeta>
  );
}

function Fila({ label, valor, nota }: { label: string; valor: string; nota: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="min-w-0 text-slate-600">{label}<span className="block text-[11px] text-slate-400">{nota}</span></dt>
      <dd className="shrink-0 font-semibold tabular-nums text-slate-900">{valor}</dd>
    </div>
  );
}
