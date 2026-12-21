"use client";

/**
 * Hojas de ruta del delivery (receta 196), en Caja › Pedidos de WhatsApp:
 *   ArmarRuta   → elegir lo preparado con envío + el delivery; devuelve el link para mandarle.
 *   HojasDeRuta → las rutas de hoy y ayer, con su avance, el link y "Anular".
 */
import { useState } from "react";
import { Bike, CheckCircle2, Copy, ExternalLink, Loader2, MapPin, MessageCircle, Route, TriangleAlert, X } from "lucide-react";
import { CapaModal, ALTO_MAX_MODAL } from "@/components/CapaModal";
import { apiFetch } from "@/lib/api/client-fetch";
import { fechaHora } from "@/lib/fecha/paraguay";
import { BOTON, BOTON_PRIMARIO } from "@/modules/rrhh/ui";
import type { HojaDeRuta, PedidoMostrador } from "@/modules/pedidos-mostrador/tipos";

const INPUT = "min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[var(--brand)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-100)]";

/** wa.me del delivery con el link (si hay teléfono); si no, WhatsApp elige el contacto. */
function waDelivery(telefono: string | null | undefined, repartidor: string, link: string) {
  const tel = (telefono ?? "").replace(/\D/g, "").replace(/^0(9\d{8})$/, "595$1");
  const texto = `Hola ${repartidor}! Tu hoja de ruta de hoy: ${link}\nEn cada cliente tocá "Salgo para allá" cuando arranques y "Entregado" al dejarlo.`;
  return `https://wa.me/${tel}?text=${encodeURIComponent(texto)}`;
}

function BotonCopiar({ texto }: { texto: string }) {
  const [hecho, setHecho] = useState(false);
  return (
    <button type="button" className={BOTON} onClick={() => { void navigator.clipboard.writeText(texto).then(() => { setHecho(true); setTimeout(() => setHecho(false), 1600); }); }}>
      {hecho ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />} {hecho ? "Copiado" : "Copiar link"}
    </button>
  );
}

export function ArmarRuta({ pedidos, elegidos, repartidores, onClose, onListo }: {
  pedidos: PedidoMostrador[];
  elegidos: string[];
  repartidores: { nombre: string; telefono: string | null }[];
  onClose: () => void;
  onListo: () => void;
}) {
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set(elegidos));
  const [repartidor, setRepartidor] = useState(repartidores[0]?.nombre ?? "");
  const [telefono, setTelefono] = useState(repartidores[0]?.telefono ?? "");
  const [ordenar, setOrdenar] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creada, setCreada] = useState<{ ruta: HojaDeRuta; link: string } | null>(null);

  function elegirRepartidor(nombre: string) {
    setRepartidor(nombre);
    const r = repartidores.find((x) => x.nombre.toLowerCase() === nombre.trim().toLowerCase());
    if (r?.telefono) setTelefono(r.telefono);
  }
  function alternar(id: string) {
    setMarcados((m) => { const n = new Set(m); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  async function crear() {
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch<{ ruta: HojaDeRuta; link: string }>("/api/pedidos-mostrador/whatsapp/rutas", {
        method: "POST",
        body: JSON.stringify({ pedidos: pedidos.filter((p) => marcados.has(p.id)).map((p) => p.id), repartidor, telefono: telefono || null, ordenar }),
      });
      setCreada(r);
      onListo();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <CapaModal onClose={onClose}>
      <div className={`w-full max-w-lg ${ALTO_MAX_MODAL} space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <p className="flex items-center gap-2 text-base font-bold text-slate-900"><Route className="h-5 w-5 text-[var(--brand)]" /> {creada ? `Hoja de ruta ${creada.ruta.numero} lista` : "Mandar a reparto"}</p>
          <button type="button" onClick={onClose} className="rounded-full p-1 text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X className="h-5 w-5" /></button>
        </div>

        {creada ? (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              {creada.ruta.paradas.length} {creada.ruta.paradas.length === 1 ? "entrega" : "entregas"} para <b>{creada.ruta.repartidor}</b>. Mandale este link: ahí ve sus paradas en orden y las va marcando.
              Cuando toca <b>Salgo para allá</b>, al cliente le llega por WhatsApp el link para seguir su pedido.
            </p>
            <ol className="space-y-1 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
              {creada.ruta.paradas.map((p, i) => <li key={p.pedido_id}><b className="tabular-nums">{i + 1}.</b> {p.etiqueta} · {p.cliente}</li>)}
            </ol>
            <p className="break-all rounded-xl border border-slate-200 p-2 font-mono text-xs text-slate-600">{creada.link}</p>
            <div className="flex flex-wrap gap-2">
              <a className={BOTON_PRIMARIO} href={waDelivery(creada.ruta.repartidor_telefono, creada.ruta.repartidor, creada.link)} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" /> Mandar por WhatsApp</a>
              <BotonCopiar texto={creada.link} />
              <a className={BOTON} href={creada.link} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /> Abrir</a>
            </div>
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

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm font-semibold text-slate-700">
                Delivery
                <input className={INPUT} list="repartidores-usados" value={repartidor} maxLength={80} placeholder="Nombre" onChange={(e) => elegirRepartidor(e.target.value)} />
                <datalist id="repartidores-usados">{repartidores.map((r) => <option key={r.nombre} value={r.nombre} />)}</datalist>
              </label>
              <label className="space-y-1 text-sm font-semibold text-slate-700">
                Su WhatsApp (opcional)
                <input className={INPUT} inputMode="tel" value={telefono} maxLength={30} placeholder="0981 123456" onChange={(e) => setTelefono(e.target.value)} />
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" className="h-4 w-4 accent-[var(--brand)]" checked={ordenar} onChange={(e) => setOrdenar(e.target.checked)} />
              Ordenar las paradas por cercanía (según la ubicación de cada cliente)
            </label>
            {error ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <button type="button" className={BOTON} onClick={onClose} disabled={busy}>Cancelar</button>
              <button type="button" className={BOTON_PRIMARIO} onClick={() => void crear()} disabled={busy || !marcados.size || !repartidor.trim()}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Route className="h-4 w-4" />} Armar ruta ({marcados.size})
              </button>
            </div>
          </>
        )}
      </div>
    </CapaModal>
  );
}

const PUNTO: Record<string, string> = { asignado: "bg-slate-300", en_camino: "bg-blue-500", entregado: "bg-emerald-500", no_entregado: "bg-rose-500" };

export function HojasDeRuta({ rutas, onCambio }: { rutas: HojaDeRuta[]; onCambio: () => void }) {
  const [anulando, setAnulando] = useState<HojaDeRuta | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!rutas.length) return null;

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
      <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-[0.08em] text-slate-600"><Route className="h-4 w-4" /> Hojas de ruta</h2>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {rutas.map((r) => {
          const hechas = r.paradas.filter((p) => p.estado === "entregado").length;
          const camino = r.paradas.filter((p) => p.estado === "en_camino").length;
          return (
            <article key={r.id} className="min-w-0 space-y-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-bold text-slate-900">Ruta {r.numero} · {r.repartidor}</p>
                  <p className="text-xs text-slate-500">{fechaHora(r.creado_at)}{r.creado_por_nombre ? ` · ${r.creado_por_nombre}` : ""}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${r.estado === "activa" ? "bg-blue-50 text-blue-700" : "bg-emerald-50 text-emerald-700"}`}>
                  {r.estado === "activa" ? (camino ? <span className="inline-flex items-center gap-1"><Bike className="h-3 w-3" /> En camino</span> : "Activa") : "Terminada"}
                </span>
              </div>
              <p className="text-sm text-slate-700"><b className="tabular-nums">{hechas}/{r.paradas.length}</b> entregados</p>
              <div className="flex flex-wrap gap-1">
                {r.paradas.map((p) => (
                  <span key={p.pedido_id} title={`${p.etiqueta} · ${p.cliente}`} className="inline-flex items-center gap-1 rounded-full bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600 ring-1 ring-slate-200">
                    <span className={`h-2 w-2 rounded-full ${PUNTO[p.estado]}`} /> {p.etiqueta}
                  </span>
                ))}
              </div>
              {r.estado === "activa" ? (
                anulando?.id === r.id ? (
                  <div className="space-y-2 rounded-xl bg-rose-50 p-2.5 text-sm text-rose-900">
                    <p>¿Anular la ruta {r.numero}? Lo que no salió vuelve a Por preparar y el link deja de andar.</p>
                    {error ? <p className="text-rose-700">{error}</p> : null}
                    <div className="flex gap-2">
                      <button type="button" className={BOTON} onClick={() => setAnulando(null)} disabled={busy}>Volver</button>
                      <button type="button" className={`${BOTON} border-rose-300 text-rose-700`} onClick={() => void anular(r)} disabled={busy}>
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <TriangleAlert className="h-4 w-4" />} Anular
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <a className={BOTON} href={waDelivery(r.repartidor_telefono, r.repartidor, r.link)} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" /> WhatsApp</a>
                    <BotonCopiar texto={r.link} />
                    <a className={BOTON} href={r.link} target="_blank" rel="noreferrer" aria-label="Abrir la ruta"><ExternalLink className="h-4 w-4" /></a>
                    <button type="button" className={`${BOTON} text-rose-700`} onClick={() => setAnulando(r)} aria-label="Anular la ruta"><X className="h-4 w-4" /></button>
                  </div>
                )
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
