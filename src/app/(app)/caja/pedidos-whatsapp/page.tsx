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
import { CheckCircle2, ChevronDown, Loader2, MapPin, MessageCircle, Receipt, RotateCw, Send, Store, TriangleAlert, Truck, X } from "lucide-react";
import { ALTO_MAX_MODAL, CapaModal } from "@/components/CapaModal";
import { apiFetch } from "@/lib/api/client-fetch";
import { useFuncion } from "@/lib/sesion/ContextoUsuario";
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { fechaHora } from "@/lib/fecha/paraguay";
import { formatGs } from "@/modules/caja/lib";
import { BOTON, BOTON_PRIMARIO } from "@/modules/rrhh/ui";
import { ESTADOS_PEDIDO_MOSTRADOR, type PedidoMostrador } from "@/modules/pedidos-mostrador/tipos";

type Lista = { ahora: string; pedidos: PedidoMostrador[] };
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

function TarjetaPedido({ p, onCambio }: { p: PedidoMostrador; onCambio: () => void }) {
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

  async function accion(a: "a_caja" | "anular") {
    setBusy(a);
    setError(null);
    try {
      if (a === "a_caja") await apiFetch(`/api/pedidos-mostrador/whatsapp/${p.id}`, { method: "POST", body: JSON.stringify({ accion: "a_caja" }) });
      else await apiFetch(`/api/pedidos-mostrador/${p.id}/anular`, { method: "POST", body: JSON.stringify({ motivo: motivo.trim() || null }) });
      setAnulando(false);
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
                {ver ? (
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
      ) : (
        <div className="flex flex-wrap gap-2">
          {w?.conversacion_id ? (
            <Link href={`/conversaciones?c=${w.conversacion_id}`} className={`${BOTON} max-sm:flex-1`}><MessageCircle className="h-4 w-4" /> Abrir chat</Link>
          ) : null}
          {esperando ? (
            <>
              <button type="button" className={`${BOTON} max-sm:flex-1`} onClick={() => setAnulando(true)} disabled={!!busy}><X className="h-4 w-4" /> Anular</button>
              <button type="button" className={`${reservado ? BOTON : BOTON_PRIMARIO} max-sm:w-full`} onClick={() => void accion("a_caja")} disabled={!!busy}
                title={reservado ? "Todavía no mandó el comprobante: enviarlo solo si ya cobraste por otro lado" : undefined}>
                {busy === "a_caja" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {reservado ? "Enviar a caja igual" : "Enviar a caja"}
              </button>
            </>
          ) : null}
        </div>
      )}
    </article>
  );
}

/** "-25.34157943725586,-57.575164794921875" → "-25.34158, -57.57516": la ubicación de WhatsApp no desborda la tarjeta. */
const coordenadasCortas = (t: string) => t.replace(/(-?\d{1,3}\.\d{5})\d+\s*,\s*(-?\d{1,3}\.\d{5})\d+/g, "$1, $2");

// ── Kanban ───────────────────────────────────────────────────────────────────
type ColumnaId = "pago" | "revisar" | "preparar" | "caja" | "cobrado";
const COLUMNAS: { id: ColumnaId; titulo: string; ayuda: string; punto: string }[] = [
  { id: "pago", titulo: "Esperando pago", ayuda: "Reservados: falta el comprobante. Pasan solos cuando llega.", punto: "bg-amber-400" },
  { id: "revisar", titulo: "Revisar pago", ayuda: "Llegó el comprobante pero algo no coincide.", punto: "bg-rose-500" },
  { id: "preparar", titulo: "Por preparar", ayuda: "Pago listo. Preparalo y envialo a caja.", punto: "bg-violet-500" },
  { id: "caja", titulo: "En caja", ayuda: "Esperando que la caja lo cobre.", punto: "bg-sky-500" },
  { id: "cobrado", titulo: "Cobrados", ayuda: "Últimos 7 días.", punto: "bg-emerald-500" },
];

/** En qué columna va un pedido (null = anulado o vencido: van aparte). */
function columnaDe(p: PedidoMostrador): ColumnaId | null {
  if (p.estado === "whatsapp") {
    if (esReservado(p)) return "pago";
    const ver = p.whatsapp?.comprobante_lectura?.verificacion;
    return p.whatsapp?.forma_pago === "transferencia" && ver && !ver.ok ? "revisar" : "preparar";
  }
  if (p.estado === "en_caja") return "caja";
  if (p.estado === "cobrado") return "cobrado";
  return null;
}

const haceCuanto = (iso: string) => {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return min < 60 ? `hace ${min} min` : min < 1440 ? `hace ${Math.round(min / 60)} h` : fechaHora(iso);
};

/** La tarjeta chica del tablero: lo justo para reconocer el pedido; el detalle se abre al tocarla. */
function TarjetaChica({ p, onAbrir }: { p: PedidoMostrador; onAbrir: () => void }) {
  const w = p.whatsapp;
  const primero = p.items[0];
  const mas = p.items.length - 1;
  const ver = w?.comprobante_lectura?.verificacion;
  const pago = w?.forma_pago !== "transferencia"
    ? { texto: "Paga al recibir", clase: "bg-slate-100 text-slate-700" }
    : w.pago_estado !== "comprobante"
      ? { texto: "Sin comprobante", clase: "bg-amber-50 text-amber-800" }
      : ver?.ok
        ? { texto: "Pago verificado", clase: "bg-emerald-50 text-emerald-800" }
        : ver
          ? { texto: "Revisar pago", clase: "bg-rose-50 text-rose-700" }
          : { texto: "Comprobante recibido", clase: "bg-slate-100 text-slate-700" };
  return (
    <button type="button" onClick={onAbrir}
      className="w-full min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm transition hover:border-[var(--brand)] hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-bold text-slate-900">{p.etiqueta}</span>
        <span className="shrink-0 text-[11px] text-slate-500">{haceCuanto(p.creado_at)}</span>
      </div>
      <p className="truncate text-sm font-medium text-slate-800">{p.cliente?.nombre ?? "Sin nombre"}</p>
      {primero ? (
        <p className="line-clamp-2 text-xs text-slate-600">
          {cantTxt(primero.cantidad)} × {primero.nombre}{mas > 0 ? ` y ${mas} más` : ""}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${pago.clase}`}>{pago.texto}</span>
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
          {w?.entrega === "envio" ? <><Truck className="h-3 w-3" /> Envío</> : <><Store className="h-3 w-3" /> Retira</>}
        </span>
      </div>
      <p className="text-right text-sm font-bold tabular-nums text-slate-900">{formatGs(p.total)}</p>
    </button>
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
  const pedidos = lista?.pedidos ?? [];
  const porColumna = (c: ColumnaId) => pedidos.filter((p) => columnaDe(p) === c);
  const anulados = pedidos.filter((p) => columnaDe(p) === null);
  const elegido = pedidos.find((p) => p.id === abierto) ?? null;

  return (
    <div className="space-y-4 pb-10">
      <EncabezadoPagina
        kicker="Caja"
        titulo="Pedidos de WhatsApp"
        subtitulo="Los toma el bot vendedor y avanzan solos de columna. Tocá un pedido para ver el detalle, prepararlo y enviarlo a caja."
        volver={{ href: "/caja/panel", label: "Caja" }}
        acciones={<button type="button" className={`${BOTON} max-sm:w-full`} onClick={() => void cargar()}><RotateCw className="h-4 w-4" /> Actualizar</button>}
      />
      {error ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
      {!lista && !error ? <div className="h-48 animate-pulse rounded-2xl border border-slate-200 bg-white" /> : null}
      {lista ? (
        <>
          {/* Tablero: en celular las columnas se deslizan de costado; en pantalla grande entran las cinco. */}
          <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 xl:mx-0 xl:grid xl:grid-cols-5 xl:overflow-visible xl:px-0">
            {COLUMNAS.map((c) => {
              const items = porColumna(c.id);
              return (
                <section key={c.id} className="flex w-72 shrink-0 snap-start flex-col rounded-2xl bg-slate-100/80 p-2 xl:w-auto">
                  <header className="px-1.5 pb-2 pt-1">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                      <span className={`h-2.5 w-2.5 rounded-full ${c.punto}`} /> {c.titulo}
                      <span className="ml-auto rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-slate-600">{items.length}</span>
                    </h2>
                    <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{c.ayuda}</p>
                  </header>
                  <div className="flex min-h-24 flex-col gap-2">
                    {items.length ? items.map((p) => <TarjetaChica key={p.id} p={p} onAbrir={() => setAbierto(p.id)} />)
                      : <p className="rounded-xl border border-dashed border-slate-300 p-3 text-center text-xs text-slate-400">Nada acá</p>}
                  </div>
                </section>
              );
            })}
          </div>
          {anulados.length ? (
            <section className="space-y-2">
              <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-slate-500" onClick={() => setVerAnulados((v) => !v)} aria-expanded={verAnulados}>
                <ChevronDown className={`h-4 w-4 transition ${verAnulados ? "rotate-180" : ""}`} /> Anulados y vencidos ({anulados.length})
              </button>
              {verAnulados ? (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{anulados.map((p) => <TarjetaChica key={p.id} p={p} onAbrir={() => setAbierto(p.id)} />)}</div>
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
                <TarjetaPedido p={elegido} onCambio={() => { setAbierto(null); void cargar(); }} />
              </div>
            </CapaModal>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
