"use client";

/**
 * /caja/mesas/cargar — Caja › Pedidos de mesas › "Cargar pedido" (receta 179). El MOZO carga el
 * pedido que le dictan en la mesa, sin depender del QR del cliente.
 *   1. Elegí la mesa (solo las activas de tu sucursal; se ve si ya tiene cuenta abierta y cuánto).
 *   2. Armá el pedido con la misma carta del QR: buscador, categorías desplegables y, en los platos
 *      con modificadores, la misma hoja que usa el cliente (receta 73). Nota por producto, nota
 *      general y nombre de quien pide (opcional).
 *   3. "Enviar a la cocina": el pedido se crea YA ACEPTADO (lo carga quien atiende, no hay nada que
 *      aprobar) y se suma a la cuenta de la mesa. Si el stock no alcanza, el pedido no se pierde:
 *      queda en "Nuevos" en Pedidos de mesas con el motivo.
 * Precios y total los pone el servidor: lo que se ve acá es la vista previa (mismo cálculo).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft, ChefHat, ChevronDown, CheckCircle2, Loader2, Plus, Minus, Receipt, Search, ShoppingBag, Trash2, Users, X,
} from "lucide-react";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { CapaModal } from "@/components/CapaModal";
import { apiFetch } from "@/lib/api/client-fetch";
import { invalidar } from "@/lib/api/cache-cliente";
import { tienePermiso, useFuncion, useUsuario } from "@/lib/sesion/ContextoUsuario";
import { clienteConfig } from "@/cliente.config";
import { BOTON_PRIMARIO, BOTON_SECUNDARIO, INPUT } from "@/modules/inventario/ui";
import { HojaModificadores, type ResultadoMods } from "@/modules/mesas/HojaModificadores";
import { ModsDetalle } from "@/modules/mesas/ModsDetalle";
import { modsParaEnviar, partesSel, tieneMods, type ModsSeleccion } from "@/modules/mesas/modificadores";
import { gs, URL_TABLERO } from "@/modules/mesas/tipos";
import type { MenuMesa, ProductoMenu } from "@/modules/mesas/publico";

const COLOR = clienteConfig.color;

type Menu = Extract<MenuMesa, { activa: true }>;

type MesaMozo = {
  id: string;
  nombre: string;
  zona: string | null;
  sucursal_id: string;
  sucursal_nombre: string;
  cuenta_abierta: boolean;
  cuenta_total: number;
  cuenta_pedidos: number;
  pendientes: number;
  en_caja: boolean;
};

/** Línea del pedido. Clave = `${producto_id}|${clave de modificadores}` (misma combinación = misma línea). */
type Linea = { producto_id: string; cantidad: number; nota: string; sel?: ModsSeleccion; precio_mods?: number };
const claveLinea = (id: string, clave = "") => `${id}|${clave}`;
const sinTildes = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

type Enviado = { numero: number; total: number; mesa: string; aceptado: boolean; aviso: string | null };

export default function CargarPedidoMesaPage() {
  const me = useUsuario();
  const puede = tienePermiso(me, "pedidos_mesas");
  const mesasActiva = useFuncion("mesas");

  const [mesas, setMesas] = useState<MesaMozo[] | null>(null);
  const [errorMesas, setErrorMesas] = useState<string | null>(null);
  const [mesa, setMesa] = useState<MesaMozo | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [cargandoMenu, setCargandoMenu] = useState(false);

  const [carrito, setCarrito] = useState<Record<string, Linea>>({});
  const [verCarrito, setVerCarrito] = useState(false);
  const [q, setQ] = useState("");
  const [nota, setNota] = useState("");
  const [nombre, setNombre] = useState("");
  const [hoja, setHoja] = useState<{ p: ProductoMenu; editar?: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviado, setEnviado] = useState<Enviado | null>(null);
  const enviandoRef = useRef(false);

  const cargarMesas = useCallback(async () => {
    try {
      const d = await apiFetch<{ mesas: MesaMozo[] }>("/api/mesas/mozo");
      setMesas(d.mesas);
      setErrorMesas(null);
    } catch (e) {
      setErrorMesas((e as Error).message);
      setMesas([]);
    }
  }, []);
  useEffect(() => { if (puede && mesasActiva) void cargarMesas(); }, [puede, mesasActiva, cargarMesas]);

  const cargarMenu = useCallback(async (m: MesaMozo): Promise<Menu | null> => {
    setCargandoMenu(true);
    setError(null);
    try {
      const d = await apiFetch<MenuMesa>(`/api/mesas/mozo/${m.id}`);
      if (!d?.activa) {
        setError("Esa mesa está desactivada en Configuración › Mesas y QR.");
        return null;
      }
      setMenu(d);
      return d;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setCargandoMenu(false);
    }
  }, []);

  async function elegirMesa(m: MesaMozo) {
    setMesa(m);
    setEnviado(null);
    setCarrito({});
    setQ("");
    setNota("");
    setNombre("");
    setMenu(null);
    await cargarMenu(m);
  }

  function volverAMesas() {
    setMesa(null);
    setMenu(null);
    setCarrito({});
    setEnviado(null);
    setError(null);
    void cargarMesas();
  }

  const productos = menu?.productos ?? [];
  const porId = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);
  const filtrados = useMemo(() => {
    const t = sinTildes(q.trim());
    if (!t) return productos;
    return productos.filter((p) => sinTildes(`${p.nombre} ${p.descripcion ?? ""} ${p.categoria}`).includes(t));
  }, [productos, q]);
  // Grupos por categoría en el orden del servidor; "Otros" (sin categoría) siempre al final.
  const grupos = useMemo(() => {
    const m = new Map<string, ProductoMenu[]>();
    for (const p of filtrados) m.set(p.categoria, [...(m.get(p.categoria) ?? []), p]);
    return [...m.entries()].sort((a, b) => Number(a[0] === "Otros") - Number(b[0] === "Otros"));
  }, [filtrados]);
  const [cerradas, setCerradas] = useState<Set<string>>(() => new Set());
  // Al buscar se abren todas; sin búsqueda manda lo que el mozo abrió / cerró.
  const abierta = (c: string) => q.trim() !== "" || !cerradas.has(c);
  const alternar = (c: string) => setCerradas((s) => {
    const n = new Set(s);
    if (n.has(c)) n.delete(c); else n.add(c);
    return n;
  });

  const lineas = useMemo(
    () => Object.entries(carrito).filter(([, l]) => l.cantidad > 0 && porId.has(l.producto_id)),
    [carrito, porId],
  );
  const unidades = lineas.reduce((a, [, l]) => a + l.cantidad, 0);
  const total = lineas.reduce((a, [, l]) => a + l.cantidad * ((porId.get(l.producto_id)?.precio ?? 0) + (l.precio_mods ?? 0)), 0);
  const cantidadDe = (id: string) => lineas.reduce((a, [, l]) => a + (l.producto_id === id ? l.cantidad : 0), 0);

  const cambiar = (clave: string, delta: number, productoId?: string) =>
    setCarrito((c) => {
      const n = Math.max(0, Math.min(50, (c[clave]?.cantidad ?? 0) + delta));
      const sig = { ...c };
      if (n === 0) delete sig[clave];
      else sig[clave] = { ...(c[clave] ?? { producto_id: productoId ?? clave.split("|")[0], nota: "" }), cantidad: n };
      return sig;
    });
  const notaLinea = (clave: string, v: string) =>
    setCarrito((c) => (c[clave] ? { ...c, [clave]: { ...c[clave], nota: v.slice(0, 200) } } : c));

  function agregar(p: ProductoMenu) {
    // Al empezar a armar el siguiente pedido se borra el cartel del anterior.
    setEnviado(null);
    if (tieneMods(p.mods)) { setHoja({ p }); return; }
    cambiar(claveLinea(p.id), 1, p.id);
  }
  function confirmarHoja(p: ProductoMenu, r: ResultadoMods, editar?: string) {
    setCarrito((c) => {
      const sig = { ...c };
      const previa = editar ? sig[editar] : undefined;
      if (editar) delete sig[editar];
      const k = claveLinea(p.id, r.clave);
      const ya = sig[k];
      sig[k] = {
        producto_id: p.id,
        cantidad: Math.min(50, (ya?.cantidad ?? 0) + r.cantidad),
        nota: r.nota || ya?.nota || previa?.nota || "",
        sel: r.sel,
        precio_mods: r.precio_mods,
      };
      return sig;
    });
    setHoja(null);
  }

  async function enviar() {
    if (enviandoRef.current || !lineas.length || !mesa) return;
    enviandoRef.current = true;
    setEnviando(true);
    setError(null);
    try {
      const d = await apiFetch<Enviado>(`/api/mesas/mozo/${mesa.id}`, {
        method: "POST",
        body: JSON.stringify({
          items: lineas.map(([, l]) => ({
            producto_id: l.producto_id,
            cantidad: l.cantidad,
            nota: l.nota.trim() || null,
            mods: modsParaEnviar(l.sel),
          })),
          nota: nota.trim() || null,
          nombre: nombre.trim() || null,
        }),
      });
      setCarrito({});
      setNota("");
      setVerCarrito(false);
      setEnviado(d);
      invalidar(URL_TABLERO);
      void cargarMesas();
      // La carta puede haber cambiado (lo que se terminó deja de estar).
      void cargarMenu(mesa);
    } catch (e) {
      let msg = (e as Error).message;
      // Algo se terminó mientras armaba el pedido: se trae la carta nueva y se saca lo que ya no está.
      if (/disponible|stock|alcanza/i.test(msg)) {
        const nuevo = await cargarMenu(mesa);
        if (nuevo) {
          const hay = new Set(nuevo.productos.map((p) => p.id));
          const fuera = [...new Set(lineas.filter(([, l]) => !hay.has(l.producto_id)).map(([, l]) => porId.get(l.producto_id)?.nombre).filter(Boolean))];
          if (fuera.length) {
            setCarrito((c) => Object.fromEntries(Object.entries(c).filter(([, l]) => hay.has(l.producto_id))));
            msg = `Se terminó: ${fuera.join(", ")}. Lo sacamos del pedido: revisalo y mandalo de nuevo.`;
          }
        }
      }
      setError(msg);
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  if (!puede) {
    return (
      <div className="space-y-5">
        <EncabezadoPagina volver={{ href: "/caja/panel", label: "Caja" }} kicker="Caja" titulo="Cargar pedido de mesa" />
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">Tu perfil no tiene “Atender pedidos de mesas”. Pedíselo a quien administra el sistema.</p>
      </div>
    );
  }

  const lugar = mesa ? [mesa.zona, mesa.sucursal_nombre].filter(Boolean).join(" · ") : "";

  return (
    <div className="space-y-5 pb-[calc(6rem+env(safe-area-inset-bottom))]" style={{ ["--brand" as string]: COLOR }}>
      <EncabezadoPagina
        volver={{ href: "/caja/mesas", label: "Pedidos de mesas" }}
        kicker="Caja"
        titulo={mesa ? `Pedido de ${mesa.nombre}` : "Cargar pedido de mesa"}
        subtitulo={mesa
          ? `${lugar ? `${lugar} · ` : ""}Armá lo que te pidieron y mandalo a la cocina. Se suma a la cuenta de la mesa.`
          : "Elegí la mesa y cargá el pedido que te dictaron. No hace falta que el cliente use el QR."}
        acciones={
          <div className="flex items-center gap-2">
            {mesa ? (
              <button type="button" onClick={volverAMesas} className={`${BOTON_SECUNDARIO} min-h-11 lg:min-h-0`}>
                <ArrowLeft className="h-4 w-4" aria-hidden /> Otra mesa
              </button>
            ) : null}
            <Link href="/caja/mesas" className={`${BOTON_SECUNDARIO} min-h-11 no-underline lg:min-h-0`}>
              <Receipt className="h-4 w-4" aria-hidden /> Cuentas y pedidos
            </Link>
          </div>
        }
      />

      {!mesasActiva ? (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
          “Mesas y QR” está apagada en Configuración › Rubro y funciones: prendela para cargar pedidos de mesas.
        </p>
      ) : null}

      {enviado ? (
        <div className={`rounded-xl border px-3 py-2.5 text-sm ${enviado.aceptado ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`} role="status">
          <p className="font-semibold">
            {enviado.aceptado
              ? `Pedido #${enviado.numero} de ${enviado.mesa} enviado a la cocina · ${gs(enviado.total)}`
              : `Pedido #${enviado.numero} de ${enviado.mesa} cargado, pero quedó esperando en Pedidos de mesas`}
          </p>
          {enviado.aviso ? <p className="mt-0.5">{enviado.aviso}</p> : null}
          <p className="mt-0.5 text-xs">Podés seguir cargando en esta misma mesa; la cuenta se cobra desde Caja › Nueva venta › Mesas por cobrar.</p>
        </div>
      ) : null}
      {error ? <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{error}</p> : null}

      {/* ── Paso 1: elegir la mesa ───────────────────────────────────────── */}
      {!mesa ? (
        <section>
          {errorMesas ? <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{errorMesas}</p> : null}
          {mesas === null ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
              {[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-slate-200/70" />)}
            </div>
          ) : mesas.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-400">
              No hay mesas activas. Se crean en Configuración › Mesas y QR.
            </p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {mesas.map((m) => {
                const sitio = [m.zona, m.sucursal_nombre].filter(Boolean).join(" · ");
                return (
                  <li key={m.id}>
                    <button type="button" onClick={() => void elegirMesa(m)}
                      className="w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-[var(--brand)] hover:shadow">
                      <p className="truncate text-base font-bold text-slate-900">{m.nombre}</p>
                      {sitio ? <p className="truncate text-xs text-slate-500">{sitio}</p> : null}
                      <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                        {m.cuenta_abierta ? (
                          <>
                            <span className={`rounded-full px-2 py-0.5 font-semibold ${m.en_caja ? "bg-sky-100 text-sky-800" : "bg-amber-100 text-amber-800"}`}>
                              {m.en_caja ? "En caja" : "Abierta"}
                            </span>
                            <span className="font-bold tabular-nums text-slate-900">{gs(m.cuenta_total)}</span>
                            <span className="text-slate-500">· {m.cuenta_pedidos} pedido{m.cuenta_pedidos === 1 ? "" : "s"}</span>
                            {m.pendientes ? <span className="text-amber-700">· {m.pendientes} sin atender</span> : null}
                          </>
                        ) : (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-600">Libre</span>
                        )}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : (
        /* ── Paso 2: la carta ──────────────────────────────────────────── */
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-[12rem] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar en la carta…" aria-label="Buscar en la carta"
                className={`${INPUT} pl-9`} />
            </label>
            <input value={nombre} onChange={(e) => setNombre(e.target.value.slice(0, 60))} placeholder="Quién pide (opcional)"
              aria-label="Nombre de quien pide" className={`${INPUT} sm:max-w-[14rem]`} />
          </div>

          {cargandoMenu && !menu ? (
            <div className="space-y-3" aria-busy="true">{[0, 1].map((i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-slate-200/70" />)}</div>
          ) : !productos.length ? (
            <p className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-400">
              La carta está vacía: marcá los productos con “En el menú QR” desde Inventario.
            </p>
          ) : !grupos.length ? (
            <p className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-400">Nada coincide con “{q}”.</p>
          ) : (
            <ul className="space-y-2">
              {grupos.map(([cat, items]) => (
                <li key={cat} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <button type="button" onClick={() => alternar(cat)} aria-expanded={abierta(cat)}
                    className="flex w-full items-center gap-2 px-4 py-3 text-left">
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">{cat}</span>
                    <span className="shrink-0 text-xs text-slate-400">{items.length}</span>
                    <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${abierta(cat) ? "rotate-180" : ""}`} aria-hidden />
                  </button>
                  {abierta(cat) ? (
                    <ul className="divide-y divide-slate-100 border-t border-slate-100">
                      {items.map((p) => (
                        <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-slate-900">{p.nombre}</p>
                            {p.descripcion ? <p className="truncate text-xs text-slate-500">{p.descripcion}</p> : null}
                            <p className="text-xs font-semibold tabular-nums text-slate-700">
                              {gs(p.precio)}
                              {p.precio_lista ? <span className="ml-1.5 font-normal text-slate-400 line-through">{gs(p.precio_lista)}</span> : null}
                              {tieneMods(p.mods) ? <span className="ml-1.5 font-normal text-slate-400">· con opciones</span> : null}
                            </p>
                          </div>
                          {cantidadDe(p.id) ? (
                            <span className="shrink-0 rounded-full bg-[var(--brand)]/10 px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--brand)]">
                              {cantidadDe(p.id)}
                            </span>
                          ) : null}
                          <button type="button" onClick={() => agregar(p)} aria-label={`Agregar ${p.nombre}`}
                            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white shadow-sm transition active:scale-95 lg:h-9 lg:w-9"
                            style={{ backgroundColor: COLOR }}>
                            <Plus className="h-4 w-4" aria-hidden />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* ── Barra del pedido (abajo, fija) ───────────────────────────────── */}
      {mesa && unidades > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur">
          <div className="mx-auto flex max-w-5xl items-center gap-3">
            <button type="button" onClick={() => setVerCarrito(true)} className={`${BOTON_SECUNDARIO} min-h-11`}>
              <ShoppingBag className="h-4 w-4" aria-hidden /> {unidades} ítem{unidades === 1 ? "" : "s"}
            </button>
            <p className="min-w-0 flex-1 truncate text-sm font-bold tabular-nums text-slate-900">{gs(total)}</p>
            <button type="button" disabled={enviando} onClick={() => void enviar()} className={`${BOTON_PRIMARIO} min-h-11`} style={{ backgroundColor: COLOR }}>
              {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <ChefHat className="h-4 w-4" aria-hidden />} Enviar a la cocina
            </button>
          </div>
        </div>
      ) : null}

      {/* ── El pedido armado ─────────────────────────────────────────────── */}
      {verCarrito && mesa ? (
        <CapaModal onClose={() => setVerCarrito(false)} z="z-[90]">
          <div className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white sm:rounded-3xl">
            <header className="flex shrink-0 items-center gap-2 border-b border-slate-100 px-4 py-3">
              <Users className="h-4 w-4 text-slate-400" aria-hidden />
              <p className="min-w-0 flex-1 truncate text-sm font-bold text-slate-900">Pedido de {mesa.nombre}</p>
              <button type="button" onClick={() => setVerCarrito(false)} aria-label="Cerrar" className="grid h-10 w-10 place-items-center rounded-lg hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              {!lineas.length ? (
                <p className="py-8 text-center text-sm text-slate-400">Todavía no agregaste nada.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {lineas.map(([k, l]) => {
                    const p = porId.get(l.producto_id)!;
                    const snapshot = l.sel && p.mods ? partesSel(p.mods, l.sel) : null;
                    return (
                      <li key={k} className="py-2.5">
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-slate-900">{p.nombre}</p>
                            <ModsDetalle mods={snapshot} />
                            <p className="text-xs tabular-nums text-slate-500">
                              {gs(p.precio + (l.precio_mods ?? 0))} c/u · {gs(l.cantidad * (p.precio + (l.precio_mods ?? 0)))}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button type="button" onClick={() => cambiar(k, -1)} aria-label="Quitar uno"
                              className="grid h-10 w-10 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50">
                              {l.cantidad === 1 ? <Trash2 className="h-4 w-4" /> : <Minus className="h-4 w-4" />}
                            </button>
                            <span className="w-7 text-center text-sm font-bold tabular-nums">{l.cantidad}</span>
                            <button type="button" onClick={() => cambiar(k, 1)} aria-label="Agregar uno"
                              className="grid h-10 w-10 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50">
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                        <input value={l.nota} onChange={(e) => notaLinea(k, e.target.value)} placeholder="Aclaración (ej. sin sal)"
                          aria-label={`Aclaración de ${p.nombre}`} className={`${INPUT} mt-1.5 text-xs`} />
                        {tieneMods(p.mods) ? (
                          <button type="button" onClick={() => setHoja({ p, editar: k })}
                            className="mt-1.5 text-xs font-semibold text-[var(--brand)] underline underline-offset-2">Cambiar opciones</button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
              <label className="mt-3 block">
                <span className="mb-1 block text-xs font-medium text-slate-600">Nota para la cocina (todo el pedido)</span>
                <textarea value={nota} onChange={(e) => setNota(e.target.value.slice(0, 500))} rows={2} className={INPUT}
                  placeholder="Ej. traer todo junto" />
              </label>
            </div>
            <footer className="flex shrink-0 items-center gap-3 border-t border-slate-100 px-4 py-3">
              <p className="min-w-0 flex-1">
                <span className="block text-xs text-slate-500">{unidades} ítem{unidades === 1 ? "" : "s"}</span>
                <span className="block text-base font-bold tabular-nums text-slate-900">{gs(total)}</span>
              </p>
              <button type="button" disabled={enviando || !lineas.length} onClick={() => void enviar()} className={`${BOTON_PRIMARIO} min-h-11`} style={{ backgroundColor: COLOR }}>
                {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" aria-hidden />} Enviar a la cocina
              </button>
            </footer>
          </div>
        </CapaModal>
      ) : null}

      {hoja && hoja.p.mods ? (
        <HojaModificadores
          producto={hoja.p}
          catalogo={hoja.p.mods}
          inicial={hoja.editar && carrito[hoja.editar]?.sel
            ? { sel: carrito[hoja.editar].sel!, cantidad: carrito[hoja.editar].cantidad, nota: carrito[hoja.editar].nota }
            : undefined}
          color={COLOR}
          conNota
          z="z-[120]"
          textoBoton={hoja.editar ? "Guardar" : "Agregar al pedido"}
          onConfirmar={(r) => confirmarHoja(hoja.p, r, hoja.editar)}
          onClose={() => setHoja(null)}
        />
      ) : null}
    </div>
  );
}
