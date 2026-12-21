"use client";

/**
 * La hoja de ruta en el celular del delivery: paradas en orden, cómo llegar, a quién llamar, cuánto
 * cobrar, y los botones Salgo para allá → Entregado / No se pudo. Se refresca sola cada 30 s.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Bike, CheckCircle2, ChevronDown, Loader2, LocateFixed, MapPin, Navigation, Phone, TriangleAlert, XCircle } from "lucide-react";

type Parada = {
  id: string; secuencia: number; estado: "asignado" | "en_camino" | "entregado" | "no_entregado"; motivo: string | null; llego_at: string | null; etiqueta: string;
  cliente: string; telefono: string | null; direccion: string | null; ubicacion: [number, number] | null; nota: string | null;
  items: { cantidad: number; nombre: string }[]; cobrar: number; envio: { gratis: boolean; monto: number | null } | null; paga_total: boolean;
};
type Ruta = { numero: number; repartidor: string; estado: string; tienda: string; creado_at: string; paradas: Parada[] };

const gs = (n: number) => `Gs ${Math.round(n).toLocaleString("es-PY")}`;
const MOTIVOS = ["No estaba / no atendió", "Dirección equivocada", "Rechazó el pedido", "No llegué a tiempo"];

async function api<T>(token: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`/api/publico/ruta/${token}`, { ...init, headers: { "Content-Type": "application/json" }, cache: "no-store" });
  const j = (await r.json().catch(() => null)) as { ok: boolean; data?: T; error?: { message: string } } | null;
  if (!r.ok || !j?.ok) throw new Error(j?.error?.message ?? "No se pudo conectar");
  return j.data as T;
}

/**
 * Comparte la ubicación del celular mientras la página está abierta (receta 197): cada 15 s o al
 * moverse más de ~40 m. Pide mantener la pantalla prendida (Wake Lock) porque con el celular
 * bloqueado el navegador deja de mandar la ubicación. La elección queda guardada en el celular.
 */
function useCompartirUbicacion(token: string, activa: boolean) {
  const clave = `neura.ruta.gps.${token}`;
  const [estado, setEstado] = useState<"apagado" | "pidiendo" | "buscando" | "activo" | "denegado" | "sin_gps" | "error">("apagado");
  const [enviado, setEnviado] = useState<number | null>(null);
  const ultimo = useRef<{ lat: number; lng: number; t: number } | null>(null);
  const watch = useRef<number | null>(null);
  const lock = useRef<{ release: () => Promise<void> } | null>(null);

  const detener = useCallback(() => {
    if (watch.current != null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
    void lock.current?.release().catch(() => {});
    lock.current = null;
  }, []);

  const iniciar = useCallback(() => {
    if (!("geolocation" in navigator)) return setEstado("sin_gps");
    if (watch.current != null) return;
    setEstado("pidiendo");
    try { localStorage.setItem(clave, "1"); } catch { /* modo privado */ }
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    void wl?.request("screen").then((l) => { lock.current = l; }).catch(() => {});
    const enviar = (pos: GeolocationPosition) => {
      const { latitude: lat, longitude: lng, accuracy } = pos.coords;
      const u = ultimo.current;
      const lejos = !u || Math.hypot((lat - u.lat) * 111_000, (lng - u.lng) * 101_000) > 40;
      if (!lejos && u && Date.now() - u.t < 15_000) return;
      ultimo.current = { lat, lng, t: Date.now() };
      void fetch(`/api/publico/ruta/${token}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accion: "ubicacion", lat, lng, precision: Math.round(accuracy) }),
      }).then((r) => {
        if (r.ok) { setEstado("activo"); setEnviado(Date.now()); } else setEstado("error");
      }).catch(() => setEstado("error"));
    };
    const fallo = (e: GeolocationPositionError) => {
      if (e.code === e.PERMISSION_DENIED) { setEstado("denegado"); detener(); return; }
      // Sin señal todavía (adentro, recién prendido): el seguimiento sigue intentando.
      setEstado((x) => (x === "activo" ? x : "buscando"));
    };
    // Una primera posición rápida (aunque sea aproximada) y después la precisa, en continuo.
    navigator.geolocation.getCurrentPosition(enviar, fallo, { enableHighAccuracy: false, maximumAge: 60_000, timeout: 15_000 });
    watch.current = navigator.geolocation.watchPosition(enviar, fallo, { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 });
  }, [clave, detener, token]);

  // Si ya la había activado en este celular, sigue al volver a abrir el link.
  useEffect(() => {
    if (!activa) { detener(); return; }
    try { if (localStorage.getItem(clave) === "1") iniciar(); } catch { /* modo privado */ }
    return detener;
  }, [activa, clave, iniciar, detener]);
  // El Wake Lock se suelta al cambiar de app: se vuelve a pedir al volver.
  useEffect(() => {
    const vis = () => {
      if (document.visibilityState === "visible" && watch.current != null && !lock.current) {
        const wl = (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
        void wl?.request("screen").then((l) => { lock.current = l; }).catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", vis);
    return () => document.removeEventListener("visibilitychange", vis);
  }, []);
  return { estado, enviado, iniciar };
}

export function RutaDelivery({ token, color }: { token: string; color: string }) {
  const [ruta, setRuta] = useState<Ruta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const cargar = useCallback(async () => {
    try {
      setRuta(await api<Ruta>(token));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCargando(false);
    }
  }, [token]);
  const gps = useCompartirUbicacion(token, ruta?.estado === "activa");
  useEffect(() => {
    void cargar();
    const id = setInterval(() => { if (document.visibilityState === "visible") void cargar(); }, 30_000);
    return () => clearInterval(id);
  }, [cargar]);

  const estilo = { "--brand": color } as React.CSSProperties;
  if (cargando) return <div className="flex min-h-dvh items-center justify-center bg-slate-50" style={estilo}><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>;
  if (!ruta) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 p-6 text-center" style={estilo}>
        <div className="max-w-sm space-y-2">
          <TriangleAlert className="mx-auto h-10 w-10 text-amber-500" />
          <p className="text-lg font-bold text-slate-900">{error === "Ruta no encontrada" ? "Esta hoja de ruta no existe o fue anulada" : "No pudimos cargar la ruta"}</p>
          <p className="text-sm text-slate-500">Pedile a la tienda el link actualizado.</p>
        </div>
      </div>
    );
  }
  const pendientes = ruta.paradas.filter((p) => p.estado === "asignado" || p.estado === "en_camino");
  const hechas = ruta.paradas.filter((p) => p.estado === "entregado").length;
  const aCobrar = pendientes.reduce((a, p) => a + p.cobrar, 0);
  // Google Maps con todas las paradas que faltan (máx. 10 puntos por link).
  const conMapa = pendientes.filter((p) => p.ubicacion);
  const recorrido = conMapa.length
    ? `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${conMapa[conMapa.length - 1].ubicacion!.join(",")}${conMapa.length > 1 ? `&waypoints=${conMapa.slice(0, -1).slice(0, 9).map((p) => p.ubicacion!.join(",")).join("|")}` : ""}`
    : null;

  return (
    <div className="min-h-dvh bg-slate-50 pb-10" style={estilo}>
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-xl px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{ruta.tienda} · Ruta {ruta.numero}</p>
          <p className="text-lg font-bold text-slate-900">Hola {ruta.repartidor.split(" ")[0]} 👋</p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${ruta.paradas.length ? (hechas / ruta.paradas.length) * 100 : 0}%` }} />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {hechas} de {ruta.paradas.length} entregados{aCobrar ? ` · te falta cobrar ${gs(aCobrar)}` : ""}
          </p>
        </div>
      </header>
      <main className="mx-auto max-w-xl space-y-3 px-4 pt-4">
        {ruta.estado !== "activa" ? (
          <p className="rounded-2xl bg-emerald-50 p-4 text-center text-sm font-semibold text-emerald-800">✅ Ruta terminada. ¡Gracias!</p>
        ) : recorrido ? (
          <a href={recorrido} target="_blank" rel="noreferrer" className="flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white text-sm font-semibold text-slate-800 shadow-sm">
            <Navigation className="h-4 w-4" /> Ver todo el recorrido en Google Maps
          </a>
        ) : null}
        {ruta.estado === "activa" ? (
          gps.estado === "activo" ? (
            <p className="flex items-center gap-2 rounded-2xl bg-blue-50 p-3 text-sm text-blue-900"><LocateFixed className="h-4 w-4 shrink-0" /> Compartiendo tu ubicación: el cliente te ve en el mapa. Dejá esta pantalla abierta.</p>
          ) : gps.estado === "buscando" ? (
            <p className="flex items-center gap-2 rounded-2xl bg-blue-50 p-3 text-sm text-blue-900"><Loader2 className="h-4 w-4 shrink-0 animate-spin" /> Buscando señal de GPS… Si estás adentro, salí afuera un momento.</p>
          ) : gps.estado === "error" ? (
            <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">No se pudo mandar tu ubicación (¿sin internet?). Se vuelve a intentar sola.</p>
          ) : gps.estado === "denegado" ? (
            <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">
              El celular no dio permiso de ubicación. En iPhone: Ajustes › Privacidad › Localización (activada) › Safari › &quot;Al usar la app&quot;. En Android: tocá el candado de la barra de direcciones › Permisos › Ubicación. Después recargá esta página.
            </p>
          ) : gps.estado === "sin_gps" ? null : (
            <button type="button" onClick={gps.iniciar} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 text-sm font-semibold text-blue-800">
              {gps.estado === "pidiendo" ? <Loader2 className="h-4 w-4 animate-spin" /> : <LocateFixed className="h-4 w-4" />} Compartir mi ubicación con los clientes
            </button>
          )
        ) : null}
        {error ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{error}</p> : null}
        {ruta.paradas.map((p) => <TarjetaParada key={p.id} token={token} p={p} activa={ruta.estado === "activa"} onCambio={cargar} alSalir={gps.iniciar} />)}
      </main>
    </div>
  );
}

function TarjetaParada({ token, p, activa, onCambio, alSalir }: { token: string; p: Parada; activa: boolean; onCambio: () => Promise<void>; alSalir: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fallo, setFallo] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [abierta, setAbierta] = useState(p.estado === "asignado" || p.estado === "en_camino");
  const cerrada = p.estado === "entregado" || p.estado === "no_entregado";

  async function marcar(accion: "en_camino" | "llegue" | "entregado" | "no_entregado") {
    // Al salir hacia un cliente arranca el GPS (es un toque del delivery: el celular puede pedir permiso).
    if (accion === "en_camino") alSalir();
    setBusy(accion);
    setError(null);
    try {
      await api(token, { method: "POST", body: JSON.stringify({ parada: p.id, accion, motivo: accion === "no_entregado" ? motivo : null }) });
      setFallo(false);
      await onCambio();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  const tel = (p.telefono ?? "").replace(/\D/g, "");
  const maps = p.ubicacion ? `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${p.ubicacion.join(",")}` : null;
  const waze = p.ubicacion ? `https://waze.com/ul?ll=${p.ubicacion.join(",")}&navigate=yes` : null;
  const borde = p.estado === "en_camino" ? "border-blue-300 ring-2 ring-blue-100" : p.estado === "entregado" ? "border-emerald-200 opacity-70" : p.estado === "no_entregado" ? "border-rose-200 opacity-70" : "border-slate-200";

  return (
    <article className={`overflow-hidden rounded-2xl border bg-white shadow-sm ${borde}`}>
      <button type="button" className="flex w-full items-center gap-3 p-4 text-left" onClick={() => setAbierta((v) => !v)} aria-expanded={abierta}>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ${p.estado === "entregado" ? "bg-emerald-500" : p.estado === "no_entregado" ? "bg-rose-500" : p.estado === "en_camino" ? "bg-blue-600" : "bg-slate-800"}`}>
          {p.estado === "entregado" ? <CheckCircle2 className="h-5 w-5" /> : p.estado === "no_entregado" ? <XCircle className="h-5 w-5" /> : p.secuencia}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold text-slate-900">{p.cliente}</span>
          <span className="block text-xs text-slate-500">
            {p.etiqueta}
            {p.estado === "en_camino" ? " · en camino" : p.estado === "entregado" ? " · entregado" : p.estado === "no_entregado" ? ` · no entregado${p.motivo ? `: ${p.motivo}` : ""}` : ""}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-sm font-bold tabular-nums text-slate-900">{p.cobrar ? gs(p.cobrar) : "Nada"}</span>
          <span className="block text-[11px] text-slate-500">a cobrar</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${abierta ? "rotate-180" : ""}`} />
      </button>
      {abierta ? (
        <div className="space-y-3 border-t border-slate-100 p-4 pt-3">
          {p.direccion ? <p className="flex gap-2 text-sm text-slate-700"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" /><span className="[overflow-wrap:anywhere]">{p.direccion}</span></p> : null}
          {p.nota ? <p className="rounded-xl bg-amber-50 p-2.5 text-sm text-amber-900">{p.nota}</p> : null}
          <ul className="text-sm text-slate-700">{p.items.map((i, k) => <li key={k}><b className="tabular-nums">{i.cantidad.toLocaleString("es-PY")}</b> × {i.nombre}</li>)}</ul>
          <div className="rounded-xl bg-slate-50 p-2.5 text-sm text-slate-700">
            {p.paga_total ? <p>Paga el pedido al recibir: <b>{gs(p.cobrar - (p.envio?.monto ?? 0))}</b></p> : <p>El pedido ya está pagado.</p>}
            <p>Envío: {p.envio ? (p.envio.gratis ? <b>gratis</b> : <b>{gs(p.envio.monto ?? 0)}</b>) : "preguntá a la tienda"}</p>
            <p className="mt-1 font-bold text-slate-900">Cobrar: {p.cobrar ? gs(p.cobrar) : "nada"}</p>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {maps ? <a href={maps} target="_blank" rel="noreferrer" className="flex min-h-11 items-center justify-center gap-1 rounded-xl border border-slate-200 text-sm font-semibold text-slate-800"><Navigation className="h-4 w-4" /> Maps</a> : null}
            {waze ? <a href={waze} target="_blank" rel="noreferrer" className="flex min-h-11 items-center justify-center rounded-xl border border-slate-200 text-sm font-semibold text-slate-800">Waze</a> : null}
            {tel ? <a href={`tel:+${tel}`} className="flex min-h-11 items-center justify-center gap-1 rounded-xl border border-slate-200 text-sm font-semibold text-slate-800"><Phone className="h-4 w-4" /> Llamar</a> : null}
          </div>
          {error ? <p className="rounded-xl bg-rose-50 p-2.5 text-sm text-rose-700">{error}</p> : null}
          {activa && !cerrada ? (
            fallo ? (
              <div className="space-y-2 rounded-xl bg-rose-50 p-3">
                <p className="text-sm font-semibold text-rose-900">¿Por qué no se pudo entregar?</p>
                <div className="flex flex-wrap gap-1.5">
                  {MOTIVOS.map((m) => (
                    <button key={m} type="button" onClick={() => setMotivo(m)} className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ${motivo === m ? "bg-rose-600 text-white ring-rose-600" : "bg-white text-rose-800 ring-rose-200"}`}>{m}</button>
                  ))}
                </div>
                <input className="min-h-11 w-full rounded-xl border border-rose-200 bg-white px-3 text-base" placeholder="Otro motivo" maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className="min-h-12 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700" onClick={() => setFallo(false)} disabled={!!busy}>Volver</button>
                  <button type="button" className="flex min-h-12 items-center justify-center gap-1 rounded-xl bg-rose-600 text-sm font-bold text-white disabled:opacity-50" onClick={() => void marcar("no_entregado")} disabled={!!busy || !motivo.trim()}>
                    {busy === "no_entregado" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Confirmar
                  </button>
                </div>
              </div>
            ) : p.estado === "asignado" ? (
              <button type="button" className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 text-base font-bold text-white shadow-sm disabled:opacity-60" onClick={() => void marcar("en_camino")} disabled={!!busy}>
                {busy === "en_camino" ? <Loader2 className="h-5 w-5 animate-spin" /> : <Bike className="h-5 w-5" />} Salgo para allá
              </button>
            ) : (
              <div className="space-y-2">
                {p.llego_at ? (
                  <p className="flex items-center justify-center gap-1.5 text-sm font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Le avisamos que llegaste</p>
                ) : (
                  <button type="button" className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-blue-600 bg-white text-base font-bold text-blue-700 disabled:opacity-60" onClick={() => void marcar("llegue")} disabled={!!busy}>
                    {busy === "llegue" ? <Loader2 className="h-5 w-5 animate-spin" /> : <MapPin className="h-5 w-5" />} Llegué: avisar al cliente
                  </button>
                )}
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <button type="button" className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-base font-bold text-white shadow-sm disabled:opacity-60" onClick={() => void marcar("entregado")} disabled={!!busy}>
                  {busy === "entregado" ? <Loader2 className="h-5 w-5 animate-spin" /> : <CheckCircle2 className="h-5 w-5" />} Entregado
                </button>
                <button type="button" className="min-h-14 rounded-xl border border-rose-200 bg-white px-4 text-sm font-semibold text-rose-700" onClick={() => setFallo(true)} disabled={!!busy}>No se pudo</button>
              </div>
              </div>
            )
          ) : null}
          {activa && p.estado === "asignado" && !fallo ? <p className="text-center text-xs text-slate-500">Al tocar, le avisamos al cliente por WhatsApp que vas en camino.</p> : null}
        </div>
      ) : null}
    </article>
  );
}
