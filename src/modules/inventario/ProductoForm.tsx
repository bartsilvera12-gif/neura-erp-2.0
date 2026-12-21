"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChefHat, History, ImagePlus, Loader2, Plus, Printer, Wand2, X } from "lucide-react";
import { apiFetch } from "@/lib/api/client-fetch";
import { clienteConfig } from "@/cliente.config";
import { Drawer } from "@/components/Drawer";
import { ALTO_MAX_MODAL, CapaModal } from "@/components/CapaModal";
import { apiFetchCache, invalidar } from "@/lib/api/cache-cliente";
import { Select } from "@/components/Select";
import MontoInput from "@/components/ui/MontoInput";
import { subirImagenProducto } from "@/modules/caja/upload-imagen";
import type { TipoIva } from "@/modules/caja/lib";
import { TIPOS_PRODUCTO, UNIDADES_MP, type ProductoInventario, type TipoProducto } from "@/modules/inventario/tipos";
import { partesCategoria, type Categoria } from "@/modules/inventario/categorias";
import { HistorialCostos } from "@/modules/inventario/HistorialCostos";
import { StockDepositosProducto } from "@/modules/inventario/LotesProducto";
import { CostoPorCompra } from "@/modules/inventario/CostoPorCompra";
import { useFuncion, usePermiso, useUsuario } from "@/lib/sesion/ContextoUsuario";
import { SelectorProveedor } from "@/modules/proveedores/SelectorProveedor";
import { opcionesDepositos, useDepositos } from "@/modules/inventario/depositos";
import { loteAutomatico } from "@/modules/inventario/vencimientos";
import { hoyPY } from "@/lib/fecha/paraguay";
import { SelectorFecha } from "@/components/SelectorFecha";
import { CANTIDAD_DISTRIBUIDOR_DEFECTO, CANTIDAD_MAYORISTA_DEFECTO } from "@/modules/inventario/precios";
import { useEstaciones } from "@/modules/mesas/useEstaciones";
import { nombreEstacion } from "@/modules/mesas/tipos";
import { hojaEtiquetas, problemaCodigo } from "@/modules/inventario/etiquetas";

const BRAND = clienteConfig.color;
const INPUT =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition hover:border-slate-300 focus:border-[var(--brand)] focus:ring-4 focus:ring-[var(--brand-100)] disabled:bg-slate-50 disabled:text-slate-400";
const NUM = `${INPUT} text-right tabular-nums`;
const ET = "mb-1 block text-xs font-medium text-slate-600";
const IVAS: [TipoIva, string][] = [["10%", "10%"], ["5%", "5%"], ["EXENTA", "Exenta"]];
/** Las unidades más usadas; "Otra" deja escribir una. */
const UNIDADES = [
  "Unidad", "Kilogramo", "Gramo", "Litro", "Mililitro", "Metro", "Centímetro", "Metro cuadrado",
  "Caja", "Paquete", "Docena", "Par", "Juego", "Bolsa", "Botella", "Lata", "Frasco", "Sobre", "Rollo", "Bandeja", "Pieza",
  "Hora", "Sesión", "Servicio",
];
const OTRA_UNIDAD = "__otra";
const gs = (v: number) => `Gs. ${Math.round(v || 0).toLocaleString("es-PY")}`;
/** Unidad de una materia prima a partir de la que tenía (Kilogramo → kg, …). */
function unidadMP(u: string): string {
  const x = u.trim().toLowerCase();
  if (["kg", "kilo", "kilos", "kilogramo", "kilogramos"].includes(x)) return "kg";
  if (["g", "gr", "gramo", "gramos"].includes(x)) return "g";
  if (["l", "lt", "litro", "litros"].includes(x)) return "l";
  if (["ml", "mililitro", "mililitros", "cc"].includes(x)) return "ml";
  return "Unidad";
}

/**
 * Alta y edición de producto (inventario), en el panel lateral, ordenado en bloques:
 * Producto (foto + identificación) · Precios (con margen y precio final en vivo) · Stock.
 * Si `producto` viene, edita; si no, crea. Un producto inactivo se abre en solo lectura
 * (como Ferretería): primero hay que reactivarlo.
 */
// Constante: un [] nuevo en cada render dispararía el efecto que trae las categorías una y otra vez.
const SIN_CATEGORIAS: Categoria[] = [];

export function ProductoForm({
  producto,
  categorias = SIN_CATEGORIAS,
  onClose,
  onSaved,
  modal = false,
  inicial,
}: {
  producto?: ProductoInventario | null;
  categorias?: Categoria[];
  onClose: () => void;
  /** Al crear recibe el producto nuevo (para elegirlo enseguida, ej. en una compra). */
  onSaved: (creado?: { id: string }) => void;
  /** Modal centrado en vez del panel lateral (alta rápida desde Compras / Órdenes). */
  modal?: boolean;
  /** Datos con los que arranca un alta: lo que se buscó y el proveedor de la compra. */
  inicial?: { nombre?: string; proveedor_principal_id?: string | null };
}) {
  const editando = !!producto;
  const esAdmin = useUsuario()?.rol === "ADMIN";
  // Receta 79: "Costo por compra" (capas PEPS) muestra costos → "ver costos" (o "editar productos").
  const permisoCostos = usePermiso("ver_costos");
  const permisoEditar = usePermiso("editar_productos");
  const verCostos = permisoCostos || permisoEditar;
  const soloLectura = producto?.activo === false;
  const [unidadLibre, setUnidadLibre] = useState(false);
  const [f, setF] = useState({
    nombre: producto?.nombre ?? inicial?.nombre ?? "",
    sku: producto?.sku ?? "",
    codigo_barras: producto?.codigo_barras ?? "",
    categoria_principal_id: producto?.categoria_principal_id ?? "",
    proveedor_principal_id: producto?.proveedor_principal_id ?? inicial?.proveedor_principal_id ?? null,
    unidad_medida: producto?.unidad_medida ?? "Unidad",
    tipo_iva: (producto?.tipo_iva ?? "10%") as TipoIva,
    costo_promedio: Number(producto?.costo_promedio ?? 0),
    precio_venta: Number(producto?.precio_venta ?? 0),
    precio_mayorista: Number(producto?.precio_mayorista ?? 0),
    precio_distribuidor: Number(producto?.precio_distribuidor ?? 0),
    // receta 184: desde cuántas unidades se aplica cada lista (vacío = 10 y 20)
    cantidad_minima_mayorista: producto?.cantidad_minima_mayorista ? String(Number(producto.cantidad_minima_mayorista)) : "",
    cantidad_minima_distribuidor: producto?.cantidad_minima_distribuidor ? String(Number(producto.cantidad_minima_distribuidor)) : "",
    descuento_pct: producto?.descuento_pct ? String(producto.descuento_pct) : "",
    stock_minimo: String(producto?.stock_minimo ?? ""),
    controla_stock: producto?.controla_stock ?? true,
    controla_lotes: producto?.controla_lotes ?? false,
    es_vendible: producto?.es_vendible ?? true,
  });
  // Receta 72: tipo de producto. Menú = sin stock (descuenta su receta); Materia prima = no se vende.
  const [tipo, setTipo] = useState<TipoProducto>(producto?.tipo_producto ?? "reventa");
  const esMenu = tipo === "menu";
  const esMP = tipo === "materia_prima";
  function cambiarTipo(t: TipoProducto) {
    setTipo(t);
    if (t === "materia_prima") setF((p) => ({ ...p, unidad_medida: unidadMP(p.unidad_medida) }));
    if (t !== "menu" && tipo === "menu") setF((p) => ({ ...p, controla_stock: true }));
  }
  // Alta: stock con el que arranca → ajuste de inventario inicial (AJ-) en un depósito.
  const deps = useDepositos();
  const [stockIni, setStockIni] = useState({ cantidad: "", deposito: "", lote: loteAutomatico(hoyPY()), vencimiento: "" });
  const depositoInicial = stockIni.deposito || deps.datos?.mi_deposito_id || "";
  const [imagenUrl, setImagenUrl] = useState<string | null>(producto?.imagen_url ?? null);
  // Receta 68: "En el menú QR". La lista de Inventario no lo trae: al editar se lee del detalle
  // (null = todavía no llegó; mientras tanto no se manda, así no se pisa lo guardado).
  const [enMenu, setEnMenu] = useState<boolean | null>(producto ? (producto.en_menu_qr ?? null) : false);
  // Receta 70: estación de cocina propia ("" = la de su categoría). null = todavía no llegó del detalle.
  const [estacion, setEstacion] = useState<string | null>(producto ? (producto.estacion_id === undefined ? null : producto.estacion_id ?? "") : "");
  // Descripción (la usa el bot vendedor). La lista tampoco la trae: null = todavía no llegó del
  // detalle, y mientras tanto no se manda (si no, guardar el producto la borraría).
  const [descripcion, setDescripcion] = useState<string | null>(producto ? (producto.descripcion === undefined ? null : producto.descripcion ?? "") : "");
  useEffect(() => {
    if (!producto?.id || (producto.en_menu_qr !== undefined && producto.estacion_id !== undefined && producto.descripcion !== undefined)) return;
    let vivo = true;
    apiFetch<{ en_menu_qr?: boolean; estacion_id?: string | null; descripcion?: string | null }>(`/api/productos/${producto.id}`)
      .then((d) => { if (vivo) { setEnMenu(!!d.en_menu_qr); setEstacion(d.estacion_id ?? ""); setDescripcion(d.descripcion ?? ""); } })
      .catch(() => {});
    return () => { vivo = false; };
  }, [producto?.id, producto?.en_menu_qr, producto?.estacion_id, producto?.descripcion]);
  const estaciones = useEstaciones();
  // Receta 75: con Recetas apagada no se elige el tipo (altas nuevas = reventa); un producto que ya
  // es Menú / Materia prima se sigue viendo y editando con su tipo. Con Mesas apagada: sin menú QR.
  const conRecetas = useFuncion("recetas");
  const conMesas = useFuncion("mesas");
  const mostrarTipo = conRecetas || (!!producto && (producto.tipo_producto ?? "reventa") !== "reventa");
  const [subiendo, setSubiendo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generando, setGenerando] = useState<"" | "sku" | "barras">("");
  const [imprimirCodigo, setImprimirCodigo] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Fuera de Inventario nadie le pasa las categorías: las trae (cacheadas).
  const [cats, setCats] = useState<Categoria[]>(categorias);
  useEffect(() => {
    if (categorias.length) { setCats(categorias); return; }
    apiFetchCache<{ categorias: Categoria[] }>("/api/inventario/categorias").then((r) => setCats(r.categorias ?? [])).catch(() => {});
  }, [categorias]);

  /** Botón "Generar": SKU armado desde el nombre (COC-COL-2L) o un EAN-13 interno. */
  async function generar(tipo: "sku" | "barras") {
    setError(null);
    if (tipo === "sku" && !f.nombre.trim()) {
      setError("Escribí primero el nombre del producto: el SKU se arma a partir de él.");
      return;
    }
    setGenerando(tipo);
    try {
      const r = await apiFetch<{ codigo: string }>("/api/productos/generar-codigo", {
        method: "POST",
        body: JSON.stringify({ tipo, nombre: f.nombre.trim() }),
      });
      set(tipo === "sku" ? "sku" : "codigo_barras", r.codigo);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGenerando("");
    }
  }

  // Categoría → subcategoría: el producto guarda la hoja (la sub si se eligió, si no la categoría).
  const porId = useMemo(() => new Map(cats.map((c) => [c.id, c])), [cats]);
  const cat = partesCategoria(f.categoria_principal_id, porId);
  // QA 4: crear categoría / subcategoría sin salir del producto ("sub" = dentro de la categoría elegida).
  const [nuevaCat, setNuevaCat] = useState<"madre" | "sub" | null>(null);
  const puedeCrearCat = esAdmin;
  const visible = (c: Categoria) => c.activo || c.id === cat.madre?.id || c.id === cat.sub?.id;
  const madres = cats.filter((c) => !c.parent_id && visible(c));
  const subs = cat.madre ? cats.filter((c) => c.parent_id === cat.madre!.id && visible(c)) : [];
  // Estación que le toca por la categoría (la de la subcategoría, si no la de la madre), solo activas.
  const idEstCat = [cat.sub?.estacion_id, cat.madre?.estacion_id].find((id) => id && estaciones?.some((e) => e.id === id && e.activa));
  const estacionCategoria = idEstCat ? estaciones?.find((e) => e.id === idEstCat) : undefined;

  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const num = (v: string) => (v === "" ? undefined : Number(v));
  const conStock = !esMenu && f.controla_stock;
  const cantInicial = !editando && conStock ? Number(stockIni.cantidad) || 0 : 0;
  const faltaInicial = cantInicial > 0 && (!depositoInicial || (f.controla_lotes && !stockIni.vencimiento));
  // Los precios por lista nunca pueden superar al de venta (QA 7); el vencimiento del lote inicial no puede ser pasado (QA 6).
  const mayoristaMayor = !esMP && f.precio_mayorista > 0 && f.precio_mayorista > f.precio_venta;
  const distribuidorMayor = !esMP && f.precio_distribuidor > 0 && f.precio_distribuidor > f.precio_venta;
  // Receta 184: el distribuidor se aplica desde más unidades que el mayorista.
  const desdeMayorista = Number(f.cantidad_minima_mayorista) || CANTIDAD_MAYORISTA_DEFECTO;
  const desdeDistribuidor = Number(f.cantidad_minima_distribuidor) || CANTIDAD_DISTRIBUIDOR_DEFECTO;
  const cantidadesMal = !esMP && f.precio_mayorista > 0 && f.precio_distribuidor > 0 && desdeDistribuidor <= desdeMayorista;
  const vencimientoPasado = cantInicial > 0 && f.controla_lotes && !!stockIni.vencimiento && stockIni.vencimiento < hoyPY();
  const puede = !soloLectura && f.nombre.trim() !== "" && f.sku.trim() !== "" && !faltaInicial && !mayoristaMayor && !distribuidorMayor && !cantidadesMal && !vencimientoPasado;

  const [margenStr, setMargenStr] = useState<string | null>(null);
  // Cálculos en vivo (IVA incluido en precio y costo, igual que el listado).
  const margen = f.precio_venta ? ((f.precio_venta - f.costo_promedio) / f.precio_venta) * 100 : null;
  // Margen editable: al escribirlo, calcula el precio de venta (precio = costo / (1 - margen/100), IVA incluido).
  // Mientras se edita se muestra lo tecleado (margenStr); al salir del campo (blur) vuelve al margen real del precio.
  const margenView = margenStr ?? (margen != null ? margen.toFixed(1).replace(/\.0$/, "").replace(".", ",") : "");
  function onMargen(raw: string) {
    const vista = raw.replace(/[^\d.,]/g, "").slice(0, 5);
    setMargenStr(vista);
    const m = parseFloat(vista.replace(",", "."));
    if (Number.isFinite(m) && m < 100 && f.costo_promedio > 0) set("precio_venta", Math.round(f.costo_promedio / (1 - m / 100)));
  }
  const desc = Math.min(100, Math.max(0, Number(f.descuento_pct) || 0));
  const precioFinal = Math.round(f.precio_venta * (1 - desc / 100));
  const margenFinal = precioFinal ? ((precioFinal - f.costo_promedio) / precioFinal) * 100 : null;
  const conLotes = conStock && f.controla_lotes;

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setSubiendo(true);
    setError(null);
    try {
      setImagenUrl(await subirImagenProducto(file));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubiendo(false);
    }
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!puede) return;
    setBusy(true);
    setError(null);
    const body = {
      nombre: f.nombre.trim(),
      sku: f.sku.trim(),
      codigo_barras: f.codigo_barras.trim() || null,
      categoria_principal_id: f.categoria_principal_id || null,
      proveedor_principal_id: f.proveedor_principal_id || null,
      unidad_medida: esMP ? unidadMP(f.unidad_medida) : f.unidad_medida.trim() || "Unidad",
      tipo_producto: tipo,
      tipo_iva: f.tipo_iva,
      costo_promedio: f.costo_promedio || 0,
      precio_venta: f.precio_venta || 0,
      precio_mayorista: f.precio_mayorista || null,
      precio_distribuidor: f.precio_distribuidor || null,
      cantidad_minima_mayorista: Number(f.cantidad_minima_mayorista) || null,
      cantidad_minima_distribuidor: Number(f.cantidad_minima_distribuidor) || null,
      descuento_pct: desc,
      // El stock no se edita: en el alta, el inicial queda como ajuste de inventario (AJ-).
      stock_inicial: cantInicial > 0
        ? { cantidad: cantInicial, deposito_id: depositoInicial, lote: conLotes ? stockIni.lote.trim() || null : null, vencimiento: conLotes ? stockIni.vencimiento : null }
        : undefined,
      stock_minimo: num(f.stock_minimo) ?? 0,
      controla_stock: conStock,
      controla_lotes: conLotes,
      es_vendible: esMP ? false : f.es_vendible,
      en_menu_qr: esMP ? false : enMenu ?? undefined,
      ...(descripcion === null ? {} : { descripcion: descripcion.trim() || null }),
      estacion_id: esMP ? null : estacion === null ? undefined : estacion || null,
      imagen_url: imagenUrl ?? undefined,
    };
    try {
      if (editando) {
        await apiFetch(`/api/productos/${producto!.id}`, { method: "PATCH", body: JSON.stringify(body) });
      } else {
        const creado = await apiFetch<{ id: string }>("/api/productos", { method: "POST", body: JSON.stringify(body) });
        onSaved(creado);
        return;
      }
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Contenedor modal={modal}
      titulo={soloLectura ? "Producto inactivo" : editando ? "Editar producto" : "Nuevo producto"}
      subtitulo={editando ? producto?.sku : "Cargá los datos del producto"}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50 max-sm:min-h-11 max-sm:flex-1">Cancelar</button>
          <button type="submit" form="producto-form" disabled={busy || subiendo || !puede} className="rounded-xl px-6 py-2.5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-40 max-sm:min-h-11 max-sm:flex-[2] max-sm:px-4" style={{ backgroundColor: BRAND }}>
            {busy ? "Guardando…" : editando ? "Guardar cambios" : "Crear producto"}
          </button>
        </>
      }
    >
      <form id="producto-form" onSubmit={guardar} className="space-y-6">
        {soloLectura ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Este producto está <strong>inactivo</strong> (solo lectura). Reactivalo desde el listado para poder editarlo.
          </p>
        ) : null}

        <fieldset disabled={soloLectura} className="min-w-0 space-y-6 disabled:opacity-70">
          {/* ── Tipo de producto (receta 72) ─────────────────────────────── */}
          {mostrarTipo ? (
          <Bloque titulo="Tipo de producto">
            <div role="radiogroup" aria-label="Tipo de producto" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {TIPOS_PRODUCTO.map((t) => {
                const sel = tipo === t.id;
                return (
                  <button key={t.id} type="button" role="radio" aria-checked={sel} onClick={() => cambiarTipo(t.id)}
                    className={`flex min-h-11 flex-col items-start rounded-xl border px-3 py-2.5 text-left transition ${sel ? "border-[var(--brand)] bg-[var(--brand-50)] ring-2 ring-[var(--brand-100)]" : "border-slate-200 hover:border-slate-300 hover:bg-slate-50"}`}>
                    <span className={`text-sm font-semibold ${sel ? "text-[var(--brand)]" : "text-slate-800"}`}>{t.label}</span>
                    <span className="mt-0.5 text-[11px] leading-snug text-slate-500">{t.ayuda}</span>
                  </button>
                );
              })}
            </div>
            {!conRecetas ? null : editando && (esMenu || esMP) ? (
              <Link href={`/inventario/recetas?producto=${producto!.id}`} className="mt-2 inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold text-[var(--brand)] hover:underline">
                <ChefHat className="h-3.5 w-3.5" /> {esMenu ? "Ver / cargar su receta" : "Cargarle receta (preparación)"}
              </Link>
            ) : !editando && esMenu ? (
              <p className="mt-2 text-[11px] text-slate-500">Después de crearlo, cargá su receta en Inventario › Recetas: sin receta no se puede vender.</p>
            ) : null}
          </Bloque>
          ) : null}

          {/* ── Producto ─────────────────────────────────────────────────── */}
          <Bloque titulo="Producto" extra={editando ? (
            <Link href={`/inventario/movimientos?producto=${producto!.id}`} className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--brand)] hover:underline">
              <History className="h-3.5 w-3.5" /> Ver movimientos
            </Link>
          ) : null}>
            {/* Celular: foto chica + nombre en una fila y el SKU debajo a todo el ancho; desde sm,
                foto a la izquierda con nombre y SKU apilados (como siempre). */}
            <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 sm:gap-x-4">
              <div className="shrink-0 text-center sm:row-span-2">
                <input ref={fileRef} type="file" accept="image/*" onChange={onFile} className="hidden" />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  title="Foto del producto (opcional · JPG/PNG hasta 5 MB)"
                  aria-label={imagenUrl ? "Cambiar la foto del producto" : "Agregar foto del producto"}
                  className="relative flex h-[104px] w-[104px] items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-slate-200 bg-white text-slate-400 transition hover:border-[var(--brand)] hover:text-[var(--brand)] max-sm:h-[84px] max-sm:w-[84px]"
                >
                  {subiendo ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : imagenUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={imagenUrl} alt="" className="h-full w-full object-contain p-1" />
                  ) : (
                    <span className="flex flex-col items-center gap-1 text-[11px]">
                      <ImagePlus className="h-6 w-6" /> Foto
                    </span>
                  )}
                </button>
                {imagenUrl ? (
                  <button type="button" onClick={() => setImagenUrl(null)} className="mt-1 inline-flex items-center gap-1 text-[11px] text-rose-500 hover:underline max-sm:min-h-9 max-sm:px-2">
                    <X className="h-3 w-3" /> Quitar
                  </button>
                ) : null}
              </div>
              <label className="block min-w-0 max-sm:self-center">
                <span className={ET}>Nombre *</span>
                <input autoFocus enterKeyHint="next" value={f.nombre} onChange={(e) => set("nombre", e.target.value)} className={INPUT} placeholder="Ej. Coca-Cola 2L" />
              </label>
              <div className="col-span-2 min-w-0 sm:col-span-1">
                <span className={ET}>SKU *</span>
                <div className="flex gap-2">
                  <input enterKeyHint="next" autoCapitalize="characters" autoComplete="off" value={f.sku} onChange={(e) => set("sku", e.target.value)} className={`${INPUT} min-w-0 tabular-nums`} placeholder="Escribilo o tocá Generar" aria-label="SKU" />
                  <BotonGenerar onClick={() => generar("sku")} cargando={generando === "sku"} />
                </div>
              </div>
            </div>
            <label className="mt-3 block">
              <span className={ET}>Descripción <span className="font-normal text-slate-400">(opcional)</span></span>
              <textarea rows={3} maxLength={1000} value={descripcion ?? ""} disabled={descripcion === null}
                onChange={(e) => setDescripcion(e.target.value)} className={`${INPUT} min-h-[76px] resize-y leading-snug`}
                placeholder={descripcion === null ? "Cargando…" : "Cómo es el producto: aroma, uso, para quién… La usa el bot de WhatsApp al recomendar."} />
            </label>
            <div className="mt-3">
              <span className={ET}>Código de barras <span className="font-normal text-slate-400">(opcional)</span></span>
              <div className="flex gap-2">
                <input enterKeyHint="next" autoComplete="off" value={f.codigo_barras} onChange={(e) => set("codigo_barras", e.target.value)} className={`${INPUT} min-w-0 tabular-nums`} placeholder="Escaneá el código o tocá Generar" aria-label="Código de barras" />
                <BotonGenerar onClick={() => generar("barras")} cargando={generando === "barras"} />
                <button type="button" onClick={() => setImprimirCodigo(true)} disabled={!f.codigo_barras.trim()}
                  title={f.codigo_barras.trim() ? "Imprimir etiquetas con el código de barras" : "Cargá o generá un código para imprimirlo"}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-40 max-sm:min-h-11 max-sm:px-3">
                  <Printer className="h-4 w-4" /><span className="max-sm:sr-only">Imprimir</span>
                </button>
              </div>
              {imprimirCodigo ? (
                <ModalImprimirCodigo nombre={f.nombre} codigo={f.codigo_barras} precio={esMP ? 0 : f.precio_venta} onClose={() => setImprimirCodigo(false)} />
              ) : null}
              <p className="mt-1 text-[11px] text-slate-400">
                {/^2\d{12}$/.test(f.codigo_barras)
                  ? "Código propio del local: se puede escanear e imprimir en etiquetas."
                  : "Si el producto no trae código, generá uno para imprimir etiquetas."}
              </p>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={`${ET} flex items-center justify-between gap-2`}>
                  Categoría
                  {puedeCrearCat && !soloLectura ? <button type="button" onClick={(e) => { e.preventDefault(); setNuevaCat("madre"); }} className="inline-flex items-center gap-1 font-semibold text-[var(--brand)] hover:underline"><Plus className="h-3.5 w-3.5" /> Nueva</button> : null}
                </span>
                <Select
                  value={cat.madre?.id ?? ""}
                  onChange={(v) => set("categoria_principal_id", v)}
                  block
                  etiqueta="Categoría"
                  options={[["", "— Sin categoría —"], ...madres.map((c): [string, string] => [c.id, c.nombre])]}
                />
              </label>
              <label className="block">
                <span className={`${ET} flex items-center justify-between gap-2`}>
                  <span>Subcategoría <span className="font-normal text-slate-400">(opcional)</span></span>
                  {puedeCrearCat && !soloLectura && cat.madre ? <button type="button" onClick={(e) => { e.preventDefault(); setNuevaCat("sub"); }} className="inline-flex items-center gap-1 font-semibold text-[var(--brand)] hover:underline"><Plus className="h-3.5 w-3.5" /> Nueva</button> : null}
                </span>
                <Select
                  value={cat.sub?.id ?? ""}
                  onChange={(v) => set("categoria_principal_id", v || cat.madre?.id || "")}
                  block
                  disabled={!cat.madre || subs.length === 0}
                  etiqueta="Subcategoría"
                  options={[[
                    "",
                    !cat.madre ? "Elegí primero la categoría" : subs.length === 0 ? "No tiene subcategorías" : "— Sin subcategoría —",
                  ], ...subs.map((c): [string, string] => [c.id, c.nombre])]}
                />
              </label>
            </div>
            {nuevaCat ? (
              <NuevaCategoriaModal
                madre={nuevaCat === "sub" ? cat.madre ?? null : null}
                onClose={() => setNuevaCat(null)}
                onCreada={(c) => {
                  setCats((p) => [...p, c].sort((a, b) => a.nombre.localeCompare(b.nombre, "es")));
                  invalidar("/api/inventario/categorias");
                  set("categoria_principal_id", c.id);
                  setNuevaCat(null);
                }}
              />
            ) : null}
            <div className="mt-3">
              <span className={ET}>Proveedor principal <span className="font-normal text-slate-400">(opcional)</span></span>
              <SelectorProveedor value={f.proveedor_principal_id} onChange={(id) => set("proveedor_principal_id", id)} />
              <p className="mt-1 text-[11px] text-slate-400">A quién se le compra normalmente. Se propone al cargar una compra.</p>
            </div>
          </Bloque>

          {/* ── Precios ──────────────────────────────────────────────────── */}
          <Bloque titulo="Precios" extra={<span className="text-[11px] text-slate-400">IVA incluido</span>}>
            <div className={`grid grid-cols-1 gap-3 ${esMP ? "sm:grid-cols-[1fr_1fr_140px]" : "sm:grid-cols-[1fr_1fr_100px_128px]"}`}>
              <label className="block">
                <span className={ET}>{esMP ? `Costo promedio (por ${f.unidad_medida === "Unidad" ? "unidad" : f.unidad_medida})` : "Costo promedio"}</span>
                <MontoInput decimals={false} value={f.costo_promedio} onChange={(v) => set("costo_promedio", v)} className={NUM} placeholder="0" />
                {esMenu ? <span className="mt-1 block text-[11px] text-slate-400">Se recalcula con su receta (al guardarla y en cada venta).</span> : null}
              </label>
              {!esMP ? (<>
                <label className="block">
                  <span className={ET}>Precio de venta</span>
                  <MontoInput decimals={false} value={f.precio_venta} onChange={(v) => { set("precio_venta", v); setMargenStr(null); }} className={NUM} placeholder="0" />
                </label>
                <label className="block">
                  <span className={ET}>Margen</span>
                  <div className="relative">
                    <input inputMode="decimal" value={margenView} onChange={(e) => onMargen(e.target.value)} onBlur={() => setMargenStr(null)} enterKeyHint="next" className={`${NUM} pr-8`} placeholder="—" aria-label="Margen de ganancia" />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span>
                  </div>
                </label>
              </>) : (
                <p className="self-end pb-2.5 text-[11px] text-slate-500">Una materia prima no se vende: no lleva precio de venta. Su costo es el que usan las recetas.</p>
              )}
              <div className="block">
                <span className={ET}>IVA</span>
                <Select block etiqueta="IVA" value={f.tipo_iva} onChange={(v) => set("tipo_iva", v as TipoIva)} options={IVAS} />
              </div>
            </div>
            {margen != null && !esMP ? (
              <p className="mt-1.5 text-right text-xs text-slate-500">
                Escribí el margen y se calcula el precio (o al revés). Ganancia por unidad{" "}
                <strong className={`tabular-nums font-semibold ${margen >= 40 ? "text-emerald-600" : margen >= 20 ? "text-amber-600" : "text-red-600"}`}>{gs(f.precio_venta - f.costo_promedio)}</strong>
              </p>
            ) : null}


            {!esMP ? (<>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={ET}>Precio mayorista <span className="font-normal text-slate-400">(opcional)</span></span>
                <MontoInput decimals={false} value={f.precio_mayorista} onChange={(v) => set("precio_mayorista", v)} className={NUM} placeholder="—" />
                {f.precio_mayorista > 0 ? (
                  <span className="mt-1.5 flex items-center gap-2 text-xs text-slate-500">
                    Se aplica desde
                    <input inputMode="numeric" aria-label="Unidades desde las que se aplica el precio mayorista" value={f.cantidad_minima_mayorista} onChange={(e) => set("cantidad_minima_mayorista", e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder={String(CANTIDAD_MAYORISTA_DEFECTO)} className="h-8 w-16 rounded-lg border border-slate-200 bg-white px-2 text-right text-sm tabular-nums text-slate-800 outline-none focus:border-[var(--brand)]" />
                    unidades
                  </span>
                ) : null}
              </label>
              <label className="block">
                <span className={ET}>Precio distribuidor <span className="font-normal text-slate-400">(opcional)</span></span>
                <MontoInput decimals={false} value={f.precio_distribuidor} onChange={(v) => set("precio_distribuidor", v)} className={NUM} placeholder="—" />
                {f.precio_distribuidor > 0 ? (
                  <span className="mt-1.5 flex items-center gap-2 text-xs text-slate-500">
                    Se aplica desde
                    <input inputMode="numeric" aria-label="Unidades desde las que se aplica el precio distribuidor" value={f.cantidad_minima_distribuidor} onChange={(e) => set("cantidad_minima_distribuidor", e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder={String(CANTIDAD_DISTRIBUIDOR_DEFECTO)} className="h-8 w-16 rounded-lg border border-slate-200 bg-white px-2 text-right text-sm tabular-nums text-slate-800 outline-none focus:border-[var(--brand)]" />
                    unidades
                  </span>
                ) : null}
              </label>
            </div>
            {cantidadesMal ? (
              <p role="alert" className="mt-1.5 text-xs font-medium text-red-600">El precio distribuidor tiene que aplicarse desde más unidades que el mayorista ({desdeMayorista}).</p>
            ) : null}
            {mayoristaMayor || distribuidorMayor ? (
              <p role="alert" className="mt-1.5 text-xs font-medium text-red-600">
                El precio {mayoristaMayor && distribuidorMayor ? "mayorista y el distribuidor no pueden" : mayoristaMayor ? "mayorista no puede" : "distribuidor no puede"} ser mayor al precio de venta ({gs(f.precio_venta)}).
              </p>
            ) : null}

            <div className="mt-3 grid grid-cols-[120px_1fr] items-end gap-3">
              <label className="block">
                <span className={ET}>Descuento</span>
                <div className="relative">
                  <input inputMode="numeric" value={f.descuento_pct} onChange={(e) => set("descuento_pct", e.target.value.replace(/\D/g, "").slice(0, 3))} enterKeyHint="next" className={`${NUM} pr-8`} placeholder="0" />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span>
                </div>
              </label>
              <p className="pb-2.5 text-xs text-slate-500">
                {desc > 0 ? (
                  <>
                    Se aplica solo en la caja. Precio final <strong className="tabular-nums text-slate-800">{gs(precioFinal)}</strong>
                    {margenFinal != null ? <span className={`ml-1 font-semibold ${margenFinal >= 20 ? "text-slate-600" : "text-red-600"}`}>· margen {margenFinal.toFixed(1).replace(".", ",")} %</span> : null}
                  </>
                ) : (
                  "Se aplica solo al vender en la caja."
                )}
              </p>
            </div>
            </>) : null}
          </Bloque>

          {/* ── Proveedores y costos (solo al editar) ──────────────────────── */}
          {editando && producto ? (
            <Bloque titulo="Proveedores y costos">
              <HistorialCostos productoId={producto.id} unidad={producto.unidad_medida ?? "Unidad"} />
            </Bloque>
          ) : null}

          {/* ── Stock ────────────────────────────────────────────────────── */}
          <Bloque titulo="Stock">
            <div className="space-y-2">
              {esMenu ? (
                <p className="rounded-xl border border-orange-200 bg-orange-50 px-3 py-2.5 text-xs text-orange-800">
                  <strong>Sin stock propio.</strong> Al venderse descuenta los ingredientes de su receta del depósito de la caja; si falta alguno, no se vende.
                </p>
              ) : (
                <Interruptor checked={f.controla_stock} onChange={(v) => setF((p) => ({ ...p, controla_stock: v, controla_lotes: v ? p.controla_lotes : false }))} label="Controla stock"
                  detalle={esMP ? "Descuenta al usarse en las recetas y avisa cuando queda por debajo del mínimo." : "Descuenta al vender y avisa cuando queda por debajo del mínimo."} />
              )}
              {conStock ? (
                <Interruptor checked={f.controla_lotes} onChange={(v) => set("controla_lotes", v)} label="Controla lotes y vencimiento"
                  detalle="Perecibles: cada compra pide lote y vencimiento; se usa primero el que vence antes y no se usan los vencidos." />
              ) : null}
              {!esMP ? (
                <>
                  <Interruptor checked={f.es_vendible} onChange={(v) => set("es_vendible", v)} label="Se vende en caja" detalle="Aparece en el buscador de la caja." />
                  {conMesas ? <Interruptor checked={!!enMenu} onChange={(v) => setEnMenu(v)} label="En el menú QR"
                    detalle={enMenu === null ? "Cargando…" : "Sale en el menú que abren los clientes con el QR de las mesas (con su foto y precio)."} /> : null}
                </>
              ) : (
                <p className="rounded-xl border border-lime-200 bg-lime-50 px-3 py-2.5 text-xs text-lime-900">
                  <strong>No se vende:</strong> no aparece en la caja, en presupuestos ni en el menú QR. Se compra y se usa en las recetas.
                </p>
              )}
              {!esMP && conMesas && enMenu && estaciones?.length ? (
                <div className="rounded-xl border border-slate-200 px-3 py-2.5">
                  <span className={ET}>Estación de cocina</span>
                  <Select
                    value={estacion ?? ""}
                    onChange={setEstacion}
                    disabled={estacion === null}
                    block
                    etiqueta="Estación de cocina"
                    options={[
                      ["", estacion === null ? "Cargando…" : `La de su categoría (${estacionCategoria ? nombreEstacion(estacionCategoria) : "Cocina general"})`],
                      ...estaciones.filter((e) => e.activa || e.id === estacion).map((e): [string, string] => [e.id, `${nombreEstacion(e)}${e.activa ? "" : " (inactiva)"}`]),
                    ]}
                  />
                  <p className="mt-1 text-[11px] text-slate-400">Dónde se prepara cuando lo piden por el QR. Elegí una solo si es distinta a la de su categoría (ej. la pizza en Pizzería).</p>
                </div>
              ) : null}
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {!esMenu ? (
                <label className="block">
                  <span className={ET}>Stock mínimo</span>
                  <input inputMode="decimal" enterKeyHint="next" disabled={!conStock} value={f.stock_minimo} onChange={(e) => set("stock_minimo", e.target.value.replace(/[^\d.]/g, ""))} className={NUM} placeholder="0" />
                </label>
              ) : null}
              {esMP ? (
                <div className="block">
                  <span className={ET}>Unidad</span>
                  <div role="radiogroup" aria-label="Unidad de medida" className="grid grid-cols-5 gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
                    {UNIDADES_MP.map((u) => (
                      <button key={u} type="button" role="radio" aria-checked={f.unidad_medida === u} onClick={() => set("unidad_medida", u)}
                        className="rounded-lg py-2 text-sm font-semibold transition max-sm:min-h-10"
                        style={f.unidad_medida === u ? { backgroundColor: "#fff", color: BRAND, boxShadow: "0 1px 2px rgba(15,23,42,.08)" } : { color: "#64748b" }}>
                        {u === "Unidad" ? "Unid." : u}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">El stock y el costo van en esta unidad; la receta convierte g↔kg y ml↔l.</p>
                </div>
              ) : (
                <div className="block">
                  <span className={ET}>Unidad</span>
                  {unidadLibre ? (
                    <>
                      <input autoFocus enterKeyHint="next" value={f.unidad_medida} onChange={(e) => set("unidad_medida", e.target.value)} className={INPUT} placeholder="Escribí la unidad" />
                      <button type="button" onClick={() => { setUnidadLibre(false); set("unidad_medida", "Unidad"); }} className="mt-1 min-h-9 text-xs font-medium text-[var(--brand)] hover:underline max-sm:min-h-11">Elegir de la lista</button>
                    </>
                  ) : (
                    <Select block etiqueta="Unidad" value={f.unidad_medida || "Unidad"} buscador
                      options={[...UNIDADES, ...(f.unidad_medida && !UNIDADES.includes(f.unidad_medida) ? [f.unidad_medida] : [])].map((u): [string, string] => [u, u]).concat([[OTRA_UNIDAD, "Otra: escribirla"]])}
                      onChange={(v) => { if (v === OTRA_UNIDAD) { setUnidadLibre(true); set("unidad_medida", ""); } else set("unidad_medida", v); }} />
                  )}
                </div>
              )}
            </div>

            {/* Alta: stock inicial documentado (ajuste de inventario inicial en un depósito). */}
            {!editando && conStock ? (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                <p className="text-xs font-semibold text-slate-700">Stock inicial <span className="font-normal text-slate-400">(opcional)</span></p>
                <div className="mt-2 grid grid-cols-[110px_1fr] gap-3">
                  <label className="block">
                    <span className={ET}>Cantidad</span>
                    <input inputMode="decimal" enterKeyHint="next" value={stockIni.cantidad} onChange={(e) => setStockIni((p) => ({ ...p, cantidad: e.target.value.replace(/[^\d.]/g, "") }))} className={`${NUM} bg-white`} placeholder="0" />
                  </label>
                  <div>
                    <span className={ET}>Depósito</span>
                    <Select value={depositoInicial} onChange={(v) => setStockIni((p) => ({ ...p, deposito: v }))} block etiqueta="Depósito del stock inicial"
                      options={deps.datos ? opcionesDepositos(deps.datos) : [["", "Cargando depósitos…"]]} />
                  </div>
                </div>
                {conLotes && cantInicial > 0 ? (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block">
                      <span className={ET}>N° de lote <span className="font-normal text-slate-400">(editable)</span></span>
                      <input enterKeyHint="next" autoCapitalize="characters" autoComplete="off" value={stockIni.lote} onChange={(e) => setStockIni((p) => ({ ...p, lote: e.target.value.slice(0, 40) }))} className={`${INPUT} uppercase tabular-nums`} />
                    </label>
                    <div className="block">
                      <span className={ET}>Vencimiento *</span>
                      <SelectorFecha block min={hoyPY()} etiqueta="Vencimiento del lote" value={stockIni.vencimiento} onChange={(v) => setStockIni((p) => ({ ...p, vencimiento: v }))} />
                    </div>
                  </div>
                ) : null}
                <p className="mt-2 text-[11px] text-slate-500">
                  {cantInicial > 0
                    ? <>Queda registrado como <strong>ajuste de inventario inicial</strong> (AJ-) en ese depósito, con fecha, usuario y costo.</>
                    : "Si ya tenés unidades, cargalas acá: quedan como ajuste de inventario inicial. Si no, el stock entra con la primera compra."}
                </p>
              </div>
            ) : null}
            {editando && conLotes && !producto?.controla_lotes && Number(producto?.stock_actual ?? 0) > 0 ? (
              <p className="mt-2 rounded-lg bg-[var(--brand-50)] px-3 py-2 text-xs text-slate-600">
                Las {Number(producto?.stock_actual).toLocaleString("es-PY")} unidades que ya tiene quedan como <strong>sin lote</strong> en cada depósito. Desde ahora, cada compra pide lote y vencimiento.
              </p>
            ) : null}
          </Bloque>

          {/* ── Stock por depósito (al editar): solo lectura; se mueve con documentos ── */}
          {editando && producto && producto.controla_stock && conStock ? (
            <Bloque titulo="Stock por depósito" extra={producto.controla_lotes ? <Link href="/inventario/vencimientos" className="text-xs font-semibold text-[var(--brand)] hover:underline">Ver vencimientos</Link> : null}>
              <StockDepositosProducto productoId={producto.id} unidad={producto.unidad_medida ?? "Unidad"} puedeEditar={esAdmin && !soloLectura} />
            </Bloque>
          ) : null}

          {/* ── Costo por compra (capas PEPS, receta 79): cuánto queda de cada compra ── */}
          {editando && producto && producto.controla_stock && conStock && verCostos ? (
            <Bloque titulo="Costo por compra">
              <CostoPorCompra productoId={producto.id} unidad={producto.unidad_medida ?? "Unidad"} />
            </Bloque>
          ) : null}
        </fieldset>
        {error ? <p className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700">{error}</p> : null}
      </form>
    </Contenedor>
  );
}

/** Botón "Generar" pegado al campo, con texto: el usuario ve qué hace sin adivinar. */
/** Cuántas etiquetas y si van con precio; abre la hoja lista para imprimir. */
function ModalImprimirCodigo({ nombre, codigo, precio, onClose }: { nombre: string; codigo: string; precio: number; onClose: () => void }) {
  const [cantidad, setCantidad] = useState("1");
  const [conPrecio, setConPrecio] = useState(precio > 0);
  const [error, setError] = useState<string | null>(problemaCodigo(codigo));
  function imprimir() {
    const p = problemaCodigo(codigo);
    if (p) return setError(p);
    const n = Math.max(1, Math.min(500, Number.parseInt(cantidad, 10) || 1));
    // La ventana se abre dentro del click para que el navegador no la bloquee.
    const w = window.open("", "_blank");
    if (!w) return setError("El navegador bloqueó la ventana de impresión: permití las ventanas emergentes para este sitio.");
    w.document.open();
    w.document.write(hojaEtiquetas({ nombre, codigo, precio: conPrecio ? precio : null }, n));
    w.document.close();
    onClose();
  }
  return (
    <CapaModal onClose={onClose} z="z-[140]">
      <div role="dialog" aria-modal="true" aria-label="Imprimir código de barras" onClick={(e) => e.stopPropagation()}
        className={`flex w-full max-w-sm ${ALTO_MAX_MODAL} flex-col overflow-hidden rounded-2xl bg-white shadow-2xl`} style={{ animation: "modal-pop 0.18s cubic-bezier(0.16,1,0.3,1)" }}>
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900">Imprimir código de barras</h3>
            <p className="mt-0.5 truncate text-xs text-slate-500">{nombre.trim() || "Producto"} · <span className="tabular-nums">{codigo.trim()}</span></p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <label className="block">
            <span className={ET}>Cantidad de etiquetas</span>
            <input autoFocus type="number" inputMode="numeric" min={1} max={500} value={cantidad}
              onChange={(e) => setCantidad(e.target.value.replace(/\D/g, "").slice(0, 3))}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); imprimir(); } }}
              className={`${INPUT} tabular-nums`} />
          </label>
          {precio > 0 ? (
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={conPrecio} onChange={(e) => setConPrecio(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
              Con el precio ({gs(precio)})
            </label>
          ) : null}
          <p className="text-[11px] text-slate-400">Etiquetas de 50 × 30 mm. En una impresora común salen en grilla para recortar.</p>
          {error ? <p role="alert" className="text-xs font-medium text-red-600">{error}</p> : null}
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancelar</button>
          <button type="button" onClick={imprimir} disabled={!!problemaCodigo(codigo)} className="inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-40" style={{ backgroundColor: BRAND }}>
            <Printer className="h-4 w-4" />Imprimir
          </button>
        </div>
      </div>
    </CapaModal>
  );
}

function BotonGenerar({ onClick, cargando }: { onClick: () => void; cargando: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={cargando}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--brand)] px-3.5 text-sm font-semibold max-sm:min-h-11 max-sm:px-3 text-[var(--brand)] transition hover:bg-[var(--brand-50)] disabled:opacity-60">
      {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
      Generar
    </button>
  );
}

function Bloque({ titulo, extra, children }: { titulo: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3 border-b border-slate-100 pb-2">
        <h3 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
          <span className="block h-3.5 w-1 rounded-full" style={{ backgroundColor: BRAND }} />
          {titulo}
        </h3>
        {extra}
      </div>
      {children}
    </section>
  );
}

function Interruptor({ checked, onChange, label, detalle }: { checked: boolean; onChange: (v: boolean) => void; label: string; detalle: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2.5 text-left transition hover:bg-slate-50">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-slate-800">{label}</span>
        <span className="block text-[11px] text-slate-400">{detalle}</span>
      </span>
      <span className="relative h-5 w-9 shrink-0 rounded-full transition-colors" style={{ backgroundColor: checked ? BRAND : "#cbd5e1" }}>
        <span className="absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all" style={{ left: checked ? 18 : 2 }} />
      </span>
    </button>
  );
}

/**
 * Alta rápida de una categoría (o de una subcategoría dentro de `madre`) sin salir del producto.
 * No es un <form>: está dentro del formulario del producto y un submit lo guardaría también.
 */
function NuevaCategoriaModal({ madre, onClose, onCreada }: { madre: Categoria | null; onClose: () => void; onCreada: (c: Categoria) => void }) {
  const [nombre, setNombre] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titulo = madre ? "Nueva subcategoría" : "Nueva categoría";
  async function crear() {
    if (!nombre.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch<{ categoria: Categoria }>("/api/inventario/categorias", {
        method: "POST",
        body: JSON.stringify({ nombre: nombre.trim(), descripcion: descripcion.trim() || null, parent_id: madre?.id ?? null }),
      });
      onCreada(r.categoria);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  const alEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); void crear(); } };
  return (
    <CapaModal onClose={busy ? undefined : onClose} z="z-[140]">
      <div role="dialog" aria-modal="true" aria-label={titulo} onClick={(e) => e.stopPropagation()}
        className={`flex w-full max-w-md ${ALTO_MAX_MODAL} flex-col overflow-hidden rounded-2xl bg-white shadow-2xl`} style={{ animation: "modal-pop 0.18s cubic-bezier(0.16,1,0.3,1)" }}>
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900">{titulo}</h3>
            <p className="mt-0.5 text-xs text-slate-500">{madre ? <>Queda dentro de <b>{madre.nombre}</b> y elegida en el producto.</> : "Queda elegida en el producto."}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <label className="block">
            <span className={ET}>Nombre *</span>
            <input autoFocus value={nombre} onChange={(e) => setNombre(e.target.value.slice(0, 80))} onKeyDown={alEnter} className={INPUT} placeholder={madre ? "Ej: Tornillos" : "Ej: Ferretería"} />
          </label>
          <label className="block">
            <span className={ET}>Descripción <span className="font-normal text-slate-400">(opcional)</span></span>
            <input value={descripcion} onChange={(e) => setDescripcion(e.target.value.slice(0, 300))} onKeyDown={alEnter} className={INPUT} />
          </label>
          {error ? <p role="alert" className="text-xs font-medium text-red-600">{error}</p> : null}
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancelar</button>
          <button type="button" onClick={() => void crear()} disabled={busy || !nombre.trim()} className="inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-40" style={{ backgroundColor: BRAND }}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{busy ? "Creando…" : madre ? "Crear subcategoría" : "Crear categoría"}
          </button>
        </div>
      </div>
    </CapaModal>
  );
}

/** Panel lateral (Inventario) o modal centrado (alta rápida desde Compras). */
function Contenedor({ modal, titulo, subtitulo, onClose, footer, children }: {
  modal: boolean; titulo: string; subtitulo?: string; onClose: () => void; footer?: React.ReactNode; children: React.ReactNode;
}) {
  if (!modal) return <Drawer titulo={titulo} subtitulo={subtitulo} onClose={onClose} footer={footer}>{children}</Drawer>;
  return (
    <CapaModal onClose={onClose} z="z-[120]">
      <div role="dialog" aria-modal="true" aria-label={titulo}
        className={`flex w-full max-w-2xl ${ALTO_MAX_MODAL} flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-[var(--brand-400)]/15`}
        style={{ animation: "modal-pop 0.18s cubic-bezier(0.16,1,0.3,1)" }}>
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 py-3 pl-4 pr-2 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 sm:text-lg">{titulo}</h2>
            {subtitulo ? <p className="mt-0.5 text-xs text-slate-500">{subtitulo}</p> : null}
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="inline-flex shrink-0 items-center justify-center rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 max-sm:h-11 max-sm:w-11">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">{children}</div>
        {footer ? <div className="pb-safe flex shrink-0 items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-3 sm:px-6 sm:py-3.5">{footer}</div> : null}
      </div>
    </CapaModal>
  );
}
