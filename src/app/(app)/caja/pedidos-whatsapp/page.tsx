"use client";

/**
 * /caja/pedidos-whatsapp — Pedidos que tomó el bot vendedor por WhatsApp (receta 172).
 * Arriba los que esperan ("Por preparar"): qué pidió, entrega (envío con dirección y mapa, o retiro),
 * forma de pago y el comprobante de la transferencia con lo que leyó la IA. La tienda lo prepara y
 * toca "Enviar a caja": desde ahí es un pedido de mostrador más (la caja lo cobra en Nueva venta,
 * se hace la venta y se descuenta el stock). Abajo, los de los últimos 7 días.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BarChart3, Bike, CheckCircle2, ChevronDown, Columns3, List, Loader2, Package, MapPin, MessageCircle, Receipt, Route, RotateCw, Search, Send, Store, TriangleAlert, Truck, X } from "lucide-react";
import { ALTO_MAX_MODAL, CapaModal } from "@/components/CapaModal";
import { DndContext, DragOverlay, PointerSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { apiFetch } from "@/lib/api/client-fetch";
import { useFuncion } from "@/lib/sesion/ContextoUsuario";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { fechaHora } from "@/lib/fecha/paraguay";
import { formatGs } from "@/modules/caja/lib";
import { BOTON, BOTON_PRIMARIO } from "@/modules/rrhh/ui";
import { ArmarRuta, Deliverys, HojasDeRuta } from "@/modules/pedidos-mostrador/RutasDelivery";
import { Encomiendas } from "@/modules/pedidos-mostrador/Encomiendas";
import { ResumenDiario } from "@/modules/pedidos-mostrador/ResumenDiario";
import { clienteConfig } from "@/cliente.config";
import { ESTADOS_PEDIDO_MOSTRADOR, type HojaDeRuta, type Repartidor, type PedidoMostrador } from "@/modules/pedidos-mostrador/tipos";

type Lista = { ahora: string; pedidos: PedidoMostrador[]; rutas?: HojaDeRuta[]; repartidores?: Repartidor[] };
const cantTxt = (n: number) => Number(n).toLocaleString("es-PY", { maximumFractionDigits: 3 });
const mapa = (u: string) => {
  const m = u.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  return m ? `https://www.google.com/maps?q=${m[1]},${m[2]}` : null;
};

/** Un control de la verificación del comprobante (receta 181): ✓ verde o ✗ ámbar. */
function Control({ ok, texto }: { ok: boolean; texto: string }) {
  return (
    <li className={`flex items-start gap-1 ${ok ? "text-emerald-700" : "text-amber-800"}`}>
      {ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
      <span className="[overflow-wrap:anywhere]">{texto}</span>
    </li>
  );
}

/** Por transferencia y sin comprobante: el pedido está reservado, todavía no confirmado (se confirma al pagar). */
const esReservado = (p: PedidoMostrador) =>
  p.estado === "whatsapp" && p.whatsapp?.forma_pago === "transferencia" && p.whatsapp?.pago_estado !== "comprobante";

function TarjetaPedido({ p, onCambio, linkRuta }: { p: PedidoMostrador; onCambio: () => void; linkRuta?: string | null }) {
  const w = p.whatsapp;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [anulando, setAnulando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const est = ESTADOS_PEDIDO_MOSTRADOR[p.estado] ?? ESTADOS_PEDIDO_MOSTRADOR.whatsapp;
  const esperando = p.estado === "whatsapp";
  const reservado = esReservado(p);
  const lect = w?.comprobante_lectura ?? null;
  const ver = lect?.verificacion ?? null;
  const etiqueta = reservado
    ? { texto: "Reservado · esperando el pago", clase: "bg-amber-50 text-amber-800 ring-amber-200" }
    : esperando && ver && !ver.ok
      ? { texto: "Revisar el pago", clase: "bg-rose-50 text-rose-700 ring-rose-200" }
      : esperando && ver?.ok
        ? { texto: "Pago verificado · por preparar", clase: "bg-emerald-50 text-emerald-800 ring-emerald-200" }
        : est;
  const montoOk = ver ? ver.monto : lect?.monto != null && Number(lect.monto) >= Number(p.total);

  const pagoPendiente = esperando && w?.forma_pago === "transferencia" && !ver?.ok;
  const [aprobando, setAprobando] = useState(false);

  async function accion(a: "a_caja" | "anular" | "aprobar_pago" | "entregado" | "no_entregado") {
    setBusy(a);
    setError(null);
    try {
      if (a === "a_caja" || a === "aprobar_pago" || a === "entregado" || a === "no_entregado") await apiFetch(`/api/pedidos-mostrador/whatsapp/${p.id}`, { method: "POST", body: JSON.stringify({ accion: a }) });
      else await apiFetch(`/api/pedidos-mostrador/${p.id}/anular`, { method: "POST", body: JSON.stringify({ motivo: motivo.trim() || null }) });
      setAnulando(false);
      setAprobando(false);
      onCambio();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-lg font-bold text-slate-900">{p.etiqueta}<span className="ml-2 text-sm font-semibold text-slate-700">{p.cliente?.nombre ?? "Sin nombre"}</span></p>
          <p className="text-xs text-slate-500">{fechaHora(p.creado_at)}{w?.telefono ? ` · +${w.telefono}` : ""}</p>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${etiqueta.clase}`}>{etiqueta.texto}</span>
      </div>

      <ul className="space-y-1 text-sm text-slate-700">
        {p.items.map((i) => (
          <li key={i.id} className="flex justify-between gap-3">
            <span className="min-w-0"><b className="tabular-nums">{cantTxt(i.cantidad)}</b> × {i.nombre}</span>
            <span className="shrink-0 tabular-nums">{formatGs(i.total)}</span>
          </li>
        ))}
        <li className="flex justify-between gap-3 border-t border-slate-100 pt-1 font-bold text-slate-900"><span>Total</span><span className="tabular-nums">{formatGs(p.total)}</span></li>
      </ul>
      {p.nota ? <p className="rounded-xl bg-slate-50 p-2 text-sm text-slate-700">Nota: {p.nota}</p> : null}

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="min-w-0 rounded-xl border border-slate-200 p-3 text-sm">
          <p className="flex items-center gap-1.5 font-semibold text-slate-800">{w?.entrega === "envio" ? <><Truck className="h-4 w-4" /> Envío</> : <><Store className="h-4 w-4" /> Retira en el local</>}</p>
          {w?.entrega === "envio" ? (
            <>
              {w.direccion ? <p className="mt-1 text-slate-600 [overflow-wrap:anywhere]">{coordenadasCortas(w.direccion)}</p> : null}
              {w.ubicacion && mapa(w.ubicacion) ? (
                <a href={mapa(w.ubicacion)!} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 font-semibold text-[var(--brand)]"><MapPin className="h-4 w-4" /> Ver ubicación</a>
              ) : null}
            </>
          ) : null}
        </div>
        <div className="min-w-0 rounded-xl border border-slate-200 p-3 text-sm">
          <p className="flex items-center gap-1.5 font-semibold text-slate-800"><Receipt className="h-4 w-4" /> {w?.forma_pago === "transferencia" ? "Transferencia" : "Paga al recibir"}</p>
          {w?.forma_pago === "transferencia" ? (
            w.pago_estado === "comprobante" ? (
              <div className="mt-1 space-y-1 text-slate-600">
                {w.comprobante_url ? <a href={w.comprobante_url} target="_blank" rel="noreferrer" className="font-semibold text-[var(--brand)]">Ver comprobante</a> : <p>Comprobante recibido</p>}
                {ver?.manual ? (
                  <p className="flex items-center gap-1 font-semibold text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" /> Pago aprobado a mano{ver.aprobado_por ? ` por ${ver.aprobado_por}` : ""}
                  </p>
                ) : ver ? (
                  <>
                    <p className={`flex items-center gap-1 font-semibold ${ver.ok ? "text-emerald-700" : "text-amber-800"}`}>
                      {ver.ok ? <><CheckCircle2 className="h-4 w-4" /> Comprobante verificado</> : <><TriangleAlert className="h-4 w-4" /> Revisar comprobante</>}
                    </p>
                    {ver.legible ? (
                      <ul className="space-y-0.5 text-xs">
                        <Control ok={ver.monto} texto={`Monto ${ver.monto_leido != null ? formatGs(Number(ver.monto_leido)) : "sin leer"}${ver.monto_esperado != null ? ` (corresponde ${formatGs(Number(ver.monto_esperado))}${ver.sena_pct && ver.sena_pct < 100 ? `, seña ${ver.sena_pct}%` : ""})` : ""}`} />
                        <Control ok={ver.fecha} texto={`Fecha ${lect?.fecha ?? "sin leer"}`} />
                        <Control ok={ver.destino} texto="Cuenta de destino de la tienda" />
                        <Control ok={ver.referencia} texto={ver.repetida ? `Op. ${lect?.referencia ?? ""} ya usada en otro pedido` : `Op. ${lect?.referencia ?? "sin leer"}`} />
                      </ul>
                    ) : <p className="text-xs text-amber-800">{ver.motivos[0] ?? "No se pudo leer"}</p>}
                  </>
                ) : lect?.monto != null ? (
                  <p className={montoOk ? "text-emerald-700" : "text-amber-800"}>
                    Leído: {formatGs(Number(lect.monto))}{lect.fecha ? ` · ${lect.fecha}` : ""}{lect.referencia ? ` · op. ${lect.referencia}` : ""}{montoOk ? "" : " (no alcanza el total)"}
                  </p>
                ) : lect?.es_comprobante === false ? <p className="text-amber-800">La imagen no parece un comprobante</p> : null}
                <p className="text-xs text-slate-500">Igual confirmalo en el banco antes de entregar.</p>
              </div>
            ) : <p className="mt-1 text-amber-800">Esperando el comprobante</p>
          ) : null}
        </div>
      </div>

      {p.entrega_ruta ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-100 bg-blue-50/50 p-3">
          <EntregaTexto p={p} />
          {linkRuta ? <a href={linkRuta} target="_blank" rel="noreferrer" className={`${BOTON} max-sm:w-full`}><Route className="h-4 w-4" /> Abrir hoja de ruta</a> : null}
        </div>
      ) : null}
      {p.entregado ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-100 bg-emerald-50/60 p-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Entregado · marcado a mano{p.entregado.por ? ` por ${p.entregado.por}` : ""} el {fechaHora(p.entregado.at)}</p>
          <button type="button" className={`${BOTON} max-sm:w-full`} onClick={() => void accion("no_entregado")} disabled={!!busy}>
            {busy === "no_entregado" ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />} Deshacer
          </button>
        </div>
      ) : null}
      {p.estado === "cobrado" && p.venta ? <p className="text-sm text-emerald-700">Cobrado · venta {p.venta.numero}</p> : null}
      {p.estado === "anulado" ? <p className="text-sm text-slate-500">Anulado{p.motivo_anulacion ? `: ${p.motivo_anulacion}` : ""}</p> : null}
      {p.estado === "en_caja" ? <p className="text-sm text-sky-800">En caja: se cobra en Nueva venta › Pedidos por cobrar.</p> : null}
      {error ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}

      {anulando ? (
        <div className="space-y-2 rounded-xl bg-rose-50 p-3">
          <input className="min-h-11 w-full rounded-xl border border-rose-200 bg-white px-3 text-sm" placeholder="Motivo (opcional)" value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BOTON} onClick={() => setAnulando(false)} disabled={!!busy}>Volver</button>
            <button type="button" className={`${BOTON} border-rose-300 text-rose-700`} onClick={() => void accion("anular")} disabled={!!busy}>
              {busy === "anular" ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />} Anular pedido
            </button>
          </div>
        </div>
      ) : aprobando ? (
        <div className="space-y-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
          <p><b>¿Recibiste el pago de {p.etiqueta}?</b> Lo damos por confirmado y le avisamos al cliente por WhatsApp.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BOTON} onClick={() => setAprobando(false)} disabled={!!busy}>Cancelar</button>
            <button type="button" className={BOTON_PRIMARIO} onClick={() => void accion("aprobar_pago")} disabled={!!busy}>
              {busy === "aprobar_pago" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Sí, aprobar el pago
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {w?.conversacion_id ? (
            <Link href={`/conversaciones?c=${w.conversacion_id}`} className={`${BOTON} max-sm:flex-1`}><MessageCircle className="h-4 w-4" /> Abrir chat</Link>
          ) : null}
          {p.estado !== "anulado" && !p.entregado && p.entrega_ruta?.estado !== "entregado" && !p.encomienda?.despachada_at ? (
            <button type="button" className={`${BOTON} max-sm:flex-1 border-emerald-200 text-emerald-700`} onClick={() => void accion("entregado")} disabled={!!busy}>
              {busy === "entregado" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Marcar entregado
            </button>
          ) : null}
          {esperando ? (
            <>
              <button type="button" className={`${BOTON} max-sm:flex-1`} onClick={() => setAnulando(true)} disabled={!!busy}><X className="h-4 w-4" /> Anular</button>
              {pagoPendiente ? (
                <button type="button" className={`${BOTON_PRIMARIO} max-sm:w-full`} onClick={() => setAprobando(true)} disabled={!!busy}>
                  <CheckCircle2 className="h-4 w-4" /> Aprobar pago
                </button>
              ) : (
                <button type="button" className={`${BOTON_PRIMARIO} max-sm:w-full`} onClick={() => void accion("a_caja")} disabled={!!busy}>
                  {busy === "a_caja" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviar a caja
                </button>
              )}
            </>
          ) : null}
        </div>
      )}
    </article>
  );
}

/** "-25.34157943725586,-57.575164794921875" → "-25.34158, -57.57516": la ubicación de WhatsApp no desborda la tarjeta. */
const coordenadasCortas = (t: string) => t.replace(/(-?\d{1,3}\.\d{5})\d+\s*,\s*(-?\d{1,3}\.\d{5})\d+/g, "$1, $2");

/** Botón liviano de la barra de arriba (consultas). */
const CHIP_BARRA = "inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-slate-700 hover:bg-slate-100 max-sm:flex-1 max-sm:justify-center";

// ── Kanban ───────────────────────────────────────────────────────────────────
type ColumnaId = "pago" | "revisar" | "sin_ubicacion" | "preparar" | "encomiendas" | "reparto" | "entregado" | "caja";
const COLUMNAS: { id: ColumnaId; titulo: string; ayuda: string; color: string }[] = [
  { id: "pago", titulo: "Esperando pago", ayuda: "Falta el comprobante. Pasan solos cuando llega.", color: "#f59e0b" },
  { id: "revisar", titulo: "Revisar pago", ayuda: "Llegó el comprobante pero algo no coincide.", color: "#e11d48" },
  { id: "sin_ubicacion", titulo: "Sin ubicación", ayuda: "Ya pagaron pero no mandaron su ubicación: pedísela por el chat. Pasan solos a Por preparar cuando llega.", color: "#0891b2" },
  { id: "preparar", titulo: "Por preparar", ayuda: "Pago listo: preparalo y mandalo a reparto (o a caja si retira).", color: "#7c3aed" },
  { id: "encomiendas", titulo: "Encomiendas", ayuda: "Pagadas, van por transportadora. Arrastralas a Entregados cuando las despaches.", color: "#d97706" },
  { id: "reparto", titulo: "En reparto", ayuda: "En la hoja de ruta del delivery. Él los marca En camino desde su link.", color: "#2563eb" },
  { id: "entregado", titulo: "Entregados", ayuda: "Los marcó el delivery, la encomienda ya se despachó o los pasaste a mano (arrastrá cualquier pedido acá). Últimos 7 días.", color: "#059669" },
  { id: "caja", titulo: "Caja", ayuda: "Retiros en el local: la caja los cobra en Nueva venta.", color: "#0284c7" },
];

/** En qué columna va un pedido (null = anulado o vencido: van aparte). */
const sinAcentos = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/**
 * Buscador del tablero: por nombre (sin importar acentos), teléfono ("0981 772 872" o "595981…") o número
 * de pedido ("P-0052", "0052", "52").
 */
function coincide(p: PedidoMostrador, q: string): boolean {
  const t = sinAcentos(q.trim());
  const nombre = sinAcentos(p.cliente?.nombre ?? "");
  if (t.split(/\s+/).every((w) => nombre.includes(w))) return true;
  const etiqueta = sinAcentos(p.etiqueta ?? "");
  if (etiqueta.includes(t)) return true;
  const dig = t.replace(/\D/g, "");
  if (!dig) return false;
  if (/^p?-?\s*\d{1,5}$/.test(t) && Number(dig) === Number((p.etiqueta ?? "").replace(/\D/g, ""))) return true;
  const tel = (p.whatsapp?.telefono ?? "").replace(/\D/g, "");
  const buscado = dig.startsWith("0") ? dig.slice(1) : dig;
  return dig.length >= 4 && tel.includes(buscado);
}

function columnaDe(p: PedidoMostrador): ColumnaId | null {
  const c = columnaBase(p);
  // Pagado, con nuestro delivery y sin la ubicación del cliente: no puede salir a reparto todavía.
  if (c === "preparar" && p.whatsapp?.entrega === "envio" && !p.encomienda && !p.whatsapp?.ubicacion?.trim()) return "sin_ubicacion";
  return c;
}

function columnaBase(p: PedidoMostrador): ColumnaId | null {
  if (p.estado === "anulado") return null;
  // Entregado a mano (receta 207): gana sobre todo lo demás.
  if (p.entregado) return "entregado";
  const e = p.entrega_ruta;
  // "Vencido" es de los pedidos de mostrador (quedó en caja de un día para otro): uno de WhatsApp que ya
  // pasó por el delivery sigue en su columna (entregado, o a Por preparar si no se entregó).
  if (p.estado === "vencido") return e?.estado === "entregado" ? "entregado" : e?.estado === "no_entregado" ? "preparar" : null;
  if (e && (e.estado === "asignado" || e.estado === "en_camino")) return "reparto";
  if (e?.estado === "entregado") return "entregado";
  if (p.estado === "whatsapp") {
    if (esReservado(p)) return "pago";
    const ver = p.whatsapp?.comprobante_lectura?.verificacion;
    if (p.whatsapp?.forma_pago === "transferencia" && ver && !ver.ok) return "revisar";
    // Encomienda pagada: su propia columna (no mancha Por preparar); despachada, a Entregados.
    if (p.encomienda) return p.encomienda.despachada_at ? "entregado" : "encomiendas";
    return "preparar";
  }
  // No se pudo entregar: vuelve a Por preparar para salir en otra ruta.
  if (e?.estado === "no_entregado" && p.estado === "en_caja") return "preparar";
  // Con delivery y sin ruta viva (ej. después de anular una ruta): tiene que volver a salir.
  if (p.estado === "en_caja" && p.whatsapp?.entrega === "envio") return "preparar";
  if (p.estado === "en_caja" || p.estado === "cobrado") return "caja";
  return null;
}

/** ¿Puede salir a reparto? (por preparar, con envío y con nuestro delivery: las encomiendas van por transportadora) */
const vaAReparto = (p: PedidoMostrador) => columnaDe(p) === "preparar" && p.whatsapp?.entrega === "envio" && !p.encomienda;

/** Qué pasa al soltar un pedido en otra columna: la acción, o por qué no se puede. */
function movimiento(p: PedidoMostrador, desde: ColumnaId, hacia: ColumnaId): { accion: "aprobar_pago" | "a_caja" | "a_ruta" | "a_preparar" | "despachar" | "entregar" | "desentregar" } | { no: string } {
  // A Entregados se puede pasar desde cualquier columna (la encomienda, como despachada).
  if (hacia === "entregado") return desde === "encomiendas" ? { accion: "despachar" } : { accion: "entregar" };
  // Entregado a mano y lo sacan: vuelve a su columna de antes.
  if (desde === "entregado" && p.entregado) return { accion: "desentregar" };
  if (hacia === "sin_ubicacion") return { no: "Acá pasan solos los pedidos pagados que todavía no mandaron su ubicación." };
  if (desde === "sin_ubicacion") {
    if (hacia === "reparto" || hacia === "preparar") return { no: "Falta la ubicación del cliente: pedísela por el chat. Cuando llega, pasa sola a Por preparar." };
    desde = "preparar";
  }
  if (desde === "encomiendas") return { no: "Es una encomienda: va por transportadora. Cuando la despaches, arrastrala a Entregados." };
  if (hacia === "encomiendas") return { no: "A Encomiendas pasan solas las encomiendas pagadas." };
  if (desde === "caja" && hacia === "preparar") return p.estado === "en_caja" ? { accion: "a_preparar" } : { no: "Ese pedido ya se cobró." };
  if ((desde === "pago" || desde === "revisar") && hacia === "preparar") return { accion: "aprobar_pago" };
  if (desde === "preparar" && hacia === "reparto" && p.encomienda) return { no: "Es una encomienda por transportadora: no va con el delivery. Marcala en Encomiendas pendientes cuando la despachen." };
  if (desde === "preparar" && hacia === "reparto") return p.whatsapp?.entrega === "envio" ? { accion: "a_ruta" } : { no: "Ese pedido es para retirar en el local: mandalo a Caja." };
  if (desde === "preparar" && hacia === "caja") return p.estado === "whatsapp" ? { accion: "a_caja" } : { no: "Ese pedido ya está en caja: mandalo a reparto de nuevo." };
  if ((desde === "pago" || desde === "revisar") && (hacia === "caja" || hacia === "reparto")) return { no: "Primero aprobá el pago: llevalo a Por preparar." };
  if (desde === "reparto") return { no: "Lo maneja el delivery desde su link. Para sacarlo, anulá la hoja de ruta (abajo)." };
  if (hacia === "pago" || hacia === "revisar") return { no: "El pago no vuelve atrás. Si hay un problema, abrí el pedido y anulalo." };
  return { no: "Ese pedido ya no se mueve desde acá." };
}

/** El estado de la entrega, en una línea (detalle del pedido). */
function EntregaTexto({ p }: { p: PedidoMostrador }) {
  const e = p.entrega_ruta!;
  const ruta = `ruta ${e.ruta_numero} · ${e.repartidor}`;
  if (e.estado === "asignado") return <p className="flex items-center gap-1.5 text-sm text-blue-800"><Route className="h-4 w-4" /> En la hoja de ruta ({ruta}), todavía no salió.</p>;
  if (e.estado === "en_camino") return <p className="flex items-center gap-1.5 text-sm font-semibold text-blue-700"><Bike className="h-4 w-4" /> En camino ({ruta}) desde las {fechaHora(e.en_camino_at!).slice(-5)}.</p>;
  if (e.estado === "entregado") return <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Entregado ({ruta}) · {fechaHora(e.entregado_at!)}</p>;
  return <p className="flex items-center gap-1.5 text-sm text-rose-700"><TriangleAlert className="h-4 w-4" /> No se entregó ({ruta}){e.motivo ? `: ${e.motivo}` : ""}. Mandalo en otra ruta.</p>;
}

const haceCuanto = (iso: string) => {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (min < 60) return `hace ${min} min`;
  if (min < 1440) return `hace ${Math.round(min / 60)} h`;
  // Más viejo: día/mes y hora, corto para que entre en la tarjeta ("21/12 17:46").
  return new Date(iso).toLocaleString("es-PY", { timeZone: "America/Asuncion", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "");
};
/** "YVES SAINT LAURENT MYSLF EDP 100ML" → "Yves Saint Laurent Myslf Edp 100ml": más fácil de leer en la tarjeta. */
const legible = (t: string) => (t === t.toUpperCase() ? t.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()) : t);

function estadoPago(p: PedidoMostrador): { texto: string; clase: string } {
  const w = p.whatsapp;
  const ver = w?.comprobante_lectura?.verificacion;
  if (w?.forma_pago !== "transferencia") return { texto: "Paga al recibir", clase: "border-slate-200 bg-slate-50 text-slate-600" };
  if (w.pago_estado !== "comprobante") return { texto: "Sin comprobante", clase: "border-amber-200 bg-amber-50 text-amber-800" };
  if (ver?.ok) return { texto: ver.manual ? "Pago aprobado" : "Pago verificado", clase: "border-emerald-200 bg-emerald-50 text-emerald-700" };
  if (ver) return { texto: "Revisar pago", clase: "border-rose-200 bg-rose-50 text-rose-700" };
  return { texto: "Comprobante recibido", clase: "border-slate-200 bg-slate-50 text-slate-600" };
}

/** La tarjeta del tablero: lo justo para reconocer el pedido. Se arrastra entera; un toque abre el detalle. */
function TarjetaChica({ p, color, onAbrir, enOverlay = false }: { p: PedidoMostrador; color: string; onAbrir?: () => void; enOverlay?: boolean }) {
  const w = p.whatsapp;
  const primero = p.items[0];
  const mas = p.items.length - 1;
  const pago = estadoPago(p);
  return (
    <div onClick={onAbrir} role={onAbrir ? "button" : undefined} tabIndex={onAbrir ? 0 : undefined}
      onKeyDown={(e) => { if (onAbrir && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onAbrir(); } }}
      className={`flex min-h-[150px] cursor-grab flex-col gap-1.5 rounded-xl border border-l-4 border-slate-200 bg-white p-2.5 text-left shadow-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] ${
        enOverlay ? "rotate-1 cursor-grabbing shadow-2xl" : "hover:-translate-y-0.5 hover:shadow-md"}`}
      style={{ borderLeftColor: color }}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="whitespace-nowrap text-sm font-bold text-slate-900">{p.etiqueta}</span>
        <span className="text-[11px] text-slate-400">{haceCuanto(p.creado_at)}</span>
      </div>
      <p className="break-words text-sm font-semibold leading-snug text-slate-700">{p.cliente?.nombre ?? "Sin nombre"}</p>
      <p className="min-h-[2rem] text-xs leading-4 text-slate-500">
        {primero ? `${cantTxt(primero.cantidad)} × ${legible(primero.nombre)}${mas > 0 ? ` y ${mas} más` : ""}` : "Sin productos"}
      </p>
      <div className="mt-auto flex flex-wrap gap-1 pt-1">
        {p.entrega_ruta?.estado === "en_camino" ? (
          <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold leading-4 text-blue-700"><Bike className="h-3 w-3" /> En camino</span>
        ) : p.entrega_ruta?.estado === "asignado" ? (
          <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold leading-4 text-slate-600"><Route className="h-3 w-3 shrink-0" /> <span>{p.entrega_ruta.repartidor} · ruta {p.entrega_ruta.ruta_numero}</span></span>
        ) : p.entrega_ruta?.estado === "no_entregado" && columnaDe(p) === "preparar" ? (
          <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold leading-4 text-rose-700">No entregado</span>
        ) : p.estado === "en_caja" || p.estado === "cobrado" ? (
          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-4 ${p.estado === "cobrado" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-sky-200 bg-sky-50 text-sky-800"}`}>{p.estado === "cobrado" ? "Cobrado" : "Por cobrar en caja"}</span>
        ) : (
          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-4 ${pago.clase}`}>{pago.texto}</span>
        )}
        {p.encomienda ? (
          <span title={`Transportadora${p.encomienda.ciudad ? ` · ${p.encomienda.ciudad}` : ""}`} className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold leading-4 text-amber-800">
            <Package className="h-3 w-3 shrink-0" /> <span>Transportadora{p.encomienda.ciudad ? ` · ${p.encomienda.ciudad}` : ""}</span>
          </span>
        ) : (
          <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium leading-4 text-slate-600">
            {w?.entrega === "envio" ? <><Bike className="h-3 w-3" /> Delivery</> : <><Store className="h-3 w-3" /> Retira</>}
          </span>
        )}
      </div>
      <p className="border-t border-slate-100 pt-1.5 text-right text-sm font-bold tabular-nums text-slate-900">{formatGs(p.total)}</p>
    </div>
  );
}

function TarjetaArrastrable({ p, color, ocupado, onAbrir }: { p: PedidoMostrador; color: string; ocupado: boolean; onAbrir: () => void }) {
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: p.id });
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} className={`${isDragging ? "opacity-30" : ""} ${ocupado ? "pointer-events-none animate-pulse opacity-60" : ""}`}>
      <TarjetaChica p={p} color={color} onAbrir={onAbrir} />
    </div>
  );
}

// ── Vista lista ──────────────────────────────────────────────────────────────
/**
 * Los mismos pedidos del tablero en una tabla (como el modo lista de Neura sistemas): filtro por estado,
 * cantidad de registros, y "Mover a" en cada fila con los mismos pasos que arrastrar en el tablero.
 */
function VistaLista({ pedidos, ocupado, onAbrir, onMover }: {
  pedidos: PedidoMostrador[]; ocupado: string | null; onAbrir: (id: string) => void; onMover: (p: PedidoMostrador, hacia: ColumnaId) => void;
}) {
  const [estado, setEstado] = useState<ColumnaId | "">("");
  const [cuantos, setCuantos] = useState<25 | 50 | 100 | "todos">(50);
  const conColumna = pedidos.map((p) => ({ p, c: columnaDe(p) })).filter((x): x is { p: PedidoMostrador; c: ColumnaId } => x.c !== null);
  const base = estado ? conColumna.filter((x) => x.c === estado) : conColumna;
  const orden = [...base].sort((a, b) => Date.parse(b.p.creado_at) - Date.parse(a.p.creado_at));
  const filas = cuantos === "todos" ? orden : orden.slice(0, cuantos);
  const SELECT = "rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 outline-none focus:border-[var(--brand)]";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500">
        <div className="flex flex-wrap items-center gap-3">
          <span>Mostrando <b className="text-slate-700">{filas.length}</b> de {base.length}</span>
          <label className="flex items-center gap-1.5">Estado:
            <select value={estado} onChange={(e) => setEstado(e.target.value as ColumnaId | "")} className={SELECT}>
              <option value="">Todos</option>
              {COLUMNAS.map((c) => <option key={c.id} value={c.id}>{c.titulo} ({conColumna.filter((x) => x.c === c.id).length})</option>)}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-1.5">Registros:
          <select value={String(cuantos)} onChange={(e) => setCuantos(e.target.value === "todos" ? "todos" : (Number(e.target.value) as 25 | 50 | 100))} className={SELECT}>
            <option value="25">25</option><option value="50">50</option><option value="100">100</option><option value="todos">Todos</option>
          </select>
        </label>
      </div>
      <div className="overflow-auto rounded-2xl border border-slate-200 bg-white shadow-sm lg:max-h-[calc(100dvh-7rem)]">
        <table className="w-full min-w-[56rem] border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur">
            <tr className="text-left text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-4 py-3">Pedido</th><th className="px-3 py-3">Cliente</th><th className="px-3 py-3">Producto</th>
              <th className="px-3 py-3 text-right">Total</th><th className="px-3 py-3">Estado</th><th className="px-3 py-3">Pago</th>
              <th className="px-3 py-3">Entrega</th><th className="px-3 py-3">Fecha</th><th className="px-4 py-3 text-right">Mover a</th>
            </tr>
          </thead>
          <tbody>
            {filas.length === 0 ? (
              <tr><td colSpan={9} className="px-4 py-12 text-center text-slate-400">Sin pedidos</td></tr>
            ) : filas.map(({ p, c }) => {
              const col = COLUMNAS.find((x) => x.id === c)!;
              const pago = estadoPago(p);
              const destinos = COLUMNAS.filter((x) => x.id !== c && !("no" in movimiento(p, c, x.id)));
              const tel = (p.whatsapp?.telefono ?? "").replace(/^595/, "0");
              const primero = p.items[0];
              return (
                <tr key={p.id} onClick={() => onAbrir(p.id)} className={`cursor-pointer border-t border-slate-100 transition-colors hover:bg-slate-50/70 ${ocupado === p.id ? "animate-pulse opacity-60" : ""}`}>
                  <td className="whitespace-nowrap px-4 py-2.5 font-bold text-slate-900">{p.etiqueta}</td>
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-slate-800">{p.cliente?.nombre ?? "Sin nombre"}</div>
                    {tel ? <div className="text-[11px] tabular-nums text-slate-500">{tel.replace(/^(\d{4})(\d{3})(\d{3})$/, "$1 $2 $3")}</div> : null}
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-600">{primero ? `${cantTxt(primero.cantidad)} × ${legible(primero.nombre)}${p.items.length > 1 ? ` y ${p.items.length - 1} más` : ""}` : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900">{formatGs(p.total)}</td>
                  <td className="px-3 py-2.5">
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: `${col.color}1f`, color: col.color }}>
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: col.color }} />{col.titulo}
                    </span>
                  </td>
                  <td className="px-3 py-2.5"><span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${pago.clase}`}>{pago.texto}</span></td>
                  <td className="px-3 py-2.5 text-xs text-slate-600">
                    {p.encomienda ? `📦 ${p.encomienda.transportadora || "Transportadora"}${p.encomienda.ciudad ? ` · ${p.encomienda.ciudad}` : ""}`
                      : p.entrega_ruta && p.entrega_ruta.estado !== "no_entregado" ? `🛵 ${p.entrega_ruta.repartidor} · ruta ${p.entrega_ruta.ruta_numero}`
                      : p.whatsapp?.entrega === "envio" ? "🛵 Delivery" : "🏪 Retira"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-[11px] tabular-nums text-slate-500">{haceCuanto(p.creado_at)}</td>
                  <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                    {destinos.length ? (
                      <select value="" disabled={ocupado === p.id} onChange={(e) => e.target.value && onMover(p, e.target.value as ColumnaId)}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 outline-none focus:border-[var(--brand)]" aria-label={`Mover ${p.etiqueta}`}>
                        <option value="">Mover a…</option>
                        {destinos.map((d) => <option key={d.id} value={d.id}>{d.titulo}</option>)}
                      </select>
                    ) : <span className="text-[11px] text-slate-300">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Columna({ c, cantidad, arrastrando, permitido, children }: { c: (typeof COLUMNAS)[number]; cantidad: number; arrastrando: boolean; permitido: boolean; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: c.id });
  const resaltada = isOver && permitido;
  return (
    <section className={`flex w-full shrink-0 flex-col overflow-hidden rounded-2xl border transition-all duration-150 lg:max-h-[calc(100dvh-7rem)] lg:w-auto lg:min-w-0 lg:flex-1 lg:basis-0 ${
      resaltada ? "border-[var(--brand)] bg-[var(--brand-50)] ring-4 ring-[var(--brand-100)]"
      : arrastrando && permitido ? "border-2 border-dashed border-[color-mix(in_srgb,var(--brand)_45%,transparent)] bg-slate-50/60"
      : arrastrando ? "border-slate-200/70 bg-slate-100/60 opacity-60"
      : "border-slate-200/70 bg-slate-50/60"}`}>
      <header className="relative shrink-0 px-3 pb-2.5 pt-3.5">
        <span className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: c.color }} />
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />
          <h2 className="min-w-0 flex-1 text-[12px] font-bold uppercase leading-tight tracking-[0.08em] text-slate-600 lg:text-[11px] lg:tracking-[0.03em]">{c.titulo}</h2>
          {resaltada ? (
            <span className="shrink-0 rounded-full bg-[var(--brand)] px-2 py-0.5 text-[11px] font-bold text-white">Soltá acá</span>
          ) : (
            <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold tabular-nums" style={{ backgroundColor: `${c.color}1f`, color: c.color }}>{cantidad}</span>
          )}
        </div>
        <p className="mt-1 text-[11px] leading-snug text-slate-500">{c.ayuda}</p>
      </header>
      <div ref={setNodeRef} className="flex flex-1 flex-col gap-2.5 px-2 pb-3 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain">
        {cantidad === 0 ? (
          <div className={`rounded-xl border-2 border-dashed px-3 py-6 text-center text-xs transition-colors ${resaltada ? "border-[var(--brand)] bg-white/70 font-semibold text-[var(--brand-700)]" : "border-slate-200 text-slate-400"}`}>
            {arrastrando && permitido ? "Soltá acá" : "Nada acá"}
          </div>
        ) : children}
      </div>
    </section>
  );
}

export default function PedidosWhatsappPage() {
  const activa = useFuncion("pedidos");
  const [lista, setLista] = useState<Lista | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cargar = useCallback(async () => {
    try {
      setLista(await apiFetch<Lista>("/api/pedidos-mostrador/whatsapp"));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    if (!activa) return;
    void cargar();
    const id = setInterval(() => { if (document.visibilityState === "visible") void cargar(); }, 15_000);
    return () => clearInterval(id);
  }, [activa, cargar]);

  const [abierto, setAbierto] = useState<string | null>(null);
  const [verAnulados, setVerAnulados] = useState(false);
  const [arrastrando, setArrastrando] = useState<PedidoMostrador | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState<PedidoMostrador | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 8 } }),
  );
  const [busca, setBusca] = useState("");
  // Tablero (columnas) o lista (tabla de filas), como en Neura sistemas. Se recuerda por navegador.
  const [vista, setVista] = useState<"tablero" | "lista">("tablero");
  useEffect(() => { try { if (localStorage.getItem("pedidos-whatsapp:vista") === "lista") setVista("lista"); } catch {} }, []);
  const cambiarVista = (v: "tablero" | "lista") => { setVista(v); try { localStorage.setItem("pedidos-whatsapp:vista", v); } catch {} };
  const todos = lista?.pedidos ?? [];
  const pedidos = busca.trim() ? todos.filter((p) => coincide(p, busca)) : todos;
  // Dentro de cada columna, del más viejo al más nuevo: se atiende por orden de llegada (los cobrados, al revés).
  // En reparto, en el orden de la ruta no se sabe acá: por número de ruta y llegada. Entregados y caja, lo último arriba.
  const porColumna = (c: ColumnaId) =>
    pedidos.filter((p) => columnaDe(p) === c).sort((a, b) => (c === "entregado" || c === "caja" ? -1 : 1) * (Date.parse(a.creado_at) - Date.parse(b.creado_at)));
  const desde = arrastrando ? columnaDe(arrastrando) : null;
  const permitido = (hacia: ColumnaId) => !!arrastrando && !!desde && desde !== hacia && "accion" in movimiento(arrastrando, desde, hacia);
  const [armarRuta, setArmarRuta] = useState<string[] | null>(null);
  const [verDeliverys, setVerDeliverys] = useState(false);
  const [verEncomiendas, setVerEncomiendas] = useState<"dia" | "pendientes" | null>(null);
  const [nPendientes, setNPendientes] = useState<number | null>(null);
  const [verResumen, setVerResumen] = useState(false);
  const contarPendientes = useCallback(async () => {
    try {
      setNPendientes((await apiFetch<{ filas: unknown[] }>("/api/pedidos-mostrador/whatsapp/encomiendas?pendientes=1")).filas.length);
    } catch {
      /* sin la receta 201 no hay encomiendas */
    }
  }, []);
  useEffect(() => { void contarPendientes(); }, [contarPendientes, lista]);
  const paraReparto = todos.filter(vaAReparto);

  async function mover(p: PedidoMostrador, accion: "aprobar_pago" | "a_caja" | "a_preparar" | "despachar" | "entregar" | "desentregar") {
    setOcupado(p.id);
    setAviso(null);
    try {
      if (accion === "despachar") {
        await apiFetch("/api/pedidos-mostrador/whatsapp/encomiendas", { method: "POST", body: JSON.stringify({ pedido_id: p.id, despachada: true }) });
        void contarPendientes();
      } else {
        const a = accion === "entregar" ? "entregado" : accion === "desentregar" ? "no_entregado" : accion;
        await apiFetch(`/api/pedidos-mostrador/whatsapp/${p.id}`, { method: "POST", body: JSON.stringify({ accion: a }) });
      }
      await cargar();
    } catch (e) {
      setAviso((e as Error).message);
    } finally {
      setOcupado(null);
    }
  }
  function onDragStart(e: DragStartEvent) {
    setAviso(null);
    setArrastrando(pedidos.find((p) => p.id === e.active.id) ?? null);
  }
  function onDragEnd(e: DragEndEvent) {
    setArrastrando(null);
    const p = pedidos.find((x) => x.id === e.active.id);
    const hacia = e.over ? (String(e.over.id) as ColumnaId) : null;
    if (p && hacia) moverA(p, hacia);
  }
  /** Mover un pedido a otra columna (arrastrando en el tablero o con "Mover a" en la lista). */
  function moverA(p: PedidoMostrador, hacia: ColumnaId) {
    setAviso(null);
    const origen = columnaDe(p);
    if (!origen || hacia === origen) return;
    const m = movimiento(p, origen, hacia);
    if ("no" in m) return setAviso(m.no);
    if (m.accion === "a_ruta") return setArmarRuta([p.id]);
    // Aprobar un pago le escribe al cliente: se confirma antes.
    if (m.accion === "aprobar_pago") return setConfirmar(p);
    void mover(p, m.accion);
  }
  const anulados = pedidos.filter((p) => columnaDe(p) === null);
  const elegido = todos.find((p) => p.id === abierto) ?? null;

  return (
    <div className="space-y-4 pb-10">
      <EncabezadoPagina
        kicker="Caja"
        titulo="Pedidos de WhatsApp"
        subtitulo="Los toma el bot vendedor y avanzan solos cuando llega el pago. Lo preparado con envío se manda a la hoja de ruta del delivery; tocalos para ver el detalle."
        volver={{ href: "/caja/panel", label: "Caja" }}
      />
      {/* Barra en dos filas: arriba buscar, vista y acciones; abajo los accesos a las consultas. */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 p-2">
          <label className="relative flex min-w-[14rem] flex-1 items-center max-sm:w-full">
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
            <input
              type="search" value={busca} onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar nombre, teléfono o P-0052"
              className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-300 focus:bg-white"
            />
          </label>
          <div className="flex h-10 items-center gap-0.5 rounded-xl border border-slate-200 bg-slate-100/80 p-0.5" role="group" aria-label="Vista">
            {([["tablero", "Tablero", Columns3], ["lista", "Lista", List]] as const).map(([id, t, Icono]) => (
              <button key={id} type="button" onClick={() => cambiarVista(id)} aria-pressed={vista === id}
                className={`inline-flex h-full items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${vista === id ? "bg-white text-[var(--brand)] shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
                <Icono className="h-3.5 w-3.5" /> {t}
              </button>
            ))}
          </div>
          <button type="button" className={`${BOTON} h-10`} onClick={() => void cargar()} title="Actualizar" aria-label="Actualizar"><RotateCw className="h-4 w-4" /></button>
          <button type="button" className={`${BOTON_PRIMARIO} h-10 max-sm:flex-1`} disabled={!paraReparto.length} onClick={() => setArmarRuta(paraReparto.map((p) => p.id))}>
            <Route className="h-4 w-4" /> Mandar a reparto{paraReparto.length ? ` (${paraReparto.length})` : ""}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1 border-t border-slate-100 px-2 py-1.5">
          {/* Con el módulo Resumen WhatsApp encendido, el resumen queda aparte (su propio ítem del menú). */}
          {clienteConfig.modulos.includes("resumen-whatsapp") ? null : <button type="button" className={CHIP_BARRA} onClick={() => setVerResumen(true)}><BarChart3 className="h-4 w-4" /> Resumen por día</button>}
          <Link href="/caja/deliverys" className={CHIP_BARRA}><MapPin className="h-4 w-4" /> Deliverys en vivo</Link>
          <button type="button" className={CHIP_BARRA} onClick={() => setVerEncomiendas("pendientes")}>
            <Package className="h-4 w-4" /> Encomiendas pendientes{nPendientes ? <span className="rounded-full bg-amber-100 px-1.5 text-xs font-bold text-amber-800">{nPendientes}</span> : null}
          </button>
          <button type="button" className={CHIP_BARRA} onClick={() => setVerEncomiendas("dia")}><Package className="h-4 w-4" /> Encomiendas del día</button>
          {lista?.rutas?.length ? (
            <button type="button" className={CHIP_BARRA} onClick={() => document.getElementById("hojas-de-ruta")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
              <Route className="h-4 w-4" /> Hojas de ruta ({lista.rutas.length})
            </button>
          ) : null}
        </div>
      </div>
      {error ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
      {lista && busca.trim() ? (
        <p className="px-1 text-sm text-slate-600">
          {pedidos.length ? <><b>{pedidos.length}</b> {pedidos.length === 1 ? "pedido encontrado" : "pedidos encontrados"} para “{busca.trim()}”.</> : <>Ningún pedido coincide con “{busca.trim()}”.</>}
          <span className="text-slate-400"> El tablero muestra los pedidos abiertos y los de los últimos 7 días.</span>
        </p>
      ) : null}
      {!lista && !error ? <div className="h-48 animate-pulse rounded-2xl border border-slate-200 bg-white" /> : null}
      {lista ? (
        <>
          {aviso ? <p className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900"><TriangleAlert className="h-4 w-4 shrink-0" /> {aviso}</p> : null}
          {vista === "lista" ? (
            <VistaLista pedidos={pedidos} ocupado={ocupado} onAbrir={(id) => setAbierto(id)} onMover={moverA} />
          ) : (
          <>
          {/* Celular: columnas apiladas (se arrastra manteniendo apretada la tarjeta). Escritorio: tablero de costado. */}
          <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setArrastrando(null)}>
            <div className="flex flex-col gap-4 lg:flex-row lg:items-stretch lg:gap-2.5 lg:pb-3">
              {COLUMNAS.filter((c) => c.id !== "caja" || porColumna("caja").length > 0).map((c) => {
                // Caja (retiros en el local) solo aparece si hay alguno: en tiendas sin retiro no ocupa lugar.
                const items = porColumna(c.id);
                return (
                  <Columna key={c.id} c={c} cantidad={items.length} arrastrando={!!arrastrando} permitido={permitido(c.id)}>
                    {items.map((p) => <TarjetaArrastrable key={p.id} p={p} color={c.color} ocupado={ocupado === p.id} onAbrir={() => setAbierto(p.id)} />)}
                  </Columna>
                );
              })}
            </div>
            <DragOverlay dropAnimation={null}>
              {arrastrando ? <TarjetaChica p={arrastrando} color={COLUMNAS.find((c) => c.id === desde)?.color ?? "#94a3b8"} enOverlay /> : null}
            </DragOverlay>
          </DndContext>
          <p className="text-xs text-slate-500">Arrastrá un pedido a la columna siguiente: a <b>Por preparar</b> para aprobar el pago a mano, a <b>En reparto</b> para sumarlo a una hoja de ruta, y cualquier pedido a <b>Entregados</b> cuando ya llegó (o la encomienda se despachó). Tocalo para ver el detalle.</p>
          </>
          )}
          <HojasDeRuta rutas={lista.rutas ?? []} onCambio={() => void cargar()} onDeliverys={() => setVerDeliverys(true)} />
          {verResumen ? <ResumenDiario onClose={() => setVerResumen(false)} /> : null}
          {verEncomiendas ? <Encomiendas pendientes={verEncomiendas === "pendientes"} onClose={() => setVerEncomiendas(null)} onCambio={() => void contarPendientes()} /> : null}
          {verDeliverys ? <Deliverys repartidores={lista.repartidores ?? []} onClose={() => setVerDeliverys(false)} onCambio={() => void cargar()} /> : null}
          {armarRuta ? (
            <ArmarRuta
              pedidos={paraReparto}
              elegidos={armarRuta}
              repartidores={lista.repartidores ?? []}
              rutas={lista.rutas ?? []}
              onClose={() => setArmarRuta(null)}
              onListo={() => void cargar()}
            />
          ) : null}
          {confirmar ? (
            <CapaModal onClose={() => setConfirmar(null)}>
              <div className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <p className="flex items-center gap-2 text-base font-bold text-slate-900"><CheckCircle2 className="h-5 w-5 text-emerald-600" /> ¿Aprobar el pago de {confirmar.etiqueta}?</p>
                <p className="text-sm text-slate-600">
                  {confirmar.cliente?.nombre ?? "El cliente"} · {formatGs(confirmar.total)}. Lo damos por pagado y le avisamos por WhatsApp que su pedido quedó confirmado.
                </p>
                <div className="flex justify-end gap-2">
                  <button type="button" className={BOTON} onClick={() => setConfirmar(null)}>Cancelar</button>
                  <button type="button" className={BOTON_PRIMARIO} onClick={() => { const p = confirmar; setConfirmar(null); void mover(p, "aprobar_pago"); }}>
                    Sí, aprobar el pago
                  </button>
                </div>
              </div>
            </CapaModal>
          ) : null}
          {anulados.length ? (
            <section className="space-y-2">
              <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-slate-500" onClick={() => setVerAnulados((v) => !v)} aria-expanded={verAnulados}>
                <ChevronDown className={`h-4 w-4 transition ${verAnulados ? "rotate-180" : ""}`} /> Anulados y vencidos ({anulados.length})
              </button>
              {verAnulados ? (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{anulados.map((p) => <TarjetaChica key={p.id} p={p} color="#94a3b8" onAbrir={() => setAbierto(p.id)} />)}</div>
              ) : null}
            </section>
          ) : null}
          {elegido ? (
            <CapaModal onClose={() => setAbierto(null)}>
              <div className={`w-full max-w-xl ${ALTO_MAX_MODAL} space-y-2 overflow-y-auto`} onClick={(e) => e.stopPropagation()}>
                <div className="flex justify-end">
                  <button type="button" onClick={() => setAbierto(null)} className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 shadow ring-1 ring-slate-200 hover:text-slate-900">
                    <X className="h-4 w-4" /> Cerrar
                  </button>
                </div>
                <TarjetaPedido p={elegido} onCambio={() => { setAbierto(null); void cargar(); }}
                  linkRuta={lista.rutas?.find((r) => r.id === elegido.entrega_ruta?.ruta_id)?.link ?? null} />
              </div>
            </CapaModal>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
