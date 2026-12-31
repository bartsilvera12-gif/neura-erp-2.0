"use client";

/**
 * El celular del delivery (recetas 196–198): paradas en orden, cómo llegar, a quién llamar, cuánto
 * cobrar, y los botones Salgo para allá → Llegué → Entregado / No se pudo. Se refresca sola cada 20 s.
 *   - /delivery/<token>: su página fija; le aparecen solas las rutas que le arma la tienda.
 *   - /ruta/<token>: una ruta suelta (links viejos).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Bike, CheckCircle2, ChevronDown, Loader2, LocateFixed, MapPin, MessageCircle, MessageSquare, Navigation, Package, Phone, TriangleAlert, XCircle, FileText, Printer, Minus, Plus, X } from "lucide-react";

type Parada = {
  id: string; secuencia: number; estado: "asignado" | "en_camino" | "entregado" | "no_entregado"; motivo: string | null; llego_at: string | null; etiqueta: string;
  cliente: string; telefono: string | null; direccion: string | null; ubicacion: [number, number] | null; nota: string | null;
  items: { cantidad: number; nombre: string }[]; cobrar: number; envio: { gratis: boolean; monto: number | null } | null; paga_total: boolean;
  /** Km en línea recta desde la parada anterior (o desde el punto de partida). */
  km?: number | null;
  /** Comentario de la tienda para esta entrega (receta 204). */
  comentario?: string | null;
  /** Cuándo la entregó (para lo ganado en el día). */
  entregado_at?: string | null;
};
type Ruta = {
  token: string; numero: number; repartidor: string; estado: string; tienda: string; creado_at: string; paradas: Parada[];
  partida?: { nombre: string; ubicacion: [number, number] } | null;
  comentario?: string | null;
};
type Ganancia = { monto: number; entregas: number };
type EnMano = { hoy: string; inicio: number; retiro: number; devolucion: number; encomienda?: number; entregado: number; en_mano: number; control: boolean };
type Pagina = { nombre: string; tienda: string; rutas: Ruta[]; ganancias?: { hoy: Ganancia; semana: Ganancia; mes: Ganancia; total: Ganancia }; stock?: EnMano | null };
export type FuenteDelivery = { tipo: "ruta" | "repartidor"; token: string };
const urlDe = (f: FuenteDelivery) => `/api/publico/${f.tipo}/${f.token}`;

const gs = (n: number) => `Gs ${Math.round(n).toLocaleString("es-PY")}`;
/** 595983356352 → "0983 356 352". */
const telLegible = (t: string) => {
  const local = t.startsWith("595") ? `0${t.slice(3)}` : t;
  return local.length === 10 ? `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}` : local;
};
/** "PENDRIVE DE MÚSICA" → "Pendrive de música". */
const legibleProd = (t: string) => (t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t);
const MOTIVOS = ["No estaba / no atendió", "Dirección equivocada", "Rechazó el pedido", "No llegué a tiempo"];

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "Content-Type": "application/json" }, cache: "no-store" });
  const j = (await r.json().catch(() => null)) as { ok: boolean; data?: T; error?: { message: string } } | null;
  if (!r.ok || !j?.ok) throw new Error(j?.error?.message ?? "No se pudo conectar");
  return j.data as T;
}

/**
 * Comparte la ubicación del celular mientras la página está abierta (receta 197): cada 15 s o al
 * moverse más de ~40 m. Pide mantener la pantalla prendida (Wake Lock) porque con el celular
 * bloqueado el navegador deja de mandar la ubicación. La elección queda guardada en el celular.
 */
function useCompartirUbicacion(fuente: FuenteDelivery, activa: boolean) {
  const token = fuente.token;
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
      void fetch(urlDe(fuente), {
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
  }, [clave, detener, fuente]);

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

export function PanelDelivery({ fuente, color }: { fuente: FuenteDelivery; color: string }) {
  const [pag, setPag] = useState<Pagina | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [constancia, setConstancia] = useState(false);
  // "Retirar y hacer constancia" (en Para retirar del local) abre el contador de la tarjeta de retiros.
  const [pedirRetiro, setPedirRetiro] = useState(0);
  const cargar = useCallback(async () => {
    try {
      if (fuente.tipo === "ruta") {
        const { ganancias, ...r } = await api<Ruta & { ganancias?: Pagina["ganancias"] }>(urlDe(fuente));
        setPag({ nombre: r.repartidor, tienda: r.tienda, rutas: [{ ...r, token: fuente.token }], ganancias });
      } else {
        setPag(await api<Pagina>(urlDe(fuente)));
      }
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCargando(false);
    }
  }, [fuente]);
  const activas = (pag?.rutas ?? []).filter((r) => r.estado === "activa");
  const gps = useCompartirUbicacion(fuente, activas.length > 0);
  useEffect(() => {
    void cargar();
    const id = setInterval(() => { if (document.visibilityState === "visible") void cargar(); }, 20_000);
    return () => clearInterval(id);
  }, [cargar]);

  const estilo = { "--brand": color } as React.CSSProperties;
  if (cargando) return <div className="flex min-h-dvh items-center justify-center bg-slate-50" style={estilo}><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>;
  if (!pag) {
    const noExiste = error === "Ruta no encontrada" || error === "Delivery no encontrado";
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 p-6 text-center" style={estilo}>
        <div className="max-w-sm space-y-2">
          <TriangleAlert className="mx-auto h-10 w-10 text-amber-500" />
          <p className="text-lg font-bold text-slate-900">{noExiste ? (fuente.tipo === "ruta" ? "Esta hoja de ruta no existe o fue anulada" : "Este link ya no está activo") : "No pudimos cargar tus entregas"}</p>
          <p className="text-sm text-slate-500">{noExiste ? "Pedile a la tienda tu link actualizado." : "Revisá tu conexión: se vuelve a intentar sola."}</p>
        </div>
      </div>
    );
  }
  // Con dos rutas a la vez: se trabaja la más vieja; las otras esperan abajo, cerradas, y arrancan
  // solas cuando esta termina (la ruta se cierra cuando no le queda nada pendiente).
  const actual = activas[0] ?? null;
  const siguientes = activas.slice(1);
  const paradasActivas = actual ? actual.paradas : [];
  const pendientes = paradasActivas.filter((p) => p.estado === "asignado" || p.estado === "en_camino");
  const hechas = paradasActivas.filter((p) => p.estado === "entregado").length;
  const aCobrar = pendientes.reduce((a, p) => a + p.cobrar, 0);
  // Productos a retirar del local: los de las entregas que faltan, sumados por producto.
  const porProducto = new Map<string, number>();
  for (const p of pendientes) for (const it of p.items) porProducto.set(it.nombre, (porProducto.get(it.nombre) ?? 0) + it.cantidad);
  const aRetirar = [...porProducto].map(([nombre, cantidad]) => ({ nombre, cantidad })).sort((a, b) => b.cantidad - a.cantidad);
  const totalCargar = aRetirar.reduce((a, c) => a + c.cantidad, 0);
  // Lo que gana el delivery: el envío de cada entrega (se lo paga el cliente al recibir). Hoy: las que ya
  // entregó (de todas sus rutas del día) y lo que le falta ganar con las pendientes (también las siguientes).
  const envioDe = (p: Parada) => (p.envio && !p.envio.gratis ? p.envio.monto ?? 0 : 0);
  const diaPY = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });
  const hoyPY = diaPY(new Date().toISOString());
  // Solo lo entregado HOY (la página también muestra rutas que terminaron en las últimas 12 h).
  const entregadasHoyL = pag.rutas.flatMap((r) => r.paradas).filter((p) => p.estado === "entregado" && p.entregado_at && diaPY(p.entregado_at) === hoyPY);
  const ganado = entregadasHoyL.reduce((a, p) => a + envioDe(p), 0);
  const entregadasHoy = entregadasHoyL.length;
  const porGanar = activas.flatMap((r) => r.paradas).filter((p) => p.estado === "asignado" || p.estado === "en_camino").reduce((a, p) => a + envioDe(p), 0);
  // Lo cobrado en efectivo que NO es suyo (el pedido que pagan al recibir): lo rinde a la tienda.
  const paraTiendaDe = (p: Parada) => Math.max(0, p.cobrar - envioDe(p));
  const aRendir = entregadasHoyL.reduce((a, p) => a + paraTiendaDe(p), 0);
  // Google Maps con todas las paradas que faltan (máx. 10 puntos por link).
  const conMapa = pendientes.filter((p) => p.ubicacion);
  // Punto de partida de la ruta (receta 203): sale de ahí mientras no arrancó ninguna entrega.
  const partida = actual?.partida ?? null;
  const desdePartida = partida && !paradasActivas.some((p) => p.estado !== "asignado");
  const recorrido = conMapa.length
    ? `https://www.google.com/maps/dir/?api=1&travelmode=driving${desdePartida ? `&origin=${partida!.ubicacion.join(",")}` : ""}&destination=${conMapa[conMapa.length - 1].ubicacion!.join(",")}${conMapa.length > 1 ? `&waypoints=${conMapa.slice(0, -1).slice(0, 9).map((p) => p.ubicacion!.join(",")).join("|")}` : ""}`
    : null;
  const terminadas = pag.rutas.filter((r) => r.estado !== "activa");

  const proxima = pendientes.find((p) => p.estado === "en_camino") ?? pendientes[0] ?? null;
  const cerradas = paradasActivas.filter((p) => p.estado === "entregado" || p.estado === "no_entregado");
  const rutaDe = (id: string) => pag.rutas.find((r) => r.paradas.some((p) => p.id === id))?.token ?? "";
  const fecha = new Date().toLocaleDateString("es-PY", { timeZone: "America/Asuncion", weekday: "long", day: "numeric", month: "long" });
  const hoy = fecha.charAt(0).toUpperCase() + fecha.slice(1);

  return (
    <div className="min-h-dvh bg-[#f3f4f6] pb-12" style={estilo}>
      {/* Cabecera con el color de la tienda: saludo, estado del GPS y el resumen del día. */}
      <header className="relative overflow-hidden px-4 pb-16 pt-5 text-white" style={{ background: `linear-gradient(150deg, ${color} 0%, color-mix(in srgb, ${color} 70%, black) 100%)` }}>
        <span className="pointer-events-none absolute -right-10 -top-12 h-44 w-44 rounded-full bg-white/10" />
        <span className="pointer-events-none absolute -bottom-16 left-10 h-36 w-36 rounded-full bg-white/5" />
        <div className="relative mx-auto max-w-xl">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-white/75">{pag.tienda}{fuente.tipo === "ruta" && pag.rutas[0] ? ` · Ruta ${pag.rutas[0].numero}` : ""}</p>
            {activas.length ? <PildoraGps estado={gps.estado} onActivar={gps.iniciar} /> : null}
          </div>
          <h1 className="mt-2 text-[28px] font-extrabold leading-tight tracking-tight">Hola {pag.nombre.split(" ")[0]} 👋</h1>
          <p className="text-sm text-white/75">{hoy}</p>
        </div>
      </header>

      <main className="relative mx-auto -mt-12 max-w-xl space-y-4 px-3">
        <section className="grid grid-cols-3 divide-x divide-slate-100 rounded-3xl bg-white py-3.5 shadow-lg shadow-slate-900/5 ring-1 ring-slate-200/60">
          <Dato n={pendientes.length} t={pendientes.length === 1 ? "pendiente" : "pendientes"} />
          <Dato n={hechas} t={hechas === 1 ? "entregado" : "entregados"} verde />
          <Dato n={aCobrar ? gs(aCobrar).replace("Gs ", "") : "0"} t="Gs a cobrar" chico />
        </section>

        {/* Lo ganado con los envíos: hoy (con lo que falta), la semana, el mes o el total. */}
        {ganado || porGanar || pag.ganancias?.total.monto ? (
          <Ganancias ganado={ganado} entregadasHoy={entregadasHoy} porGanar={porGanar} ganancias={pag.ganancias} aRendir={aRendir} />
        ) : null}

        {/* Retiros del local (receta 206): cuánto retiró hoy, cuánto entregó y cuánto le queda en mano. */}
        {fuente.tipo === "repartidor" && pag.stock ? (
          <Retiros
            token={fuente.token} stock={pag.stock} sugerido={Math.max(0, totalCargar - pag.stock.en_mano)}
            tienda={pag.tienda} repartidor={pag.nombre} ruta={actual?.numero ?? null} onCambio={cargar} senal={pedirRetiro}
          />
        ) : null}

        {/* Comentarios de la tienda para la ruta (receta 204). */}
        {(actual ? [actual] : []).filter((r) => r.comentario).map((r) => (
          <p key={r.token} className="flex items-start gap-2 rounded-3xl bg-[color-mix(in_srgb,var(--brand)_10%,white)] p-4 text-sm text-slate-800 ring-1 ring-[color-mix(in_srgb,var(--brand)_25%,white)]">
            <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" />
            <span><b className="text-[var(--brand)]">De la tienda:</b> {r.comentario}</span>
          </p>
        ))}

        {/* Lo que tiene que cargar antes de salir: los productos de las entregas que faltan, sumados. */}
        {aRetirar.length ? (
          <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200/60">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.12em] text-slate-500"><Package className="h-4 w-4 text-[var(--brand)]" /> Para retirar del local</h2>
              <span className="text-xs font-semibold text-slate-500">{totalCargar} {totalCargar === 1 ? "producto" : "productos"}</span>
            </div>
            <ul className="mt-2 space-y-1.5">
              {aRetirar.map((c) => (
                <li key={c.nombre} className="flex items-center gap-3 text-sm text-slate-800">
                  <span className="flex h-8 min-w-8 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--brand)_12%,white)] px-2 text-base font-extrabold tabular-nums text-[var(--brand)]">{c.cantidad}</span>
                  <span className="min-w-0 flex-1 truncate">{legibleProd(c.nombre)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-slate-400">Suma de las {pendientes.length} {pendientes.length === 1 ? "entrega que falta" : "entregas que faltan"}.</p>
            {fuente.tipo === "repartidor" && pag.stock ? (
              <button onClick={() => setPedirRetiro((x) => x + 1)} className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 py-2.5 text-sm font-semibold text-slate-700 active:bg-slate-100">
                <FileText className="h-4 w-4" /> Elegir cuántos saco y hacer la constancia
              </button>
            ) : (
              <button onClick={() => setConstancia(true)} className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 py-2.5 text-sm font-semibold text-slate-700 active:bg-slate-100">
                <FileText className="h-4 w-4" /> Constancia de retiro
              </button>
            )}
          </section>
        ) : null}
        {constancia ? (
          <ConstanciaRetiro tienda={pag.tienda} repartidor={pag.nombre} ruta={actual?.numero ?? null} cantidad={totalCargar} onCerrar={() => setConstancia(false)} />
        ) : null}

        {gps.estado === "denegado" && activas.length ? (
          <p className="rounded-2xl bg-amber-50 p-3.5 text-sm text-amber-900 ring-1 ring-amber-200">
            <b>El celular no dio permiso de ubicación.</b> En iPhone: Ajustes › Privacidad › Localización › Safari › &quot;Al usar la app&quot;. En Android: candado de la barra de direcciones › Permisos › Ubicación. Después recargá.
          </p>
        ) : null}
        {error ? <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">{error}</p> : null}

        {!activas.length ? (
          <section className="space-y-2 rounded-3xl bg-white px-6 py-10 text-center shadow-sm ring-1 ring-slate-200/60">
            <p className="text-5xl">{terminadas.length ? "🏁" : "🛵"}</p>
            <p className="pt-2 text-lg font-extrabold text-slate-900">{terminadas.length ? "¡Terminaste todo por ahora!" : "Sin entregas por ahora"}</p>
            <p className="text-sm text-slate-500">Cuando te armen una ruta, aparece acá sola.</p>
            {fuente.tipo === "repartidor" ? <p className="mx-auto max-w-xs pt-3 text-xs text-slate-400">Guardá esta página en la pantalla de inicio (Compartir › Agregar a inicio) y abrila como una app.</p> : null}
          </section>
        ) : null}

        {proxima ? (
          <section className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-xs font-bold uppercase tracking-[0.12em] text-slate-500">{proxima.estado === "en_camino" ? "Vas hacia" : "Próxima entrega"}</h2>
              {recorrido && pendientes.length > 1 ? (
                <a href={recorrido} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-bold text-[var(--brand)]"><Navigation className="h-3.5 w-3.5" /> Recorrido completo</a>
              ) : null}
            </div>
            {desdePartida ? (
              <p className="flex items-center gap-1.5 px-1 text-xs text-slate-500">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--brand)]" /> <span>Salís de <b className="text-slate-700">{partida!.nombre}</b> · ordenado de la más cercana a la más lejana</span>
              </p>
            ) : null}
            <TarjetaParada key={proxima.id} rutaToken={rutaDe(proxima.id)} p={proxima} activa destacada onCambio={cargar} alSalir={gps.iniciar} />
          </section>
        ) : null}

        {pendientes.length > 1 ? (
          <section className="space-y-2">
            <h2 className="px-1 text-xs font-bold uppercase tracking-[0.12em] text-slate-500">Después</h2>
            {pendientes.filter((p) => p.id !== proxima?.id).map((p) => (
              <TarjetaParada key={p.id} rutaToken={rutaDe(p.id)} p={p} activa onCambio={cargar} alSalir={gps.iniciar} />
            ))}
          </section>
        ) : null}

        {siguientes.map((r) => <RutaSiguiente key={r.token} r={r} />)}

        {/* Lo hecho en la ruta actual; las rutas anteriores, cada una aparte y cerrada. */}
        {cerradas.length ? (
          <section className="space-y-2">
            <h2 className="px-1 text-xs font-bold uppercase tracking-[0.12em] text-slate-500">Hechas en esta ruta{actual ? ` (ruta ${actual.numero})` : ""}</h2>
            {cerradas.map((p) => (
              <TarjetaParada key={p.id} rutaToken={rutaDe(p.id)} p={p} activa={false} onCambio={cargar} alSalir={gps.iniciar} />
            ))}
          </section>
        ) : null}
        {terminadas.length ? (
          <section className="space-y-2">
            <h2 className="px-1 text-xs font-bold uppercase tracking-[0.12em] text-slate-500">Rutas anteriores</h2>
            {[...terminadas].reverse().map((r) => <RutaAnterior key={r.token} r={r} />)}
          </section>
        ) : null}
      </main>
    </div>
  );
}

/** Una ruta que espera a que termine la actual: cerrada, abajo de todo; se puede mirar sin marcar nada. */
function RutaSiguiente({ r }: { r: Ruta }) {
  const [abierta, setAbierta] = useState(false);
  const n = r.paradas.length;
  const cobrar = r.paradas.reduce((a, p) => a + p.cobrar, 0);
  const hora = new Date(r.creado_at).toLocaleTimeString("es-PY", { timeZone: "America/Asuncion", hour: "2-digit", minute: "2-digit", hour12: false });
  return (
    <section className="overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-slate-200/60">
      <button type="button" className="flex w-full items-center gap-3 p-4 text-left" onClick={() => setAbierta((v) => !v)} aria-expanded={abierta}>
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-100 text-lg">⏭️</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-extrabold text-slate-900">Siguiente: ruta {r.numero}</span>
          <span className="block text-xs text-slate-500">{n} {n === 1 ? "entrega" : "entregas"} · {cobrar ? `${gs(cobrar)} a cobrar · ` : ""}armada {hora}. Arranca sola cuando termines esta.</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${abierta ? "rotate-180" : ""}`} />
      </button>
      {abierta ? (
        <ol className="space-y-1 border-t border-slate-100 px-4 py-3">
          {r.paradas.map((p, i) => (
            <li key={p.id} className="flex items-center gap-2 text-sm text-slate-700">
              <span className="w-5 shrink-0 text-right font-bold tabular-nums text-slate-400">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{p.cliente}</b>{p.direccion ? ` · ${p.direccion}` : ""}</span>
              {p.cobrar ? <span className="shrink-0 text-xs font-semibold tabular-nums text-amber-800">{gs(p.cobrar)}</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

/** "Ganaste": hoy (con lo que falta en las pendientes), esta semana, este mes o en total. */
function Ganancias({ ganado, entregadasHoy, porGanar, ganancias, aRendir = 0 }: {
  ganado: number; entregadasHoy: number; porGanar: number; aRendir?: number;
  ganancias?: { hoy: Ganancia; semana: Ganancia; mes: Ganancia; total: Ganancia };
}) {
  const [periodo, setPeriodo] = useState<"hoy" | "semana" | "mes" | "total">("hoy");
  // Hoy se calcula en vivo con lo que ve en pantalla; el resto viene del servidor (todo su historial).
  const dato = periodo === "hoy" ? { monto: ganado, entregas: entregadasHoy } : ganancias?.[periodo] ?? { monto: 0, entregas: 0 };
  const TITULO = { hoy: "Ganaste hoy", semana: "Ganaste esta semana", mes: "Ganaste este mes", total: "Ganaste en total" } as const;
  return (
    <section className="rounded-3xl bg-emerald-600 p-4 text-white shadow-md shadow-emerald-600/20">
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/15 text-2xl">💰</span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-white/80">{TITULO[periodo]}</p>
          <p className="text-2xl font-extrabold tabular-nums leading-tight">{gs(dato.monto)}</p>
          <p className="text-xs text-white/80">
            {dato.entregas} {dato.entregas === 1 ? "entrega" : "entregas"}{periodo === "hoy" && porGanar ? ` · faltan ${gs(porGanar)} en las pendientes` : ""}
          </p>
        </div>
      </div>
      {/* Lo cobrado de pedidos que pagan al recibir: no es suyo, lo entrega a la tienda. */}
      {periodo === "hoy" && aRendir ? (
        <p className="mt-3 rounded-2xl bg-white/15 px-3 py-2 text-xs font-semibold">🏪 Para la tienda (efectivo de pedidos): {gs(aRendir)} · no es tuyo, se rinde</p>
      ) : null}
      {ganancias ? (
        <div className="mt-3 grid grid-cols-4 gap-1 rounded-2xl bg-white/15 p-1">
          {(["hoy", "semana", "mes", "total"] as const).map((k) => (
            <button key={k} type="button" onClick={() => setPeriodo(k)}
              className={`rounded-xl py-1.5 text-xs font-bold transition ${periodo === k ? "bg-white text-emerald-700 shadow" : "text-white/90"}`}>
              {k === "hoy" ? "Hoy" : k === "semana" ? "Semana" : k === "mes" ? "Mes" : "Total"}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** Una ruta ya terminada: cerrada, con su número, fecha y resultado; se abre para ver cada entrega. */
function RutaAnterior({ r }: { r: Ruta }) {
  const [abierta, setAbierta] = useState(false);
  const ok = r.paradas.filter((p) => p.estado === "entregado").length;
  const no = r.paradas.filter((p) => p.estado === "no_entregado").length;
  const dia = new Date(r.creado_at).toLocaleDateString("es-PY", { timeZone: "America/Asuncion", day: "2-digit", month: "2-digit" });
  const hoy = new Date().toLocaleDateString("es-PY", { timeZone: "America/Asuncion", day: "2-digit", month: "2-digit" });
  return (
    <div className="overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-slate-200/60">
      <button type="button" className="flex w-full items-center gap-3 p-4 text-left" onClick={() => setAbierta((v) => !v)} aria-expanded={abierta}>
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600"><CheckCircle2 className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-extrabold text-slate-900">Ruta {r.numero} · {dia === hoy ? "hoy" : dia}</span>
          <span className="block text-xs text-slate-500">{ok} {ok === 1 ? "entregada" : "entregadas"}{no ? ` · ${no} no ${no === 1 ? "entregada" : "entregadas"}` : ""}</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${abierta ? "rotate-180" : ""}`} />
      </button>
      {abierta ? (
        <ol className="space-y-1.5 border-t border-slate-100 px-4 py-3">
          {r.paradas.map((p) => (
            <li key={p.id} className="flex items-center gap-2 text-sm">
              {p.estado === "entregado" ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> : p.estado === "no_entregado" ? <XCircle className="h-4 w-4 shrink-0 text-rose-600" /> : <span className="h-4 w-4 shrink-0" />}
              <span className="min-w-0 flex-1 truncate text-slate-800"><b className="font-semibold">{p.cliente}</b> <span className="text-slate-400">· {p.etiqueta}</span></span>
              {p.estado === "no_entregado" && p.motivo ? <span className="max-w-[45%] shrink-0 truncate text-xs text-rose-700">{p.motivo}</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function Dato({ n, t, verde = false, chico = false }: { n: number | string; t: string; verde?: boolean; chico?: boolean }) {
  return (
    <div className="px-2 text-center">
      <p className={`font-extrabold tabular-nums tracking-tight ${chico ? "text-xl leading-8" : "text-2xl leading-8"} ${verde ? "text-emerald-600" : "text-slate-900"}`}>{n}</p>
      <p className="text-[11px] font-medium text-slate-500">{t}</p>
    </div>
  );
}

/** El estado del GPS, chiquito y siempre a la vista; si está apagado, es el botón para prenderlo. */
function PildoraGps({ estado, onActivar }: { estado: string; onActivar: () => void }) {
  if (estado === "activo") return <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-300" /> Ubicación activa</span>;
  if (estado === "buscando" || estado === "pidiendo") return <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur"><Loader2 className="h-3 w-3 animate-spin" /> Buscando GPS…</span>;
  if (estado === "error") return <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/90 px-3 py-1 text-xs font-semibold text-amber-950">Sin conexión</span>;
  if (estado === "denegado" || estado === "sin_gps") return <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">Ubicación apagada</span>;
  return (
    <button type="button" onClick={onActivar} className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-slate-900 shadow">
      <LocateFixed className="h-3.5 w-3.5" /> Activar ubicación
    </button>
  );
}

function TarjetaParada({ rutaToken, p, activa, destacada = false, onCambio, alSalir }: {
  rutaToken: string; p: Parada; activa: boolean; destacada?: boolean; onCambio: () => Promise<void>; alSalir: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fallo, setFallo] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [abierta, setAbierta] = useState(destacada);
  const cerrada = p.estado === "entregado" || p.estado === "no_entregado";
  // "Más tarde" (el cliente no podía): sigue en la ruta, al final, hasta que el delivery lo resuelva.
  const pospuesta = p.estado === "asignado" && !!p.motivo?.startsWith("Más tarde");

  async function marcar(accion: "en_camino" | "llegue" | "entregado" | "no_entregado" | "mas_tarde") {
    // Al salir hacia un cliente arranca el GPS (es un toque del delivery: el celular puede pedir permiso).
    if (accion === "en_camino") alSalir();
    setBusy(accion);
    setError(null);
    try {
      await api(`/api/publico/ruta/${rutaToken}`, { method: "POST", body: JSON.stringify({ parada: p.id, accion, motivo: accion === "no_entregado" ? motivo : null }) });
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
  const ACCION = "flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-2xl bg-slate-50 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 active:bg-slate-100";

  // Hechas: una línea, sin vueltas.
  if (cerrada || (!activa && !destacada)) {
    return (
      <article className="flex items-center gap-3 rounded-2xl bg-white/70 px-4 py-3 ring-1 ring-slate-200/60">
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${p.estado === "no_entregado" ? "bg-rose-100 text-rose-600" : "bg-emerald-100 text-emerald-600"}`}>
          {p.estado === "no_entregado" ? <XCircle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-700">{p.cliente}</p>
          <p className="truncate text-xs text-slate-400">{p.etiqueta} · {p.estado === "no_entregado" ? `no entregado${p.motivo ? `: ${p.motivo}` : ""}` : "entregado"}</p>
        </div>
      </article>
    );
  }

  return (
    <article className={`overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ${p.estado === "en_camino" ? "ring-2 ring-[var(--brand)]" : "ring-slate-200/60"} ${destacada ? "shadow-lg shadow-slate-900/5" : ""}`}>
      <button type="button" className="flex w-full items-center gap-3 p-4 text-left" onClick={() => setAbierta((v) => !v)} aria-expanded={abierta}>
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-base font-extrabold ${p.estado === "en_camino" ? "bg-[var(--brand)] text-white" : "bg-slate-900 text-white"}`}>
          {p.estado === "en_camino" ? <Bike className="h-5 w-5" /> : p.secuencia}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[17px] font-extrabold tracking-tight text-slate-900">{p.cliente}</span>
          {pospuesta ? <span className="block truncate text-xs font-semibold text-amber-700">🕐 Pidió más tarde: llamalo antes</span> : null}
          {p.comentario && !abierta ? <span className="block truncate text-xs font-semibold text-[var(--brand)]">💬 {p.comentario}</span> : null}
          <span className="block truncate text-xs text-slate-500">
            {p.km != null ? <b className="font-semibold text-slate-700">a {p.km.toLocaleString("es-PY", { maximumFractionDigits: 1 })} km · </b> : null}
            {p.etiqueta}{p.direccion ? ` · ${p.direccion}` : ""}
          </span>
        </span>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold tabular-nums ${p.cobrar ? "bg-amber-100 text-amber-900" : "bg-emerald-50 text-emerald-700"}`}>
          {p.cobrar ? gs(p.cobrar) : "Pagado"}
        </span>
        {!destacada ? <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${abierta ? "rotate-180" : ""}`} /> : null}
      </button>
      {abierta ? (
        <div className="space-y-3 px-4 pb-4">
          {p.estado === "en_camino" ? (
            <p className="flex items-center gap-2 rounded-2xl bg-[color-mix(in_srgb,var(--brand)_10%,white)] px-3 py-2 text-xs font-semibold text-[var(--brand)]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--brand)]" /> En camino · el cliente te ve en su mapa
            </p>
          ) : null}
          {tel ? (
            <a href={`tel:+${tel}`} className="flex items-center justify-between gap-2 rounded-2xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200 active:bg-slate-100">
              <span className="flex items-center gap-2 text-sm text-slate-600"><Phone className="h-4 w-4 text-slate-500" /> Cliente</span>
              <span className="text-base font-extrabold tabular-nums tracking-wide text-slate-900">{telLegible(tel)}</span>
            </a>
          ) : null}
          <div className="grid grid-cols-4 gap-2">
            {maps ? <a href={maps} target="_blank" rel="noreferrer" className={ACCION}><Navigation className="h-5 w-5 text-[#1a73e8]" /> Maps</a> : <span className={`${ACCION} opacity-40`}><Navigation className="h-5 w-5" /> Maps</span>}
            {waze ? <a href={waze} target="_blank" rel="noreferrer" className={ACCION}><MapPin className="h-5 w-5 text-[#33ccff]" /> Waze</a> : <span className={`${ACCION} opacity-40`}><MapPin className="h-5 w-5" /> Waze</span>}
            {tel ? <a href={`tel:+${tel}`} className={ACCION}><Phone className="h-5 w-5 text-slate-700" /> Llamar</a> : <span className={`${ACCION} opacity-40`}><Phone className="h-5 w-5" /> Llamar</span>}
            {tel ? <a href={`https://wa.me/${tel}`} target="_blank" rel="noreferrer" className={ACCION}><MessageCircle className="h-5 w-5 text-[#25D366]" /> WhatsApp</a> : <span className={`${ACCION} opacity-40`}><MessageCircle className="h-5 w-5" /> WhatsApp</span>}
          </div>
          {p.comentario ? (
            <p className="flex items-start gap-2 rounded-2xl bg-[color-mix(in_srgb,var(--brand)_10%,white)] px-3 py-2.5 text-sm text-slate-800 ring-1 ring-[color-mix(in_srgb,var(--brand)_25%,white)]">
              <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" /> <span><b className="text-[var(--brand)]">De la tienda:</b> {p.comentario}</span>
            </p>
          ) : null}
          {p.nota ? <p className="rounded-2xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900 ring-1 ring-amber-100">📝 {p.nota}</p> : null}
          <div className="space-y-1.5 rounded-2xl bg-slate-50 p-3 text-sm ring-1 ring-slate-100">
            {p.items.map((i, k) => (
              <p key={k} className="flex gap-2 text-slate-700"><span className="min-w-6 rounded-md bg-white px-1.5 text-center text-xs font-bold leading-5 ring-1 ring-slate-200">{i.cantidad.toLocaleString("es-PY")}</span> {i.nombre}</p>
            ))}
            <div className="mt-2 space-y-0.5 border-t border-slate-200 pt-2 text-xs text-slate-500">
              <p className="flex justify-between"><span>{p.paga_total ? "Pedido · efectivo para la tienda" : "Pedido"}</span><span>{p.paga_total ? gs(p.cobrar - (p.envio?.monto ?? 0)) : "ya pagado ✓"}</span></p>
              <p className="flex justify-between"><span>Envío{p.envio && !p.envio.gratis ? " · es tuyo" : ""}</span><span>{p.envio ? (p.envio.gratis ? "gratis" : gs(p.envio.monto ?? 0)) : "preguntá a la tienda"}</span></p>
              <p className="flex justify-between pt-1 text-sm font-extrabold text-slate-900"><span>Cobrar</span><span className="tabular-nums">{p.cobrar ? gs(p.cobrar) : "nada"}</span></p>
            </div>
          </div>
          {error ? <p className="rounded-2xl bg-rose-50 p-2.5 text-sm text-rose-700">{error}</p> : null}
          {activa ? (
            fallo ? (
              <div className="space-y-2 rounded-2xl bg-rose-50 p-3 ring-1 ring-rose-100">
                <p className="text-sm font-bold text-rose-900">¿Por qué no se pudo entregar?</p>
                <div className="flex flex-wrap gap-1.5">
                  {MOTIVOS.map((m) => (
                    <button key={m} type="button" onClick={() => setMotivo(m)} className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ${motivo === m ? "bg-rose-600 text-white ring-rose-600" : "bg-white text-rose-800 ring-rose-200"}`}>{m}</button>
                  ))}
                </div>
                <input className="min-h-11 w-full rounded-xl border border-rose-200 bg-white px-3 text-base" placeholder="Otro motivo" maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className="min-h-12 rounded-2xl bg-white text-sm font-semibold text-slate-700 ring-1 ring-slate-200" onClick={() => setFallo(false)} disabled={!!busy}>Volver</button>
                  <button type="button" className="flex min-h-12 items-center justify-center gap-1 rounded-2xl bg-rose-600 text-sm font-bold text-white disabled:opacity-50" onClick={() => void marcar("no_entregado")} disabled={!!busy || !motivo.trim()}>
                    {busy === "no_entregado" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Confirmar
                  </button>
                </div>
              </div>
            ) : p.estado === "asignado" ? (
              <div className="space-y-1.5">
                {pospuesta ? (
                  <p className="rounded-2xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900 ring-1 ring-amber-200">
                    🕐 <b>El cliente pidió más tarde.</b> Llamalo o escribile antes de ir. Si no responde, tocá &quot;No se pudo&quot; (si nadie lo resuelve, a las 19 h vuelve solo a la tienda).
                  </p>
                ) : null}
                <button type="button" className="flex min-h-[58px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--brand)] text-[17px] font-extrabold text-white shadow-md shadow-[color-mix(in_srgb,var(--brand)_35%,transparent)] active:scale-[0.99] disabled:opacity-60" onClick={() => void marcar("en_camino")} disabled={!!busy}>
                  {busy === "en_camino" ? <Loader2 className="h-5 w-5 animate-spin" /> : <Bike className="h-5 w-5" />} Salgo para allá
                </button>
                <p className="text-center text-[11px] text-slate-400">Le avisamos al cliente por WhatsApp que vas en camino.</p>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  {pospuesta ? null : (
                    <button type="button" className="flex min-h-11 items-center justify-center gap-1 rounded-2xl bg-white text-sm font-semibold text-amber-700 ring-1 ring-amber-200 disabled:opacity-50" onClick={() => void marcar("mas_tarde")} disabled={!!busy}>
                      {busy === "mas_tarde" ? <Loader2 className="h-4 w-4 animate-spin" /> : "🕐"} Más tarde
                    </button>
                  )}
                  <button type="button" className={`min-h-11 rounded-2xl bg-white text-sm font-semibold text-rose-600 ring-1 ring-rose-200 ${pospuesta ? "col-span-2" : ""}`} onClick={() => setFallo(true)} disabled={!!busy}>No se pudo</button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {p.llego_at ? (
                  <p className="flex items-center justify-center gap-1.5 rounded-2xl bg-emerald-50 py-2.5 text-sm font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Le avisamos que llegaste</p>
                ) : (
                  <button type="button" className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-white text-base font-bold text-[var(--brand)] ring-2 ring-[var(--brand)] disabled:opacity-60" onClick={() => void marcar("llegue")} disabled={!!busy}>
                    {busy === "llegue" ? <Loader2 className="h-5 w-5 animate-spin" /> : <MapPin className="h-5 w-5" />} Llegué
                  </button>
                )}
                <button type="button" className="flex min-h-[58px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-[17px] font-extrabold text-white shadow-md shadow-emerald-600/25 active:scale-[0.99] disabled:opacity-60" onClick={() => void marcar("entregado")} disabled={!!busy}>
                  {busy === "entregado" ? <Loader2 className="h-5 w-5 animate-spin" /> : <CheckCircle2 className="h-5 w-5" />} Entregado
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className="flex min-h-12 items-center justify-center gap-1 rounded-2xl bg-white text-sm font-semibold text-amber-700 ring-1 ring-amber-200 disabled:opacity-50" onClick={() => void marcar("mas_tarde")} disabled={!!busy}>
                    {busy === "mas_tarde" ? <Loader2 className="h-4 w-4 animate-spin" /> : "🕐"} Más tarde
                  </button>
                  <button type="button" className="min-h-12 rounded-2xl bg-white text-sm font-semibold text-rose-600 ring-1 ring-rose-200" onClick={() => setFallo(true)} disabled={!!busy}>No se pudo</button>
                </div>
                <p className="text-center text-[11px] text-slate-400">&quot;Más tarde&quot;: el cliente no puede ahora. Pasa al final de tu lista y le avisamos.</p>
              </div>
            )
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

/**
 * Constancia de retiro: el delivery se la muestra (o la imprime) a quien le entrega los pendrives en el
 * local. Solo el total, con lugar para las dos firmas. La cantidad sale de las entregas que faltan y se
 * puede ajustar si se lleva de más.
 */
function ConstanciaRetiro({ tienda, repartidor, ruta, cantidad, fija, onCerrar }: {
  tienda: string; repartidor: string; ruta: number | null; cantidad: number;
  /** La cantidad ya quedó anotada como retiro: sin contador. */
  fija?: boolean;
  onCerrar: () => void;
}) {
  const [n, setN] = useState(cantidad);
  const [ahora] = useState(() => new Date());
  const fecha = ahora.toLocaleDateString("es-PY", { timeZone: "America/Asuncion", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
  const hora = ahora.toLocaleTimeString("es-PY", { timeZone: "America/Asuncion", hour: "2-digit", minute: "2-digit", hour12: false });
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 p-4 print:static print:bg-white print:p-0" id="constancia-retiro">
      <style>{`@media print { body * { visibility: hidden !important; } #constancia-retiro, #constancia-retiro * { visibility: visible !important; } #constancia-retiro { position: absolute; inset: 0; } }`}</style>
      <div className="mx-auto max-w-md rounded-3xl bg-white p-6 shadow-xl print:max-w-none print:rounded-none print:shadow-none">
        <div className="flex items-start justify-between gap-3">
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/neura-logo.png" alt="Neura" className="h-14 w-auto" />
            <h2 className="mt-4 text-xl font-extrabold tracking-tight text-slate-900">Constancia de retiro</h2>
          </div>
          <button onClick={onCerrar} aria-label="Cerrar" className="rounded-full p-2 text-slate-400 active:bg-slate-100 print:hidden"><X className="h-5 w-5" /></button>
        </div>
        <dl className="mt-5 space-y-2 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-slate-500">Fecha</dt><dd className="font-semibold capitalize text-slate-900">{fecha}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-slate-500">Hora</dt><dd className="font-semibold text-slate-900">{hora} h</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-slate-500">Repartidor</dt><dd className="font-semibold text-slate-900">{repartidor}</dd></div>
          {ruta ? <div className="flex justify-between gap-3"><dt className="text-slate-500">Hoja de ruta</dt><dd className="font-semibold text-slate-900">N° {ruta}</dd></div> : null}
        </dl>
        <div className="mt-6 rounded-2xl border-2 border-dashed border-slate-300 p-5 text-center">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Retira</p>
          <div className="mt-2 flex items-center justify-center gap-4">
            <button hidden={fija} onClick={() => setN((x) => Math.max(1, x - 1))} aria-label="Uno menos" className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-600 active:bg-slate-200 print:hidden"><Minus className="h-5 w-5" /></button>
            <span className="text-6xl font-extrabold tabular-nums text-slate-900">{n}</span>
            <button hidden={fija} onClick={() => setN((x) => x + 1)} aria-label="Uno más" className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-600 active:bg-slate-200 print:hidden"><Plus className="h-5 w-5" /></button>
          </div>
          <p className="mt-1 text-base font-semibold text-slate-700">{n === 1 ? "pendrive" : "pendrives"}</p>
        </div>
        <div className="mt-12 grid grid-cols-2 gap-6 text-center text-xs text-slate-500">
          <div><div className="border-t border-slate-400 pt-1.5">Entregó (local)</div></div>
          <div><div className="border-t border-slate-400 pt-1.5">Recibió · {repartidor.split(" ")[0]}</div></div>
        </div>
        <button onClick={() => window.print()} className="mt-8 flex w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 py-3 text-sm font-bold text-white active:bg-slate-800 print:hidden">
          <Printer className="h-4 w-4" /> Imprimir o guardar PDF
        </button>
      </div>
    </div>
  );
}

/**
 * Tarjeta de retiros (receta 206): el delivery anota cuántos productos retira del local (o devuelve).
 * Lo entregado sale solo de sus entregas, y lo que le queda en mano pasa al día siguiente.
 */
function Retiros({ token, stock, sugerido, tienda, repartidor, ruta, onCambio, senal = 0 }: {
  token: string; stock: EnMano; sugerido: number; tienda: string; repartidor: string; ruta: number | null; onCambio: () => Promise<void> | void;
  /** Cambia cuando tocan "Elegir cuántos saco y hacer la constancia": abre el contador de retiro y lo muestra. */
  senal?: number;
}) {
  const tarjeta = useRef<HTMLElement>(null);
  const [abierto, setAbierto] = useState<null | "retiro" | "devolucion" | "encomienda">(null);
  const [n, setN] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [constancia, setConstancia] = useState<number | null>(null);
  const abrir = (t: "retiro" | "devolucion" | "encomienda") => {
    setAbierto(t);
    setError(null);
    setN(t === "retiro" ? Math.max(1, sugerido) : t === "encomienda" ? 1 : Math.max(1, stock.en_mano));
  };
  useEffect(() => {
    if (!senal) return;
    abrir("retiro");
    tarjeta.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [senal]);
  const guardar = async () => {
    if (!abierto) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/publico/repartidor/${token}`, { method: "POST", body: JSON.stringify({ accion: abierto, cantidad: n }) });
      const fue = abierto;
      setAbierto(null);
      await onCambio();
      if (fue === "retiro") setConstancia(n);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section ref={tarjeta} className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200/60">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.12em] text-slate-500"><Package className="h-4 w-4 text-[var(--brand)]" /> Retiros de hoy</h2>
        {stock.inicio ? <span className="text-xs text-slate-500">Arrancaste con {stock.inicio}</span> : null}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-2xl bg-slate-50 p-2.5"><p className="text-2xl font-extrabold tabular-nums text-slate-900">{stock.retiro}</p><p className="text-[11px] text-slate-500">retiraste</p></div>
        <div className="rounded-2xl bg-slate-50 p-2.5"><p className="text-2xl font-extrabold tabular-nums text-slate-900">{stock.entregado}</p><p className="text-[11px] text-slate-500">entregaste</p></div>
        <div className="rounded-2xl bg-[color-mix(in_srgb,var(--brand)_12%,white)] p-2.5"><p className="text-2xl font-extrabold tabular-nums text-[var(--brand)]">{stock.en_mano}</p><p className="text-[11px] text-slate-600">te quedan</p></div>
      </div>
      {stock.devolucion || stock.encomienda ? (
        <p className="mt-2 text-xs text-slate-500">
          {stock.devolucion ? `Devolviste ${stock.devolucion} al local.` : ""}{stock.devolucion && stock.encomienda ? " " : ""}
          {stock.encomienda ? `Llevaste ${stock.encomienda} a encomienda.` : ""}
        </p>
      ) : null}
      {abierto ? (
        <div className="mt-3 rounded-2xl border border-slate-200 p-3">
          <p className="text-sm font-semibold text-slate-800">{abierto === "retiro" ? "¿Cuántos sacás del local?" : abierto === "encomienda" ? "¿Cuántos llevaste a encomienda?" : "¿Cuántos devolvés al local?"}</p>
          {abierto === "retiro" ? (
            <p className="mt-0.5 text-xs text-slate-500">
              {sugerido ? `Para las entregas que faltan necesitás ${sugerido} más` : "Para las entregas que faltan ya te alcanza"}{stock.en_mano ? ` (ya tenés ${stock.en_mano})` : ""}. Si llevás de más, sumalos: con este número sale la constancia.
            </p>
          ) : null}
          <div className="mt-2 flex items-center justify-center gap-4">
            <button onClick={() => setN((x) => Math.max(1, x - 1))} aria-label="Uno menos" className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-600 active:bg-slate-200"><Minus className="h-5 w-5" /></button>
            <span className="min-w-[3ch] text-center text-4xl font-extrabold tabular-nums text-slate-900">{n}</span>
            <button onClick={() => setN((x) => Math.min(1000, x + 1))} aria-label="Uno más" className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-600 active:bg-slate-200"><Plus className="h-5 w-5" /></button>
          </div>
          {error ? <p className="mt-2 text-sm text-rose-700">{error}</p> : null}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button onClick={() => setAbierto(null)} className="rounded-2xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-600">Cancelar</button>
            <button disabled={busy} onClick={() => void guardar()} className="flex items-center justify-center gap-2 rounded-2xl bg-[var(--brand)] py-2.5 text-sm font-bold text-white disabled:opacity-60">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {abierto === "retiro" ? "Guardar y ver constancia" : "Guardar"}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-[1fr_auto_auto] gap-2">
          <button onClick={() => abrir("retiro")} className="flex items-center justify-center gap-2 rounded-2xl bg-[var(--brand)] py-3 text-sm font-bold text-white active:opacity-90">
            <Package className="h-4 w-4" /> Anotar retiro{sugerido ? ` (${sugerido})` : ""}
          </button>
          <button onClick={() => abrir("encomienda")} disabled={!stock.en_mano} className="rounded-2xl border border-slate-200 px-3 text-sm font-semibold text-slate-600 disabled:opacity-40">Encomiendas</button>
          <button onClick={() => abrir("devolucion")} disabled={!stock.en_mano} className="rounded-2xl border border-slate-200 px-3 text-sm font-semibold text-slate-600 disabled:opacity-40">Devolví</button>
        </div>
      )}
      <p className="mt-2 text-[11px] text-slate-400">Lo que te sobra queda anotado para mañana.</p>
      {constancia != null ? (
        <ConstanciaRetiro tienda={tienda} repartidor={repartidor} ruta={ruta} cantidad={constancia} fija onCerrar={() => setConstancia(null)} />
      ) : null}
    </section>
  );
}
