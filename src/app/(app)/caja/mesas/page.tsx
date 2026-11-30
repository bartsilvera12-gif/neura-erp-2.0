"use client";

/**
 * /caja/mesas — Caja › Pedidos de mesas (receta 68). "Atender pedidos de mesas".
 *   · "Cargar pedido" (receta 179): el mozo carga el pedido que le dictan en la mesa, sin QR.
 *   · Cola en tiempo casi real (cada 4 s), el más viejo primero: de dónde viene (mesa · zona ·
 *     sucursal), hace cuánto, ítems, notas y nombre. Aceptar / Rechazar (con motivo, lo ve el
 *     cliente). Aviso sonoro y contador en la pestaña cuando llega uno nuevo.
 *   · En curso: los aceptados con su avance POR ESTACIÓN (receta 70: Plancha listo · Pizzería en
 *     preparación…); cada parte lista se entrega por separado ("Entregar" / "Entregar todo lo listo").
 *   · Cuentas abiertas por mesa con el total acumulado: "Enviar a caja" (receta 69: la cobra la
 *     caja desde Nueva venta › Mesas por cobrar; "Volver a abrir" si se envió por error) o
 *     Liberar (si todo se rechazó). El cobro ya no se hace acá: un solo camino, por la caja.
 * Escritorio: cola y cuentas lado a lado. Celular/tablet: pestañas.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BellRing, Check, CheckCircle2, ChefHat, Loader2, Plus, Receipt, RotateCcw, Send, Users, Volume2, VolumeX, X } from "lucide-react";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { apiFetch } from "@/lib/api/client-fetch";
import { invalidar } from "@/lib/api/cache-cliente";
import { tienePermiso, useFuncion, useUsuario } from "@/lib/sesion/ContextoUsuario";
import { useEsEscritorio } from "@/lib/ui/responsive";
import { clienteConfig } from "@/cliente.config";
import { BOTON_PRIMARIO, BOTON_SECUNDARIO, PedirMotivo, Pestanas } from "@/modules/inventario/ui";
import { useTablero } from "@/modules/mesas/useTablero";
import { ModsDetalle } from "@/modules/mesas/ModsDetalle";
import {
  cant, ESTADOS_COMANDA, ESTADOS_PEDIDO, gs, haceCuanto, horaCorta, nombreEstacion, origenPedido, pitido, URL_TABLERO,
  type Comanda, type CuentaMesa, type PedidoMesa,
} from "@/modules/mesas/tipos";

const COLOR = clienteConfig.color;
const CLAVE_SONIDO = "neura.mesas.sonido";

export default function PedidosMesasPage() {
  const me = useUsuario();
  const puedeAtender = tienePermiso(me, "pedidos_mesas");
  // Sin "Cocina y estaciones" nadie marca las comandas como listas: la caja entrega directo.
  const conCocina = useFuncion("cocina");
  const mesasActiva = useFuncion("mesas");
  const [sonido, setSonido] = useState(true);
  useEffect(() => { try { setSonido(localStorage.getItem(CLAVE_SONIDO) !== "0"); } catch { /* sin storage */ } }, []);
  const sonidoRef = useRef(sonido);
  sonidoRef.current = sonido;
  const [llegaron, setLlegaron] = useState(0);
  const { datos, error, recargar, ahora } = useTablero(4000, (n) => {
    setLlegaron((x) => x + n.length);
    if (sonidoRef.current) pitido();
  }, "nuevo", mesasActiva);
  const [, tic] = useState(0);
  useEffect(() => { const id = setInterval(() => tic((x) => x + 1), 30_000); return () => clearInterval(id); }, []);

  const nuevos = useMemo(() => (datos?.pedidos ?? []).filter((p) => p.estado === "nuevo"), [datos]);
  const enCurso = useMemo(() => (datos?.pedidos ?? []).filter((p) => ["aceptado", "en_preparacion", "listo"].includes(p.estado)), [datos]);
  const cerrados = useMemo(() => (datos?.pedidos ?? []).filter((p) => p.estado === "entregado" || p.estado === "rechazado").slice(-8).reverse(), [datos]);
  // Receta 88: las mesas que pidieron la cuenta desde el QR van primero.
  const cuentas = useMemo(() => {
    const l = datos?.cuentas ?? [];
    const pide = (c: CuentaMesa) => (c.estado !== "en_caja" && c.solicitada_at ? 0 : 1);
    return [...l].sort((a, b) => pide(a) - pide(b));
  }, [datos]);
  const piden = useMemo(() => cuentas.filter((c) => c.estado !== "en_caja" && c.solicitada_at), [cuentas]);
  // Aviso (pitido + cartel) cuando una mesa pide la cuenta; la primera carga no avisa.
  const vistasSolicitud = useRef<Set<string> | null>(null);
  const [pidieron, setPidieron] = useState<string[]>([]);
  useEffect(() => {
    if (!datos) return;
    const claves = piden.map((c) => `${c.id}|${c.solicitada_at}`);
    if (vistasSolicitud.current === null) { vistasSolicitud.current = new Set(claves); return; }
    const nuevas = piden.filter((c) => !vistasSolicitud.current!.has(`${c.id}|${c.solicitada_at}`));
    vistasSolicitud.current = new Set(claves);
    if (nuevas.length) {
      setPidieron((x) => [...new Set([...x, ...nuevas.map((c) => c.mesa.nombre)])]);
      if (sonidoRef.current) pitido();
    }
  }, [datos, piden]);
  useEffect(() => { if (!piden.length) setPidieron([]); }, [piden.length]);
  const variasSucursales = new Set([...(datos?.pedidos ?? []).map((p) => p.sucursal.id), ...cuentas.map((c) => c.sucursal.id)]).size > 1;

  // Contador en el título de la pestaña: pedidos sin atender + mesas que pidieron la cuenta.
  useEffect(() => {
    const base = "Pedidos de mesas";
    const n = nuevos.length + piden.length;
    document.title = n ? `(${n}) ${base}` : base;
    return () => { document.title = clienteConfig.nombre; };
    // `datos`: se reaplica en cada actualización (Next pone el título de la ruta después de montar).
  }, [nuevos.length, piden.length, datos]);
  useEffect(() => { if (!nuevos.length) setLlegaron(0); }, [nuevos.length]);

  const escritorio = useEsEscritorio();
  const [tab, setTab] = useState<"cola" | "cuentas">("cola");
  const [rechazar, setRechazar] = useState<PedidoMesa | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);

  // Receta 70: entregar UNA parte lista (la comanda de una estación).
  const entregarParte = useCallback(async (p: PedidoMesa, k: Comanda) => {
    setOcupado(k.id);
    setAviso(null);
    try {
      await apiFetch(`/api/mesas/comandas/${k.id}`, { method: "POST", body: JSON.stringify({ accion: "entregar" }) });
      invalidar(URL_TABLERO);
      await recargar();
    } catch (e) {
      setAviso({ tipo: "error", texto: `${p.mesa.nombre} · ${k.estacion_nombre}: ${(e as Error).message}` });
    } finally {
      setOcupado(null);
    }
  }, [recargar]);

  // Sin cocina: "Marcar entregado" lleva cada parte (o el pedido) a lista y la entrega.
  const entregarDirecto = useCallback(async (p: PedidoMesa) => {
    setOcupado(p.id);
    setAviso(null);
    try {
      const comandas = (p.comandas ?? []).filter((k) => k.estado !== "entregado");
      if (comandas.length) {
        for (const k of comandas) {
          if (k.estado !== "listo") await apiFetch(`/api/mesas/comandas/${k.id}`, { method: "POST", body: JSON.stringify({ accion: "listo" }) });
          await apiFetch(`/api/mesas/comandas/${k.id}`, { method: "POST", body: JSON.stringify({ accion: "entregar" }) });
        }
      } else {
        if (p.estado !== "listo") await apiFetch(`/api/mesas/pedidos/${p.id}`, { method: "POST", body: JSON.stringify({ accion: "listo", motivo: null }) });
        await apiFetch(`/api/mesas/pedidos/${p.id}`, { method: "POST", body: JSON.stringify({ accion: "entregar", motivo: null }) });
      }
    } catch (e) {
      setAviso({ tipo: "error", texto: `${p.mesa.nombre} · #${p.numero}: ${(e as Error).message}` });
    } finally {
      invalidar(URL_TABLERO);
      await recargar();
      setOcupado(null);
    }
  }, [recargar]);

  const accion = useCallback(async (p: PedidoMesa, a: "aceptar" | "rechazar" | "entregar" | "entregar_listos", motivo?: string) => {
    setOcupado(p.id);
    setAviso(null);
    try {
      await apiFetch(`/api/mesas/pedidos/${p.id}`, { method: "POST", body: JSON.stringify({ accion: a, motivo: motivo ?? null }) });
      invalidar(URL_TABLERO);
      await recargar();
    } catch (e) {
      setAviso({ tipo: "error", texto: (e as Error).message });
      if (a === "rechazar") throw e;
    } finally {
      setOcupado(null);
    }
  }, [recargar]);

  async function accionCuenta(c: CuentaMesa, a: "liberar" | "enviar_caja" | "reabrir") {
    setOcupado(c.id);
    setAviso(null);
    try {
      await apiFetch(`/api/mesas/cuentas/${c.id}`, { method: "POST", body: JSON.stringify({ accion: a }) });
      invalidar(URL_TABLERO);
      await recargar();
      setAviso({
        tipo: "ok",
        texto: a === "liberar" ? `${c.mesa.nombre} quedó libre.`
          : a === "enviar_caja" ? `Cuenta de ${c.mesa.nombre} enviada a caja (${gs(c.total)}): la cobran desde Nueva venta.`
            : `La cuenta de ${c.mesa.nombre} volvió a quedar abierta.`,
      });
    } catch (e) {
      setAviso({ tipo: "error", texto: (e as Error).message });
    } finally {
      setOcupado(null);
    }
  }

  const cambiarSonido = () => {
    const v = !sonido;
    setSonido(v);
    try { localStorage.setItem(CLAVE_SONIDO, v ? "1" : "0"); } catch { /* sin storage */ }
    if (v) pitido();
  };

  const cola = (
    <section className="space-y-4">
      <div>
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-800">
          <BellRing className="h-4 w-4 text-amber-600" aria-hidden /> Nuevos
          {nuevos.length ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">{nuevos.length}</span> : null}
        </h2>
        {!datos ? (
          <Esqueleto />
        ) : nuevos.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center">
            <p className="text-sm text-slate-400">No hay pedidos esperando. Los que llegan por el QR aparecen acá solos.</p>
            {puedeAtender ? (
              <Link href="/caja/mesas/cargar" className={`${BOTON_SECUNDARIO} mt-3 min-h-11 no-underline lg:min-h-0`}>
                <Plus className="h-4 w-4" aria-hidden /> Cargar un pedido de mesa
              </Link>
            ) : null}
          </div>
        ) : (
          <ul className="space-y-3">
            {nuevos.map((p) => (
              <TarjetaPedido key={p.id} p={p} ahora={ahora()} conSucursal={variasSucursales} resaltar>
                {puedeAtender ? (
                  <div className="flex gap-2">
                    <button type="button" disabled={ocupado === p.id} onClick={() => setRechazar(p)} className={`${BOTON_SECUNDARIO} min-h-11 flex-1 lg:min-h-0`}>
                      <X className="h-4 w-4" aria-hidden /> Rechazar
                    </button>
                    <button type="button" disabled={ocupado === p.id} onClick={() => void accion(p, "aceptar")} className={`${BOTON_PRIMARIO} min-h-11 flex-[2] lg:min-h-0`} style={{ backgroundColor: COLOR }}>
                      {ocupado === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" aria-hidden />} Aceptar
                    </button>
                  </div>
                ) : null}
              </TarjetaPedido>
            ))}
          </ul>
        )}
      </div>

      {enCurso.length ? (
        <div>
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-800"><ChefHat className="h-4 w-4 text-violet-600" aria-hidden /> En curso</h2>
          <ul className="space-y-2">
            {enCurso.map((p) => (
              <TarjetaPedido key={p.id} p={p} ahora={ahora()} conSucursal={variasSucursales} compacta>
                {!conCocina ? (
                  <button type="button" disabled={ocupado === p.id} onClick={() => void entregarDirecto(p)} className={`${BOTON_SECUNDARIO} min-h-11 w-full lg:min-h-0`}>
                    {ocupado === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" aria-hidden />} Marcar entregado
                  </button>
                ) : p.comandas?.length ? (
                  <AvanceEstaciones p={p} ocupado={ocupado} onEntregar={(k) => void entregarParte(p, k)} onEntregarListos={() => void accion(p, "entregar_listos")} />
                ) : p.estado === "listo" ? (
                  <button type="button" disabled={ocupado === p.id} onClick={() => void accion(p, "entregar")} className={`${BOTON_SECUNDARIO} min-h-10 w-full lg:min-h-0`}>
                    <CheckCircle2 className="h-4 w-4" aria-hidden /> Marcar entregado
                  </button>
                ) : null}
              </TarjetaPedido>
            ))}
          </ul>
        </div>
      ) : null}

      {cerrados.length ? (
        <div>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Última hora</h2>
          <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
            {cerrados.map((p) => (
              <li key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="w-12 shrink-0 font-mono text-xs text-slate-400">#{p.numero}</span>
                <span className="min-w-0 flex-1 truncate text-slate-700">{origenPedido(p, variasSucursales)}{p.motivo_rechazo ? <span className="text-slate-400"> · {p.motivo_rechazo}</span> : null}</span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${ESTADOS_PEDIDO[p.estado].clase}`}>{ESTADOS_PEDIDO[p.estado].texto}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );

  const listaCuentas = (
    <section>
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-800"><Receipt className="h-4 w-4 text-slate-500" aria-hidden /> Cuentas abiertas</h2>
      {!datos ? (
        <Esqueleto />
      ) : cuentas.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-400">No hay mesas con cuenta abierta.</p>
      ) : (
        // Mismo diseño que las tarjetas de pedido (TarjetaPedido): encabezado, detalle por línea y pie con la acción.
        <ul className="space-y-3">
          {cuentas.map((c) => {
            const enCaja = c.estado === "en_caja";
            const lugar = [c.mesa.zona, variasSucursales ? c.sucursal.nombre : null].filter(Boolean).join(" · ");
            // Receta 88: la mesa pidió la cuenta desde el QR y todavía no se envió a caja.
            const pidio = !enCaja && !!c.solicitada_at;
            return (
              <li key={c.id} className={`rounded-2xl border bg-white shadow-sm ${pidio ? "border-emerald-400 ring-2 ring-emerald-200" : enCaja ? "border-sky-300" : "border-slate-200"}`}>
                {pidio ? (
                  <p className="flex items-center gap-2 rounded-t-2xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-800" role="status">
                    <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden>
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75 motion-reduce:hidden" />
                      <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
                    </span>
                    <span className="min-w-0 flex-1">Pidió la cuenta · {haceCuanto(c.solicitada_at!, ahora())}</span>
                    <span className="shrink-0 text-xs font-medium text-emerald-700">Enviala a caja</span>
                  </p>
                ) : null}
                <div className="flex items-start gap-3 px-4 pt-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-bold text-slate-900">{c.mesa.nombre}{lugar ? ` · ${lugar}` : ""}</p>
                    <p className="text-xs text-slate-500">
                      abierta {horaCorta(c.abierta_at)} · {c.pedidos} pedido{c.pedidos === 1 ? "" : "s"}
                      {enCaja && c.en_caja_at ? <> · en caja desde {horaCorta(c.en_caja_at)}</> : null}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${enCaja ? "bg-sky-100 text-sky-800" : "bg-amber-100 text-amber-800"}`}>
                      {enCaja ? "En caja · esperando cobro" : "Abierta"}
                    </span>
                    <p className="mt-1 text-sm font-bold tabular-nums text-slate-900">{gs(c.total)}</p>
                  </div>
                </div>
                {c.items.length ? (
                  <ul className="px-4 pt-2 pb-2.5">
                    {c.items.map((it, i) => (
                      <li key={i} className="flex gap-2 py-0.5 text-sm">
                        <span className="w-8 shrink-0 font-semibold tabular-nums text-slate-900">{cant(it.cantidad)}×</span>
                        <span className="min-w-0 flex-1 text-slate-800">
                          {it.nombre}
                          {it.modificadores_texto ? <span className="block text-xs text-slate-500">{it.modificadores_texto}</span> : null}
                        </span>
                        <span className="shrink-0 tabular-nums text-slate-500">{gs(it.total)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="px-4 pt-2 pb-2.5 text-sm text-slate-400">Sin pedidos aceptados</p>
                )}
                {c.division ? (
                  <div className="mx-4 mb-2.5 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2 text-xs">
                    <p className="flex items-center gap-1.5 font-semibold text-slate-700"><Users className="h-3.5 w-3.5" aria-hidden /> Separada {c.division.modo === "iguales" ? "en partes iguales" : "por productos"} (desde el QR)</p>
                    <ul className="mt-1 space-y-0.5">
                      {c.division.partes.map((x) => (
                        <li key={x.id} className="flex items-center gap-2">
                          <span className={`min-w-0 flex-1 truncate ${x.cobrada ? "text-slate-400 line-through" : "text-slate-700"}`}>{x.nombre}</span>
                          {x.facturacion ? <span className="max-w-[45%] truncate text-sky-700" title={`${x.facturacion.razon_social} · RUC ${x.facturacion.ruc}`}>Factura · RUC {x.facturacion.ruc}</span> : null}
                          {x.cobrada ? <span className="font-semibold text-emerald-700">Pagada</span> : null}
                          <span className="shrink-0 font-semibold tabular-nums text-slate-800">{gs(x.total)}</span>
                        </li>
                      ))}
                      {c.division.resto ? (
                        <li className="flex items-center gap-2 text-amber-800">
                          <span className="min-w-0 flex-1">Sin asignar (se cobra aparte)</span>
                          <span className="shrink-0 font-semibold tabular-nums">{gs(c.division.resto.total)}</span>
                        </li>
                      ) : null}
                    </ul>
                  </div>
                ) : null}
                {c.facturacion ? (
                  <p className="mx-4 mb-2.5 truncate rounded-lg bg-sky-50 px-2.5 py-1.5 text-xs text-sky-900">
                    Factura propuesta: <b>{c.facturacion.razon_social}</b> · RUC {c.facturacion.ruc}{c.facturacion.cliente ? "" : " (cliente nuevo)"}
                  </p>
                ) : null}
                {c.pendientes ? (
                  <p className="mx-4 mb-2.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800">
                    {c.pendientes} pedido{c.pendientes === 1 ? "" : "s"} sin atender: aceptá o rechazá {enCaja ? "para que la caja pueda cobrar." : "antes de enviar la cuenta a caja."}
                  </p>
                ) : null}
                {puedeAtender ? (
                  <div className="flex flex-wrap gap-2 border-t border-slate-100 px-4 py-2.5">
                    {c.total <= 0 && !c.pendientes && !enCaja ? (
                      <button type="button" disabled={ocupado === c.id} onClick={() => void accionCuenta(c, "liberar")} className={`${BOTON_SECUNDARIO} min-h-11 flex-1 lg:min-h-0`}>Liberar mesa</button>
                    ) : enCaja ? (
                      <button type="button" disabled={ocupado === c.id} onClick={() => void accionCuenta(c, "reabrir")}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-800 lg:min-h-8">
                        {ocupado === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" aria-hidden />} Volver a abrir
                      </button>
                    ) : (
                      <button type="button" disabled={ocupado === c.id || c.pendientes > 0 || c.total <= 0} onClick={() => void accionCuenta(c, "enviar_caja")}
                        className={`${BOTON_PRIMARIO} min-h-11 flex-1 lg:min-h-0`} style={{ backgroundColor: COLOR }}>
                        {ocupado === c.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" aria-hidden />} Enviar a caja
                      </button>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  return (
    <div className="space-y-5 pb-10">
      <EncabezadoPagina
        volver={{ href: "/caja/panel", label: "Caja" }}
        kicker="Caja"
        titulo="Pedidos de mesas"
        subtitulo="Los pedidos que llegan por el QR de cada mesa y los que cargás vos desde “Cargar pedido”. Aceptalos para que pasen a la cocina y, cuando la mesa pida la cuenta, enviala a caja."
        acciones={
          <div className="flex items-center gap-2">
            {/* Receta 179: el mozo carga el pedido que le dictan en la mesa (sin QR). */}
            {puedeAtender ? (
              <Link href="/caja/mesas/cargar" className={`${BOTON_PRIMARIO} min-h-11 no-underline lg:min-h-0`} style={{ backgroundColor: COLOR }}>
                <Plus className="h-4 w-4" aria-hidden /> Cargar pedido
              </Link>
            ) : null}
            <button type="button" onClick={cambiarSonido} className={`${BOTON_SECUNDARIO} min-h-11 lg:min-h-0`} aria-pressed={sonido} title={sonido ? "Silenciar el aviso" : "Activar el aviso sonoro"}>
              {sonido ? <Volume2 className="h-4 w-4" aria-hidden /> : <VolumeX className="h-4 w-4" aria-hidden />}
              <span className="max-sm:hidden">{sonido ? "Sonido" : "Silencio"}</span>
            </button>
            {conCocina && tienePermiso(me, "cocina") ? <Link href="/caja/cocina" className={`${BOTON_SECUNDARIO} min-h-11 no-underline lg:min-h-0`}><ChefHat className="h-4 w-4" aria-hidden /> Cocina</Link> : null}
          </div>
        }
      />

      {llegaron > 0 && nuevos.length > 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">
          <BellRing className="h-4 w-4 shrink-0" aria-hidden />
          <span className="flex-1">{llegaron === 1 ? "Llegó un pedido nuevo." : `Llegaron ${llegaron} pedidos nuevos.`}</span>
          <button type="button" onClick={() => setLlegaron(0)} aria-label="Cerrar aviso" className="-my-1.5 -mr-1.5 grid h-10 w-10 shrink-0 place-items-center rounded-lg hover:bg-black/5"><X className="h-4 w-4" /></button>
        </div>
      ) : null}
      {pidieron.length > 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">
          <Receipt className="h-4 w-4 shrink-0" aria-hidden />
          <span className="flex-1">{pidieron.length === 1 ? `${pidieron[0]} pidió la cuenta.` : `Pidieron la cuenta: ${pidieron.join(", ")}.`} Revisala en Cuentas abiertas y enviala a caja.</span>
          {!escritorio && tab !== "cuentas" ? <button type="button" onClick={() => setTab("cuentas")} className="min-h-11 shrink-0 rounded-lg px-2 font-semibold underline underline-offset-2">Ver</button> : null}
          <button type="button" onClick={() => setPidieron([])} aria-label="Cerrar aviso" className="-my-1.5 -mr-1.5 grid h-10 w-10 shrink-0 place-items-center rounded-lg hover:bg-black/5"><X className="h-4 w-4" /></button>
        </div>
      ) : null}
      {aviso ? (
        <p className={`rounded-xl px-3 py-2 text-sm ${aviso.tipo === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`} role={aviso.tipo === "error" ? "alert" : "status"}>{aviso.texto}</p>
      ) : null}
      {error && !datos ? <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}

      {escritorio ? (
        <div className="grid grid-cols-2 gap-6">
          {cola}
          {listaCuentas}
        </div>
      ) : (
        <>
          <Pestanas valor={tab} onChange={(v) => setTab(v as "cola" | "cuentas")} opciones={[
            { id: "cola", label: "Pedidos", badge: nuevos.length || undefined },
            { id: "cuentas", label: piden.length ? `Cuentas · ${piden.length} pidió` : "Cuentas abiertas", badge: cuentas.length || undefined },
          ]} />
          {tab === "cola" ? cola : listaCuentas}
        </>
      )}

      {rechazar ? (
        <PedirMotivo
          titulo={`Rechazar pedido #${rechazar.numero}`}
          descripcion={<>El cliente de <strong>{origenPedido(rechazar, variasSucursales)}</strong> ve el motivo en su celular.</>}
          confirmar="Rechazar pedido"
          onClose={() => setRechazar(null)}
          onConfirmar={async (m) => { await accion(rechazar, "rechazar", m); setRechazar(null); }}
        />
      ) : null}
    </div>
  );
}

function TarjetaPedido({ p, ahora, conSucursal, resaltar, compacta, children }: {
  p: PedidoMesa; ahora: number; conSucursal: boolean; resaltar?: boolean; compacta?: boolean; children?: React.ReactNode;
}) {
  const e = ESTADOS_PEDIDO[p.estado];
  const minutos = (ahora - Date.parse(p.creado_at)) / 60000;
  return (
    <li className={`rounded-2xl border bg-white shadow-sm ${resaltar ? (minutos > 5 ? "border-rose-300" : "border-amber-300") : "border-slate-200"}`}>
      <div className="flex items-start gap-3 px-4 pt-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-bold text-slate-900">{origenPedido(p, conSucursal)}</p>
          <p className="text-xs text-slate-500">
            <span className="font-mono">#{p.numero}</span> · {horaCorta(p.creado_at)} · <span className={resaltar && minutos > 5 ? "font-semibold text-rose-600" : ""}>{haceCuanto(p.creado_at, ahora)}</span>
            {p.nombre_cliente ? <> · <span className="font-medium text-slate-700">{p.nombre_cliente}</span></> : null}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${e.clase}`}>{e.texto}</span>
          <p className="mt-1 text-sm font-bold tabular-nums text-slate-900">{gs(p.total)}</p>
        </div>
      </div>
      <ul className={`px-4 ${compacta ? "pt-1.5 pb-2" : "pt-2 pb-2.5"}`}>
        {p.items.map((it, i) => (
          <li key={i} className="flex gap-2 py-0.5 text-sm">
            <span className="w-8 shrink-0 font-semibold tabular-nums text-slate-900">{cant(it.cantidad)}×</span>
            <span className="min-w-0 flex-1 text-slate-800">
              {it.nombre}
              <ModsDetalle mods={it.modificadores} texto={it.modificadores_texto} />
              {it.nota ? <span className="block text-xs text-amber-700">“{it.nota}”</span> : null}
            </span>
          </li>
        ))}
      </ul>
      {p.nota ? <p className="mx-4 mb-2.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">Nota: {p.nota}</p> : null}
      {children ? <div className="border-t border-slate-100 px-4 py-2.5">{children}</div> : null}
    </li>
  );
}

/**
 * Receta 70: avance del pedido por estación ("🔥 Plancha: listo · 🍕 Pizzería: en preparación") con
 * "Entregar" en cada parte lista y "Entregar todo lo listo" si hay más de una. Solo lo ve la caja:
 * el cliente en su celular ve el estado general.
 */
function AvanceEstaciones({ p, ocupado, onEntregar, onEntregarListos }: {
  p: PedidoMesa; ocupado: string | null; onEntregar: (k: Comanda) => void; onEntregarListos: () => void;
}) {
  const comandas = p.comandas ?? [];
  const listas = comandas.filter((k) => k.estado === "listo");
  return (
    <div className="space-y-2">
      <ul className="space-y-1.5">
        {comandas.map((k) => (
          <li key={k.id} className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className="min-w-0 flex-1 font-medium text-slate-800">{nombreEstacion(k)}</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${ESTADOS_COMANDA[k.estado].clase}`}>{ESTADOS_COMANDA[k.estado].texto}</span>
            {k.estado === "listo" ? (
              <button type="button" disabled={ocupado === k.id || ocupado === p.id} onClick={() => onEntregar(k)}
                className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50 lg:min-h-8">
                {ocupado === k.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />} Entregar
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {listas.length > 1 ? (
        <button type="button" disabled={ocupado === p.id} onClick={onEntregarListos} className={`${BOTON_SECUNDARIO} min-h-10 w-full lg:min-h-0`}>
          {ocupado === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" aria-hidden />} Entregar todo lo listo ({listas.length})
        </button>
      ) : null}
    </div>
  );
}

function Esqueleto() {
  return <div className="space-y-3" aria-busy="true">{[0, 1].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-slate-200/70" />)}</div>;
}
