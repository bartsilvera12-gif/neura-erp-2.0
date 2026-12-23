"use client";

/**
 * Reparto (recetas 196–198), en Caja › Pedidos de WhatsApp:
 *   ArmarRuta   → elegir lo preparado con envío + el delivery. La ruta le aparece sola en su página fija.
 *   HojasDeRuta → las rutas de hoy y ayer, con su avance, "Ver" y "Anular".
 *   Deliverys   → alta de deliverys y el link fijo de cada uno (se manda una sola vez).
 */
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Bike, CheckCircle2, ChevronsDown, Copy, ExternalLink, Loader2, MapPin, MessageCircle, MessageSquare, Pencil, Plus, RefreshCw, Route, TriangleAlert, Users, X } from "lucide-react";
import { CapaModal, ALTO_MAX_MODAL } from "@/components/CapaModal";
import { apiFetch } from "@/lib/api/client-fetch";
import { fechaHora } from "@/lib/fecha/paraguay";
import { BOTON, BOTON_PRIMARIO } from "@/modules/rrhh/ui";
import type { HojaDeRuta, Partida, PedidoMostrador, Repartidor } from "@/modules/pedidos-mostrador/tipos";

const INPUT = "min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[var(--brand)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-100)]";
const ICONO = "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900";

/** wa.me del delivery con el link de su página (si hay teléfono; si no, WhatsApp elige el contacto). */
function waDelivery(r: { nombre: string; telefono: string | null; link: string }) {
  const tel = (r.telefono ?? "").replace(/\D/g, "").replace(/^0(9\d{8})$/, "595$1");
  const texto =
    `Hola ${r.nombre.split(" ")[0]}! Este es tu link de entregas: ${r.link}\n` +
    `Guardalo (Compartir › Agregar a inicio): ahí te aparecen solas las rutas que te armamos. En cada cliente tocá "Salgo para allá", "Llegué" y "Entregado".`;
  return `https://wa.me/${tel}?text=${encodeURIComponent(texto)}`;
}

function BotonCopiar({ texto, chico = false }: { texto: string; chico?: boolean }) {
  const [hecho, setHecho] = useState(false);
  const copiar = () => void navigator.clipboard.writeText(texto).then(() => { setHecho(true); setTimeout(() => setHecho(false), 1600); });
  if (chico) {
    return (
      <button type="button" className={ICONO} onClick={copiar} aria-label="Copiar link" title="Copiar link">
        {hecho ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
      </button>
    );
  }
  return (
    <button type="button" className={BOTON} onClick={copiar}>
      {hecho ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />} {hecho ? "Copiado" : "Copiar link"}
    </button>
  );
}

// ── Armar ruta ───────────────────────────────────────────────────────────────
export function ArmarRuta({ pedidos, elegidos, repartidores, rutas = [], onClose, onListo }: {
  pedidos: PedidoMostrador[];
  elegidos: string[];
  repartidores: Repartidor[];
  /** Hojas de ruta en curso: se puede sumar los pedidos a una sin anularla. */
  rutas?: HojaDeRuta[];
  onClose: () => void;
  onListo: () => void;
}) {
  const enCurso = rutas.filter((r) => r.estado === "activa");
  // "" = ruta nueva; si no, el id de la ruta en curso a la que se suman.
  const [sumarA, setSumarA] = useState<string>("");
  const [sumado, setSumado] = useState<HojaDeRuta | null>(null);
  const activos = repartidores.filter((r) => r.activo);
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set(elegidos));
  const [repId, setRepId] = useState<string>(activos.length === 1 ? activos[0].id : "");
  const [nuevo, setNuevo] = useState(!activos.length);
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [ordenar, setOrdenar] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creada, setCreada] = useState<HojaDeRuta | null>(null);
  // Punto de partida (receta 203): un punto guardado, o "" = sin punto (de una punta a la otra).
  const [partidas, setPartidas] = useState<Partida[] | null>(null);
  const [partidaId, setPartidaId] = useState<string>("");
  const [nuevoPunto, setNuevoPunto] = useState(false);
  useEffect(() => {
    apiFetch<{ partidas: Partida[] }>("/api/pedidos-mostrador/whatsapp/partidas")
      .then((r) => {
        setPartidas(r.partidas);
        setPartidaId(r.partidas[0]?.id ?? "");
      })
      .catch(() => setPartidas([]));
  }, []);
  const partida = partidas?.find((x) => x.id === partidaId) ?? null;

  function alternar(id: string) {
    setMarcados((m) => { const n = new Set(m); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  async function crear() {
    setBusy(true);
    setError(null);
    if (sumarA) {
      try {
        await apiFetch(`/api/pedidos-mostrador/whatsapp/rutas/${sumarA}`, {
          method: "POST",
          body: JSON.stringify({ accion: "agregar", pedidos: pedidos.filter((p) => marcados.has(p.id)).map((p) => p.id), ordenar }),
        });
        setSumado(enCurso.find((r) => r.id === sumarA) ?? null);
        onListo();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      const r = await apiFetch<{ ruta: HojaDeRuta }>("/api/pedidos-mostrador/whatsapp/rutas", {
        method: "POST",
        body: JSON.stringify({
          pedidos: pedidos.filter((p) => marcados.has(p.id)).map((p) => p.id),
          ...(nuevo ? { repartidor: nombre, telefono: telefono || null } : { repartidor_id: repId }),
          ordenar,
          partida: partida ? { nombre: partida.nombre, lat: partida.lat, lng: partida.lng } : null,
        }),
      });
      setCreada(r.ruta);
      onListo();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const delivery = creada ? repartidores.find((r) => r.id === creada.repartidor_id) ?? null : null;
  const listo = marcados.size > 0 && (sumarA ? true : nuevo ? nombre.trim().length > 0 : !!repId);

  return (
    <CapaModal onClose={onClose}>
      <div className={`w-full max-w-lg ${ALTO_MAX_MODAL} space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <p className="flex items-center gap-2 text-base font-bold text-slate-900"><Route className="h-5 w-5 text-[var(--brand)]" /> {sumado ? `Sumado a la ruta ${sumado.numero}` : creada ? `Ruta ${creada.numero} lista` : "Mandar a reparto"}</p>
          <button type="button" onClick={onClose} className="rounded-full p-1 text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X className="h-5 w-5" /></button>
        </div>

        {sumado ? (
          <div className="space-y-3">
            <p className="flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Listo: {marcados.size === 1 ? "el pedido se sumó" : `los ${marcados.size} pedidos se sumaron`} a la <b>ruta {sumado.numero}</b> de <b>{sumado.repartidor}</b>. Le aparece{marcados.size === 1 ? "" : "n"} solo{marcados.size === 1 ? "" : "s"} en su página.</span>
            </p>
            <div className="flex justify-end"><button type="button" className={BOTON_PRIMARIO} onClick={onClose}>Listo</button></div>
          </div>
        ) : creada ? (
          <div className="space-y-3">
            <p className="flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Ya le aparece a <b>{creada.repartidor}</b> en su página de entregas: no hace falta mandarle nada.</span>
            </p>
            <ol className="space-y-1 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
              {creada.paradas.map((p, i) => <li key={p.pedido_id}><b className="tabular-nums">{i + 1}.</b> {p.etiqueta} · {p.cliente}</li>)}
            </ol>
            {delivery ? (
              <div className="space-y-2 border-t border-slate-100 pt-3">
                <p className="text-xs text-slate-500">¿Es la primera vez que reparte? Mandale su link (se guarda una sola vez):</p>
                <div className="flex flex-wrap gap-2">
                  <a className={BOTON} href={waDelivery(delivery)} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" /> Mandarle su link</a>
                  <BotonCopiar texto={delivery.link} />
                </div>
              </div>
            ) : null}
            <div className="flex justify-end"><button type="button" className={BOTON_PRIMARIO} onClick={onClose}>Listo</button></div>
          </div>
        ) : (
          <>
            {pedidos.length ? (
              <ul className="space-y-1.5">
                {pedidos.map((p) => {
                  const sinMapa = !/-?\d+\.\d+\s*,\s*-?\d+\.\d+/.test(p.whatsapp?.ubicacion ?? "");
                  return (
                    <li key={p.id}>
                      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-2.5 hover:bg-slate-50">
                        <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--brand)]" checked={marcados.has(p.id)} onChange={() => alternar(p.id)} />
                        <span className="min-w-0 flex-1 text-sm">
                          <span className="font-semibold text-slate-900">{p.etiqueta}</span> · {p.cliente?.nombre ?? "Sin nombre"}
                          <span className="block truncate text-xs text-slate-500">{p.nota || p.whatsapp?.direccion || "Sin dirección"}</span>
                          {sinMapa ? <span className="mt-0.5 inline-flex items-center gap-1 text-xs text-amber-700"><MapPin className="h-3 w-3" /> Sin ubicación en el mapa: va al final</span> : null}
                          {p.entrega_ruta?.estado === "no_entregado" ? <span className="mt-0.5 block text-xs text-rose-700">No se entregó antes{p.entrega_ruta.motivo ? `: ${p.entrega_ruta.motivo}` : ""}</span> : null}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">No hay pedidos con envío listos para salir.</p>}

            {enCurso.length ? (
              <div className="space-y-2">
                <p className="text-sm font-semibold text-slate-700">¿Ruta nueva o sumar a una en curso?</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => setSumarA("")}
                    className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold ring-1 ${!sumarA ? "bg-[var(--brand)] text-white ring-[var(--brand)]" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"}`}>
                    <Plus className="h-4 w-4" /> Ruta nueva
                  </button>
                  {enCurso.map((r) => (
                    <button key={r.id} type="button" onClick={() => setSumarA(r.id)}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold ring-1 ${sumarA === r.id ? "bg-[var(--brand)] text-white ring-[var(--brand)]" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"}`}>
                      <Route className="h-4 w-4" /> Sumar a ruta {r.numero} · {r.repartidor}
                      <span className="text-xs font-normal opacity-75">({r.paradas.filter((p) => p.estado === "asignado" || p.estado === "en_camino").length} pend.)</span>
                    </button>
                  ))}
                </div>
                {sumarA ? <p className="text-xs text-slate-500">Se suma{marcados.size === 1 ? "" : "n"} a esa ruta sin anularla. Con &quot;ordenar por cercanía&quot;, lo que falta entregar se reordena desde la última entrega que salió.</p> : null}
              </div>
            ) : null}
            {sumarA ? null : (<>
            <div className="space-y-2">
              <p className="text-sm font-semibold text-slate-700">¿Quién lo lleva?</p>
              <div className="flex flex-wrap gap-2">
                {activos.map((r) => (
                  <button key={r.id} type="button" onClick={() => { setRepId(r.id); setNuevo(false); }}
                    className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold ring-1 transition ${!nuevo && repId === r.id ? "bg-[var(--brand)] text-white ring-[var(--brand)]" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"}`}>
                    <Bike className="h-4 w-4" /> {r.nombre}
                  </button>
                ))}
                <button type="button" onClick={() => setNuevo(true)}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold ring-1 ${nuevo ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}>
                  <Plus className="h-4 w-4" /> Nuevo
                </button>
              </div>
              {nuevo ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <input className={INPUT} value={nombre} maxLength={80} placeholder="Nombre del delivery" onChange={(e) => setNombre(e.target.value)} />
                  <input className={INPUT} inputMode="tel" value={telefono} maxLength={30} placeholder="Su WhatsApp (opcional)" onChange={(e) => setTelefono(e.target.value)} />
                </div>
              ) : null}
            </div>
            <div className="space-y-2">
              <p className="text-sm font-semibold text-slate-700">¿Desde dónde sale?</p>
              <div className="flex flex-wrap gap-2">
                {(partidas ?? []).map((x) => (
                  <button key={x.id} type="button" onClick={() => { setPartidaId(x.id); setNuevoPunto(false); }}
                    className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold ring-1 transition ${!nuevoPunto && partidaId === x.id ? "bg-[var(--brand)] text-white ring-[var(--brand)]" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"}`}>
                    <MapPin className="h-4 w-4" /> {x.nombre}
                  </button>
                ))}
                <button type="button" onClick={() => { setPartidaId(""); setNuevoPunto(false); }}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold ring-1 ${!nuevoPunto && !partidaId ? "bg-slate-700 text-white ring-slate-700" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}>
                  Sin punto fijo
                </button>
                <button type="button" onClick={() => setNuevoPunto(true)}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold ring-1 ${nuevoPunto ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}>
                  <Plus className="h-4 w-4" /> Nuevo punto
                </button>
              </div>
              {nuevoPunto ? (
                <NuevoPunto
                  onListo={(x) => {
                    setPartidas((l) => [...(l ?? []).map((y) => (x.predeterminada ? { ...y, predeterminada: false } : y)), x]);
                    setPartidaId(x.id);
                    setNuevoPunto(false);
                  }}
                />
              ) : (
                <p className="text-xs text-slate-500">
                  {partida
                    ? <>Las paradas se ordenan desde <b>{partida.nombre}</b>: primero la más cercana, después la más cercana a esa, y así hasta la más lejana.</>
                    : "Sin punto fijo: la ruta arranca por la parada de una punta y termina en la otra."}
                </p>
              )}
            </div>
            </>)}
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" className="h-4 w-4 accent-[var(--brand)]" checked={ordenar} onChange={(e) => setOrdenar(e.target.checked)} />
              Ordenar las paradas por cercanía
            </label>
            {error ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <button type="button" className={BOTON} onClick={onClose} disabled={busy}>Cancelar</button>
              <button type="button" className={BOTON_PRIMARIO} onClick={() => void crear()} disabled={busy || !listo}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Route className="h-4 w-4" />} {sumarA ? `Sumar a la ruta (${marcados.size})` : `Armar ruta (${marcados.size})`}
              </button>
            </div>
          </>
        )}
      </div>
    </CapaModal>
  );
}

/** Guardar un punto de partida: nombre + link de Google Maps o coordenadas (o la ubicación de este equipo). */
function NuevoPunto({ onListo }: { onListo: (p: Partida) => void }) {
  const [nombre, setNombre] = useState("");
  const [ubicacion, setUbicacion] = useState("");
  const [predeterminada, setPredeterminada] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function miUbicacion() {
    if (!navigator.geolocation) return setError("Este navegador no da la ubicación");
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => setUbicacion(`${pos.coords.latitude.toFixed(6)},${pos.coords.longitude.toFixed(6)}`),
      () => setError("No se pudo leer la ubicación de este equipo"),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }
  async function guardar() {
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch<{ partida: Partida }>("/api/pedidos-mostrador/whatsapp/partidas", { method: "POST", body: JSON.stringify({ nombre, ubicacion, predeterminada }) });
      onListo(r.partida);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <input className={INPUT} value={nombre} maxLength={60} placeholder="Nombre (ej. Local, Depósito)" onChange={(e) => setNombre(e.target.value)} />
      <div className="flex gap-2">
        <input className={`${INPUT} min-w-0 flex-1`} value={ubicacion} placeholder="Link de Google Maps o coordenadas" onChange={(e) => setUbicacion(e.target.value)} />
        <button type="button" className={BOTON} onClick={miUbicacion} title="Usar la ubicación de este equipo"><MapPin className="h-4 w-4" /> Acá</button>
      </div>
      <label className="flex items-center gap-2 text-xs text-slate-600">
        <input type="checkbox" className="h-4 w-4 accent-[var(--brand)]" checked={predeterminada} onChange={(e) => setPredeterminada(e.target.checked)} />
        Usarlo siempre por defecto
      </label>
      {error ? <p className="text-xs text-rose-700">{error}</p> : null}
      <div className="flex justify-end">
        <button type="button" className={BOTON_PRIMARIO} onClick={() => void guardar()} disabled={busy || !nombre.trim() || ubicacion.trim().length < 3}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Guardar punto
        </button>
      </div>
    </div>
  );
}

// ── Hojas de ruta ────────────────────────────────────────────────────────────
const PUNTO: Record<string, string> = { asignado: "bg-slate-300", en_camino: "bg-blue-500", entregado: "bg-emerald-500", no_entregado: "bg-rose-500" };

export function HojasDeRuta({ rutas, onCambio, onDeliverys }: { rutas: HojaDeRuta[]; onCambio: () => void; onDeliverys: () => void }) {
  const [anulando, setAnulando] = useState<HojaDeRuta | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [moviendo, setMoviendo] = useState<string | null>(null);
  // Comentario para el delivery (receta 204): de la ruta (pedido null) o de una entrega.
  const [comentando, setComentando] = useState<{ ruta: string; pedido: string | null; texto: string } | null>(null);
  async function guardarComentario() {
    if (!comentando) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/pedidos-mostrador/whatsapp/rutas/${comentando.ruta}`, { method: "POST", body: JSON.stringify({ accion: "comentar", pedido_id: comentando.pedido, texto: comentando.texto }) });
      setComentando(null);
      onCambio();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const editor = (
    <div className="space-y-1.5">
      <textarea className={`${INPUT} min-h-16 w-full py-2 text-sm`} maxLength={500} autoFocus placeholder="Ej.: tocar el timbre del costado, recibe desde las 12…"
        value={comentando?.texto ?? ""} onChange={(e) => setComentando((c) => (c ? { ...c, texto: e.target.value } : c))} />
      <div className="flex justify-end gap-2">
        <button type="button" className={BOTON} onClick={() => setComentando(null)} disabled={busy}>Cancelar</button>
        <button type="button" className={BOTON_PRIMARIO} onClick={() => void guardarComentario()} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Guardar
        </button>
      </div>
    </div>
  );
  async function mover(r: HojaDeRuta, pedidoId: string, a: "arriba" | "abajo" | "final") {
    setMoviendo(pedidoId);
    setError(null);
    try {
      await apiFetch(`/api/pedidos-mostrador/whatsapp/rutas/${r.id}`, { method: "POST", body: JSON.stringify({ accion: "mover", pedido_id: pedidoId, a }) });
      onCambio();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMoviendo(null);
    }
  }
  async function anular(r: HojaDeRuta) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/pedidos-mostrador/whatsapp/rutas/${r.id}`, { method: "POST", body: JSON.stringify({ accion: "anular" }) });
      setAnulando(null);
      onCambio();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="hojas-de-ruta" className="scroll-mt-4 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-[0.08em] text-slate-600"><Route className="h-4 w-4" /> Hojas de ruta</h2>
        <button type="button" className={BOTON} onClick={onDeliverys}><Users className="h-4 w-4" /> Deliverys y sus links</button>
      </div>
      {!rutas.length ? <p className="rounded-2xl border border-dashed border-slate-200 p-4 text-center text-sm text-slate-400">Todavía no hay rutas. Mandá lo preparado a reparto.</p> : null}
      {error && !anulando ? <p className="rounded-xl bg-rose-50 p-2.5 text-sm text-rose-700">{error}</p> : null}
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {rutas.map((r) => {
          const hechas = r.paradas.filter((p) => p.estado === "entregado").length;
          const camino = r.paradas.some((p) => p.estado === "en_camino");
          return (
            <article key={r.id} className="flex min-w-0 flex-col gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-bold text-slate-900">Ruta {r.numero} · {r.repartidor}</p>
                  <p className="text-xs text-slate-500">{fechaHora(r.creado_at)}{r.creado_por_nombre ? ` · ${r.creado_por_nombre}` : ""}</p>
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${r.estado !== "activa" ? "bg-emerald-50 text-emerald-700" : camino ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-600"}`}>
                  {r.estado !== "activa" ? "Terminada" : camino ? <><Bike className="h-3 w-3" /> En camino</> : "Por salir"}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                  <div className="h-full rounded-full bg-emerald-500" style={{ width: `${r.paradas.length ? (hechas / r.paradas.length) * 100 : 0}%` }} />
                </div>
                <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-600">{hechas}/{r.paradas.length} entregados</span>
              </div>
              {/* Orden de entrega: en una ruta activa, las que no salieron se suben, bajan o mandan al final. */}
              <ol className="space-y-1">
                {r.paradas.map((p, i) => {
                  const movible = r.estado === "activa" && p.estado === "asignado";
                  const anterior = r.paradas[i - 1];
                  return (
                    <li key={p.pedido_id} className="rounded-lg bg-slate-50 px-2 py-1 text-xs text-slate-700 ring-1 ring-slate-200">
                      <div className="flex items-center gap-2">
                      <span className="w-4 shrink-0 text-right font-bold tabular-nums text-slate-400">{i + 1}</span>
                      <span className={`h-2 w-2 shrink-0 rounded-full ${PUNTO[p.estado]}`} />
                      <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{p.etiqueta}</b> · {p.cliente}{p.ciudad ? <span className="text-slate-400"> · {p.ciudad}</span> : null}</span>
                      {p.estado === "asignado" && p.motivo?.startsWith("Más tarde") ? (
                        <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800" title={p.motivo}>🕐 Más tarde</span>
                      ) : p.estado === "no_entregado" && p.motivo ? (
                        <span className="max-w-[40%] shrink-0 truncate rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700" title={p.motivo}>{p.motivo}</span>
                      ) : null}
                      {r.estado === "activa" && p.estado !== "entregado" ? (
                        <button type="button" className={`rounded p-1 hover:bg-white ${p.comentario ? "text-[var(--brand)]" : "text-slate-400 hover:text-slate-900"}`}
                          onClick={() => setComentando({ ruta: r.id, pedido: p.pedido_id, texto: p.comentario ?? "" })} aria-label="Comentario para el delivery" title="Comentario para el delivery">
                          <MessageSquare className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                      {movible ? (
                        <span className="flex shrink-0 items-center">
                          <button type="button" className="rounded p-1 text-slate-500 hover:bg-white hover:text-slate-900 disabled:opacity-25" disabled={!!moviendo || i === 0 || anterior?.estado !== "asignado"} onClick={() => void mover(r, p.pedido_id, "arriba")} aria-label="Entregar antes" title="Entregar antes"><ArrowUp className="h-3.5 w-3.5" /></button>
                          <button type="button" className="rounded p-1 text-slate-500 hover:bg-white hover:text-slate-900 disabled:opacity-25" disabled={!!moviendo || i === r.paradas.length - 1} onClick={() => void mover(r, p.pedido_id, "abajo")} aria-label="Entregar después" title="Entregar después"><ArrowDown className="h-3.5 w-3.5" /></button>
                          <button type="button" className="rounded p-1 text-slate-500 hover:bg-white hover:text-slate-900 disabled:opacity-25" disabled={!!moviendo || i === r.paradas.length - 1} onClick={() => void mover(r, p.pedido_id, "final")} aria-label="Entregar al final" title="Entregar al final"><ChevronsDown className="h-3.5 w-3.5" /></button>
                        </span>
                      ) : null}
                      </div>
                      {comentando?.ruta === r.id && comentando.pedido === p.pedido_id ? (
                        <div className="mt-1.5">{editor}</div>
                      ) : p.comentario ? (
                        <p className="mt-0.5 pl-8 text-[11px] italic text-[var(--brand)]">💬 {p.comentario}</p>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
              {/* Comentario para toda la ruta. */}
              {comentando?.ruta === r.id && comentando.pedido === null ? editor : r.comentario ? (
                <button type="button" className="rounded-xl bg-[color-mix(in_srgb,var(--brand)_8%,white)] px-3 py-2 text-left text-xs text-slate-700 hover:opacity-90" disabled={r.estado !== "activa"}
                  onClick={() => setComentando({ ruta: r.id, pedido: null, texto: r.comentario ?? "" })}>
                  💬 <b>Para el delivery:</b> {r.comentario}
                </button>
              ) : r.estado === "activa" ? (
                <button type="button" className="inline-flex items-center gap-1.5 self-start text-xs font-semibold text-[var(--brand)] hover:underline" onClick={() => setComentando({ ruta: r.id, pedido: null, texto: "" })}>
                  <MessageSquare className="h-3.5 w-3.5" /> Dejarle un comentario al delivery
                </button>
              ) : null}
              {anulando?.id === r.id ? (
                <div className="space-y-2 rounded-xl bg-rose-50 p-2.5 text-sm text-rose-900">
                  <p>¿Anular la ruta {r.numero}? Lo que no salió vuelve a Por preparar.</p>
                  {error ? <p className="text-rose-700">{error}</p> : null}
                  <div className="flex gap-2">
                    <button type="button" className={BOTON} onClick={() => setAnulando(null)} disabled={busy}>Volver</button>
                    <button type="button" className={`${BOTON} border-rose-300 text-rose-700`} onClick={() => void anular(r)} disabled={busy}>
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <TriangleAlert className="h-4 w-4" />} Anular
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-auto flex items-center gap-2 border-t border-slate-100 pt-2.5">
                  <a className={`${BOTON} flex-1 justify-center`} href={r.link} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /> Ver ruta</a>
                  {r.estado === "activa" ? (
                    <button type="button" className={`${ICONO} hover:border-rose-200 hover:text-rose-700`} onClick={() => setAnulando(r)} aria-label="Anular la ruta" title="Anular la ruta"><X className="h-4 w-4" /></button>
                  ) : null}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

// ── Deliverys ────────────────────────────────────────────────────────────────
export function Deliverys({ repartidores, onClose, onCambio }: { repartidores: Repartidor[]; onClose: () => void; onCambio: () => void }) {
  const [editando, setEditando] = useState<Repartidor | "nuevo" | null>(repartidores.length ? null : "nuevo");
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function abrir(r: Repartidor | "nuevo") {
    setEditando(r);
    setNombre(r === "nuevo" ? "" : r.nombre);
    setTelefono(r === "nuevo" ? "" : r.telefono ?? "");
    setError(null);
  }
  async function guardar(cuerpo: Record<string, unknown>, clave: string) {
    setBusy(clave);
    setError(null);
    try {
      await apiFetch("/api/pedidos-mostrador/whatsapp/repartidores", { method: "POST", body: JSON.stringify(cuerpo) });
      setEditando(null);
      onCambio();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <CapaModal onClose={onClose}>
      <div className={`w-full max-w-lg ${ALTO_MAX_MODAL} space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-base font-bold text-slate-900"><Users className="h-5 w-5 text-[var(--brand)]" /> Deliverys</p>
            <p className="mt-0.5 text-sm text-slate-500">Cada uno tiene su link fijo: se lo mandás una vez y ahí le aparecen solas las rutas.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1 text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X className="h-5 w-5" /></button>
        </div>
        <ul className="space-y-2">
          {repartidores.map((r) => (
            <li key={r.id} className={`rounded-xl border border-slate-200 p-3 ${r.activo ? "" : "opacity-60"}`}>
              {editando !== "nuevo" && editando?.id === r.id ? (
                <FormDelivery nombre={nombre} telefono={telefono} setNombre={setNombre} setTelefono={setTelefono} busy={busy === r.id}
                  onCancelar={() => setEditando(null)} onGuardar={() => void guardar({ id: r.id, nombre, telefono: telefono || null }, r.id)} />
              ) : (
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-700"><Bike className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-slate-900">{r.nombre}{r.activo ? "" : " · inactivo"}</p>
                    <p className="truncate text-xs text-slate-500">{r.telefono || "Sin WhatsApp"}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {r.activo ? (
                      <>
                        <a className={ICONO} href={waDelivery(r)} target="_blank" rel="noreferrer" aria-label="Mandarle su link por WhatsApp" title="Mandarle su link por WhatsApp"><MessageCircle className="h-4 w-4" /></a>
                        <BotonCopiar texto={r.link} chico />
                        <a className={ICONO} href={r.link} target="_blank" rel="noreferrer" aria-label="Abrir su página" title="Abrir su página"><ExternalLink className="h-4 w-4" /></a>
                      </>
                    ) : null}
                    <button type="button" className={ICONO} onClick={() => abrir(r)} aria-label="Editar" title="Editar"><Pencil className="h-4 w-4" /></button>
                  </div>
                </div>
              )}
              {editando !== "nuevo" && editando?.id === r.id ? (
                <div className="mt-2 flex flex-wrap gap-2 border-t border-slate-100 pt-2">
                  <button type="button" className={BOTON} disabled={!!busy} onClick={() => void guardar({ id: r.id, regenerar: true }, `reg-${r.id}`)}
                    title="El link anterior deja de andar">
                    {busy === `reg-${r.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Link nuevo
                  </button>
                  <button type="button" className={`${BOTON} ${r.activo ? "text-rose-700" : ""}`} disabled={!!busy} onClick={() => void guardar({ id: r.id, activo: !r.activo }, `act-${r.id}`)}>
                    {r.activo ? "Desactivar" : "Activar"}
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        {editando === "nuevo" ? (
          <div className="rounded-xl border border-slate-200 p-3">
            <FormDelivery nombre={nombre} telefono={telefono} setNombre={setNombre} setTelefono={setTelefono} busy={busy === "nuevo"}
              onCancelar={repartidores.length ? () => setEditando(null) : undefined} onGuardar={() => void guardar({ nombre, telefono: telefono || null }, "nuevo")} />
          </div>
        ) : (
          <button type="button" className={`${BOTON} w-full justify-center`} onClick={() => abrir("nuevo")}><Plus className="h-4 w-4" /> Agregar delivery</button>
        )}
        {error ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
      </div>
    </CapaModal>
  );
}

function FormDelivery({ nombre, telefono, setNombre, setTelefono, busy, onCancelar, onGuardar }: {
  nombre: string; telefono: string; setNombre: (v: string) => void; setTelefono: (v: string) => void; busy: boolean; onCancelar?: () => void; onGuardar: () => void;
}) {
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <input className={INPUT} value={nombre} maxLength={80} placeholder="Nombre" onChange={(e) => setNombre(e.target.value)} />
        <input className={INPUT} inputMode="tel" value={telefono} maxLength={30} placeholder="WhatsApp (0981 123456)" onChange={(e) => setTelefono(e.target.value)} />
      </div>
      <div className="flex justify-end gap-2">
        {onCancelar ? <button type="button" className={BOTON} onClick={onCancelar} disabled={busy}>Cancelar</button> : null}
        <button type="button" className={BOTON_PRIMARIO} onClick={onGuardar} disabled={busy || !nombre.trim()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Guardar
        </button>
      </div>
    </div>
  );
}
