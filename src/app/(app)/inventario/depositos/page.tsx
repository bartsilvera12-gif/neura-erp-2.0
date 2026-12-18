"use client";

/**
 * /inventario/depositos — Sucursales y depósitos (ADMIN).
 *   · cada sucursal (dirección, ciudad, teléfono, establecimiento-punto de expedición para la
 *     numeración de las remisiones) con sus depósitos y lo que hay en cada uno
 *   · alta / edición / desactivación (la base no deja desactivar con stock o traslados en
 *     tránsito, ni dejar a una sucursal sin depósito principal)
 *   · en qué sucursal trabaja cada usuario (de ahí sale su depósito por defecto)
 *   · pasillos y estantes de cada depósito (recetas 192 y 193): tocar uno muestra lo que tiene y
 *     se traslada entre ellos; el stock sigue siendo del depósito (la caja vende como siempre)
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeftRight, Building2, Loader2, MapPin, Pencil, Phone, Plus, Rows3, Star, Users, Warehouse } from "lucide-react";
import { apiFetch } from "@/lib/api/client-fetch";
import { useUsuario } from "@/lib/sesion/ContextoUsuario";
import { Select } from "@/components/Select";
import { invalidarDepositos, useDepositos, type Deposito, type Sucursal } from "@/modules/inventario/depositos";
import { invalidarLista } from "@/modules/inventario/lista-cache";
import { BOTON_PRIMARIO, BOTON_SECUNDARIO, ET, INPUT, ModalDocumento, TEAL } from "@/modules/inventario/ui";
import { AccionesPagina, EncabezadoPagina } from "@/components/EncabezadoPagina";
import { cant, gs } from "@/modules/inventario/documentos";

export default function DepositosPage() {
  const esAdmin = useUsuario()?.rol === "ADMIN";
  const [recarga, setRecarga] = useState(0);
  // Los depósitos inactivos se ocultan; "Ver inactivos" los muestra (por sucursal).
  const [verInactivos, setVerInactivos] = useState<Record<string, boolean>>({});
  const { datos, error, cargando } = useDepositos(recarga);
  const [sucursal, setSucursal] = useState<{ abierta: boolean; s: Sucursal | null }>({ abierta: false, s: null });
  const [deposito, setDeposito] = useState<{ abierto: boolean; d: Deposito | null; sucursalId: string }>({ abierto: false, d: null, sucursalId: "" });
  const [asignando, setAsignando] = useState<string | null>(null);
  const [ubicaciones, setUbicaciones] = useState<Ubicacion[]>([]);
  const [sinUbicar, setSinUbicar] = useState<Record<string, { unidades: number; productos: number }>>({});
  const [ubicacion, setUbicacion] = useState<{ abierta: boolean; u: Ubicacion | null; depositoId: string; padre: Ubicacion | null }>({ abierta: false, u: null, depositoId: "", padre: null });
  // Detalle de un lugar (u null = "Sin ubicar") y traslado entre lugares del mismo depósito.
  const [lugar, setLugar] = useState<{ depositoId: string; u: Ubicacion | null } | null>(null);
  const [traslado, setTraslado] = useState<{ depositoId: string; desde: string } | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    apiFetch<{ ubicaciones: Ubicacion[]; sin_ubicar: { deposito_id: string; unidades: number; productos: number }[] }>("/api/inventario/ubicaciones", { signal: ctrl.signal })
      .then((r) => {
        setUbicaciones(r.ubicaciones);
        setSinUbicar(Object.fromEntries(r.sin_ubicar.map((x) => [x.deposito_id, { unidades: Number(x.unidades), productos: Number(x.productos) }])));
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [recarga]);
  const [errorUsuario, setErrorUsuario] = useState<string | null>(null);

  const refrescar = () => {
    invalidarDepositos();
    invalidarLista("/api/productos");
    setRecarga((k) => k + 1);
  };
  const sucursales = datos?.sucursales ?? [];
  const activas = sucursales.filter((s) => s.activa);

  async function asignar(usuarioId: string, sucursalId: string) {
    setAsignando(usuarioId);
    setErrorUsuario(null);
    try {
      await apiFetch("/api/inventario/sucursales/usuario", { method: "POST", body: JSON.stringify({ usuario_id: usuarioId, sucursal_id: sucursalId || null }) });
      refrescar();
    } catch (e) {
      setErrorUsuario((e as Error).message);
    } finally {
      setAsignando(null);
    }
  }

  if (!esAdmin && datos && !datos.es_admin) {
    return <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">Solo un administrador configura sucursales y depósitos.</p>;
  }

  return (
    <div className="space-y-5 pb-10 sm:space-y-6">
      <EncabezadoPagina volver={{ href: "/inventario/panel", label: "Inventario" }} kicker="Inventario · Configuración" titulo="Sucursales y depósitos" subtitulo="Dónde está la mercadería: cada sucursal con sus depósitos"
        acciones={<AccionesPagina acciones={[{ etiqueta: "Nueva sucursal", icono: <Plus />, onClick: () => setSucursal({ abierta: true, s: null }), primaria: true }]} />} />

      {cargando ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
      ) : error ? (
        <p className="rounded-xl border border-rose-100 bg-rose-50 p-4 text-sm text-rose-700">No se pudieron cargar las sucursales.</p>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {sucursales.map((s) => (
            <section key={s.id} className={`overflow-hidden rounded-2xl border bg-white shadow-sm ${s.activa ? "" : "opacity-70"}`} style={{ borderColor: `${TEAL}33` }}>
              <div className="flex items-start justify-between gap-2 border-b py-3 pl-4 pr-2 sm:gap-3 sm:px-5 sm:py-4" style={{ borderColor: `${TEAL}22`, background: `linear-gradient(to right, ${TEAL}0d, transparent)` }}>
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: `${TEAL}1a`, color: TEAL }}>
                    <Building2 className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold text-slate-900 [overflow-wrap:anywhere]">
                      {s.nombre}
                      {s.es_principal ? <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200"><Star className="h-3 w-3" /> Principal</span> : null}
                      {!s.activa ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">Inactiva</span> : null}
                    </h2>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-500">
                      {s.direccion || s.ciudad ? <span className="inline-flex min-w-0 items-start gap-1 [overflow-wrap:anywhere]"><MapPin className="mt-0.5 h-3 w-3 shrink-0" /> {[s.direccion, s.ciudad].filter(Boolean).join(", ")}</span> : <span className="italic text-slate-400">Sin dirección cargada</span>}
                      {s.telefono ? <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" /> {s.telefono}</span> : null}
                      <span className="inline-flex items-center gap-1"><Users className="h-3 w-3" /> {s.usuarios} {s.usuarios === 1 ? "usuario" : "usuarios"}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">
                      Remisiones: <span className="font-mono font-semibold text-slate-600">{s.establecimiento ?? "001"}-{s.punto_expedicion ?? "001"}-0000000</span>
                    </p>
                  </div>
                </div>
                <button onClick={() => setSucursal({ abierta: true, s })} title="Editar sucursal" aria-label={`Editar sucursal ${s.nombre}`} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white hover:text-[var(--brand)] sm:h-9 sm:w-9">
                  <Pencil className="h-4 w-4" />
                </button>
              </div>
              <ul className="divide-y divide-slate-100">
                {s.depositos.filter((d) => d.activo || verInactivos[s.id]).map((d) => (
                  <li key={d.id} className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 pl-4 pr-2 sm:py-3 sm:pl-5 sm:pr-3 ${d.activo ? "" : "bg-slate-50/70"}`}>
                    <div className="flex min-w-0 flex-1 basis-full items-center gap-3 sm:basis-auto">
                      <Warehouse className={`h-4 w-4 shrink-0 ${d.activo ? "text-slate-400" : "text-slate-300"}`} />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-800 [overflow-wrap:anywhere] sm:truncate">
                          {d.nombre}
                          {d.es_principal ? <span className="ml-1.5 rounded bg-[var(--brand-50)] px-1.5 py-0.5 align-middle text-[10px] font-semibold text-[var(--brand)]">Principal</span> : null}
                          {!d.activo ? <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 align-middle text-[10px] font-semibold text-slate-500">Inactivo</span> : null}
                        </p>
                        {d.descripcion ? <p className="text-[11px] text-slate-400 [overflow-wrap:anywhere] sm:truncate">{d.descripcion}</p> : null}
                      </div>
                    </div>
                    <div className="flex min-w-0 flex-1 items-center justify-between gap-2 pl-7 sm:flex-none sm:shrink-0 sm:justify-end sm:gap-4 sm:pl-0">
                      <Link href={`/inventario?deposito=${d.id}`} className="min-w-0 sm:text-right" title="Lo que hay en este depósito">
                        <p className="text-sm font-semibold tabular-nums text-slate-900">{cant(d.unidades)} <span className="text-[11px] font-normal text-slate-400">unid.</span></p>
                        <p className="text-[11px] tabular-nums text-slate-500">{d.productos} {d.productos === 1 ? "producto" : "productos"} · {gs(d.valor)}</p>
                      </Link>
                      <button onClick={() => setDeposito({ abierto: true, d, sucursalId: s.id })} title="Editar depósito" aria-label={`Editar depósito ${d.nombre}`} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-[var(--brand-50)] hover:text-[var(--brand)] sm:h-9 sm:w-9">
                        <Pencil className="h-4 w-4" />
                      </button>
                    </div>
                    {d.activo ? (
                      <Pasillos ubicaciones={ubicaciones.filter((u) => u.deposito_id === d.id)} sinUbicar={sinUbicar[d.id] ?? null}
                        onAgregar={(padre) => setUbicacion({ abierta: true, u: null, depositoId: d.id, padre })}
                        onVer={(u) => setLugar({ depositoId: d.id, u })} />
                    ) : null}
                  </li>
                ))}
              </ul>
              {s.activa || s.depositos.some((d) => !d.activo) ? (
                <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-2 py-1.5 sm:px-5 sm:py-2.5">
                  {s.activa ? (
                    <button onClick={() => setDeposito({ abierto: true, d: null, sucursalId: s.id })} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] font-semibold sm:min-h-0 sm:text-xs text-[var(--brand)] transition hover:bg-[var(--brand-50)]">
                      <Plus className="h-3.5 w-3.5" /> Agregar depósito
                    </button>
                  ) : <span />}
                  {s.depositos.some((d) => !d.activo) ? (
                    <button onClick={() => setVerInactivos((v) => ({ ...v, [s.id]: !v[s.id] }))}
                      className="inline-flex min-h-11 items-center rounded-lg px-2 py-1 text-[13px] font-medium text-slate-500 transition hover:bg-slate-100 sm:min-h-0 sm:text-xs">
                      {verInactivos[s.id] ? "Ocultar inactivos" : `Ver inactivos (${s.depositos.filter((d) => !d.activo).length})`}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </section>
          ))}
        </div>
      )}

      {/* Usuarios y su sucursal */}
      {datos && datos.usuarios.length ? (
        <section className="overflow-hidden rounded-2xl border bg-white shadow-sm" style={{ borderColor: `${TEAL}33` }}>
          <div className="border-b px-4 py-3.5 sm:px-5 sm:py-4" style={{ borderColor: `${TEAL}22`, background: `linear-gradient(to right, ${TEAL}0d, transparent)` }}>
            <h2 className="text-sm font-semibold text-slate-900">Dónde trabaja cada usuario</h2>
            <p className="text-[11px] text-slate-500">Las ventas, compras y pérdidas de un usuario usan el depósito principal de su sucursal (se puede elegir otro en cada compra). El administrador ve todas.</p>
          </div>
          <ul className="divide-y divide-slate-100">
            {datos.usuarios.map((u) => (
              <li key={u.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5 sm:py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-800 [overflow-wrap:anywhere]">{u.nombre}</p>
                  <p className="text-[11px] uppercase tracking-wide text-slate-400">{u.rol}</p>
                </div>
                <div className="flex items-center gap-2 sm:shrink-0">
                  {asignando === u.id ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-slate-400" /> : null}
                  <div className="min-w-0 flex-1 sm:w-[280px] sm:flex-none">
                  <Select value={u.sucursal_id ?? ""} onChange={(v) => asignar(u.id, v)} block etiqueta={`Sucursal de ${u.nombre}`}
                    options={[["", "Sin sucursal fija (usa la principal)"], ...activas.map((s): [string, string] => [s.id, s.nombre])]} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {errorUsuario ? <p className="border-t border-rose-100 bg-rose-50 px-5 py-2 text-xs text-rose-700">{errorUsuario}</p> : null}
        </section>
      ) : null}

      {sucursal.abierta ? (
        <ModalSucursal s={sucursal.s} onClose={() => setSucursal({ abierta: false, s: null })} onGuardado={() => { setSucursal({ abierta: false, s: null }); refrescar(); }} />
      ) : null}
      {ubicacion.abierta ? (
        <ModalUbicacion u={ubicacion.u} depositoId={ubicacion.depositoId} padre={ubicacion.padre}
          deposito={sucursales.flatMap((x) => x.depositos).find((x) => x.id === ubicacion.depositoId)?.nombre ?? ""}
          onClose={() => setUbicacion({ abierta: false, u: null, depositoId: "", padre: null })}
          onGuardado={() => { setUbicacion({ abierta: false, u: null, depositoId: "", padre: null }); setRecarga((k) => k + 1); }} />
      ) : null}
      {lugar ? (
        <ModalLugar u={lugar.u} depositoId={lugar.depositoId} recarga={recarga}
          deposito={sucursales.flatMap((x) => x.depositos).find((x) => x.id === lugar.depositoId)?.nombre ?? ""}
          padre={lugar.u?.parent_id ? ubicaciones.find((x) => x.id === lugar.u!.parent_id) ?? null : null}
          puedeEditar={esAdmin}
          onClose={() => setLugar(null)}
          onEditar={() => { const u = lugar.u!; setLugar(null); setUbicacion({ abierta: true, u, depositoId: lugar.depositoId, padre: u.parent_id ? ubicaciones.find((x) => x.id === u.parent_id) ?? null : null }); }}
          onTrasladar={() => setTraslado({ depositoId: lugar.depositoId, desde: lugar.u?.id ?? "" })} />
      ) : null}
      {traslado ? (
        <ModalTrasladoUbicacion depositoId={traslado.depositoId} desdeInicial={traslado.desde}
          ubicaciones={ubicaciones.filter((u) => u.deposito_id === traslado.depositoId)}
          onClose={() => setTraslado(null)}
          onHecho={() => { setTraslado(null); setRecarga((k) => k + 1); }} />
      ) : null}
      {deposito.abierto ? (
        <ModalDeposito d={deposito.d} sucursalId={deposito.sucursalId} sucursales={activas}
          onClose={() => setDeposito({ abierto: false, d: null, sucursalId: "" })}
          onGuardado={() => { setDeposito({ abierto: false, d: null, sucursalId: "" }); refrescar(); }} />
      ) : null}
    </div>
  );
}

function ModalSucursal({ s, onClose, onGuardado }: { s: Sucursal | null; onClose: () => void; onGuardado: () => void }) {
  const [f, setF] = useState({
    nombre: s?.nombre ?? "",
    direccion: s?.direccion ?? "",
    ciudad: s?.ciudad ?? "",
    telefono: s?.telefono ?? "",
    establecimiento: s?.establecimiento ?? "",
    punto_expedicion: s?.punto_expedicion ?? "001",
    es_principal: s?.es_principal ?? false,
    activa: s?.activa ?? true,
    deposito_nombre: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const tres = (v: string) => v.replace(/\D/g, "").slice(0, 3);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!f.nombre.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/inventario/sucursales", {
        method: "POST",
        body: JSON.stringify({ ...f, id: s?.id ?? null, deposito_nombre: s ? null : f.deposito_nombre.trim() || null }),
      });
      onGuardado();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <ModalDocumento titulo={s ? "Editar sucursal" : "Nueva sucursal"} subtitulo={s ? s.nombre : "Un local de la empresa, con su depósito principal"} ancho="max-w-lg" onClose={busy ? undefined : onClose}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy} className={`${BOTON_SECUNDARIO} max-sm:flex-1`}>Cancelar</button>
          <button type="submit" form="form-sucursal" disabled={busy || !f.nombre.trim()} className={`${BOTON_PRIMARIO} max-sm:flex-1`} style={{ backgroundColor: TEAL }}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {s ? "Guardar cambios" : "Crear sucursal"}
          </button>
        </>
      }>
      <form id="form-sucursal" onSubmit={guardar} className="space-y-4">
        <label className="block">
          <span className={ET}>Nombre *</span>
          <input autoFocus value={f.nombre} onChange={(e) => set("nombre", e.target.value)} maxLength={80} placeholder="Ej. Sucursal Luque" className={INPUT} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="col-span-2 block">
            <span className={ET}>Dirección <span className="font-normal text-slate-400">(punto de partida/llegada de las remisiones)</span></span>
            <input value={f.direccion} onChange={(e) => set("direccion", e.target.value)} maxLength={200} placeholder="Ej. Ruta 2 km 15" className={INPUT} />
          </label>
          <label className="col-span-2 block sm:col-span-1">
            <span className={ET}>Ciudad</span>
            <input value={f.ciudad} onChange={(e) => set("ciudad", e.target.value)} maxLength={80} placeholder="Ej. Luque" className={INPUT} />
          </label>
          <label className="col-span-2 block sm:col-span-1">
            <span className={ET}>Teléfono</span>
            <input type="tel" inputMode="tel" value={f.telefono} onChange={(e) => set("telefono", e.target.value)} maxLength={40} className={INPUT} />
          </label>
          <label className="block">
            <span className={ET}>Establecimiento</span>
            <input inputMode="numeric" value={f.establecimiento} onChange={(e) => set("establecimiento", tres(e.target.value))} placeholder="002" className={`${INPUT} font-mono`} />
          </label>
          <label className="block">
            <span className={ET}>Punto de expedición</span>
            <input inputMode="numeric" value={f.punto_expedicion} onChange={(e) => set("punto_expedicion", tres(e.target.value))} placeholder="001" className={`${INPUT} font-mono`} />
          </label>
        </div>
        <p className="-mt-1 text-[11px] text-slate-500">
          Numeran las notas de remisión de los traslados que salen de esta sucursal ({f.establecimiento || "001"}-{f.punto_expedicion || "001"}-0000001). Son los del timbrado de la sucursal.
        </p>
        {!s ? (
          <label className="block">
            <span className={ET}>Nombre de su depósito principal</span>
            <input value={f.deposito_nombre} onChange={(e) => set("deposito_nombre", e.target.value)} maxLength={80} placeholder={`Depósito ${f.nombre.trim() || "…"}`} className={INPUT} />
            <span className="mt-1 block text-[11px] text-slate-400">Se crea junto con la sucursal. Después le podés agregar más depósitos.</span>
          </label>
        ) : null}
        <div className="space-y-2">
          <Check checked={f.es_principal} disabled={s?.es_principal} onChange={(v) => set("es_principal", v)} label="Sucursal principal (Casa central)" detalle={s?.es_principal ? "Para cambiarla, marcá otra como principal." : "Es la que se usa cuando un usuario no tiene sucursal fija."} />
          {s ? <Check checked={f.activa} disabled={s.es_principal} onChange={(v) => set("activa", v)} label="Activa" detalle="Desactivarla desactiva sus depósitos. No se puede si tiene stock o traslados en tránsito." /> : null}
        </div>
        {error ? <p className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700">{error}</p> : null}
      </form>
    </ModalDocumento>
  );
}

function ModalDeposito({ d, sucursalId, sucursales, onClose, onGuardado }: {
  d: Deposito | null; sucursalId: string; sucursales: Sucursal[]; onClose: () => void; onGuardado: () => void;
}) {
  const [f, setF] = useState({
    sucursal_id: sucursalId,
    nombre: d?.nombre ?? "",
    descripcion: d?.descripcion ?? "",
    es_principal: d?.es_principal ?? false,
    activo: d?.activo ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!f.nombre.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/inventario/depositos", { method: "POST", body: JSON.stringify({ ...f, id: d?.id ?? null }) });
      onGuardado();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <ModalDocumento titulo={d ? "Editar depósito" : "Nuevo depósito"} subtitulo={d ? d.nombre : "Otro lugar donde se guarda mercadería"} ancho="max-w-lg" onClose={busy ? undefined : onClose}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy} className={`${BOTON_SECUNDARIO} max-sm:flex-1`}>Cancelar</button>
          <button type="submit" form="form-deposito" disabled={busy || !f.nombre.trim()} className={`${BOTON_PRIMARIO} max-sm:flex-1`} style={{ backgroundColor: TEAL }}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {d ? "Guardar cambios" : "Crear depósito"}
          </button>
        </>
      }>
      <form id="form-deposito" onSubmit={guardar} className="space-y-4">
        <label className="block">
          <span className={ET}>Nombre *</span>
          <input autoFocus value={f.nombre} onChange={(e) => set("nombre", e.target.value)} maxLength={80} placeholder="Ej. Depósito trasero" className={INPUT} />
        </label>
        <div>
          <span className={ET}>Sucursal</span>
          <Select value={f.sucursal_id} onChange={(v) => set("sucursal_id", v)} block disabled={!!d?.es_principal}
            options={sucursales.map((s): [string, string] => [s.id, s.nombre])} />
        </div>
        <label className="block">
          <span className={ET}>Descripción <span className="font-normal text-slate-400">(opcional)</span></span>
          <input value={f.descripcion} onChange={(e) => set("descripcion", e.target.value)} maxLength={300} placeholder="Ej. Cámara de frío, góndola, galpón" className={INPUT} />
        </label>
        <div className="space-y-2">
          <Check checked={f.es_principal} disabled={d?.es_principal} onChange={(v) => set("es_principal", v)} label="Depósito principal de la sucursal"
            detalle={d?.es_principal ? "Para cambiarlo, marcá otro como principal." : "De acá salen las ventas y entran las compras de la sucursal (por defecto)."} />
          {d ? <Check checked={f.activo} disabled={d.es_principal} onChange={(v) => set("activo", v)} label="Activo" detalle="No se puede desactivar si tiene stock, traslados en tránsito o pérdidas pendientes." /> : null}
        </div>
        {d && d.unidades > 0 ? <p className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">Tiene {cant(d.unidades)} unidades de {d.productos} productos ({gs(d.valor)} al costo).</p> : null}
        {error ? <p className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700">{error}</p> : null}
      </form>
    </ModalDocumento>
  );
}

function Check({ checked, disabled, onChange, label, detalle }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string; detalle: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
      className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2.5 text-left transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-slate-800">{label}</span>
        <span className="block text-[11px] text-slate-400">{detalle}</span>
      </span>
      <span className="relative h-5 w-9 shrink-0 rounded-full transition-colors" style={{ backgroundColor: checked ? TEAL : "#cbd5e1" }}>
        <span className="absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all" style={{ left: checked ? 18 : 2 }} />
      </span>
    </button>
  );
}

/** Pasillo (parent_id null) o estante (parent_id = su pasillo) de un depósito, con lo que tiene adentro (receta 193). */
type Ubicacion = { id: string; deposito_id: string; parent_id: string | null; nombre: string; activo: boolean; unidades: number; productos: number };
type Contenido = { producto_id: string; nombre: string; sku: string | null; ubicacion_id: string | null; ubicacion: string | null; cantidad: number; costo: number };

const nombreLugar = (u: Ubicacion | null) => (!u ? "Sin ubicar" : `${u.parent_id ? "Estante" : "Pasillo"} ${u.nombre}`);

/** Pasillos del depósito, cada uno con sus estantes. Tocar uno muestra lo que tiene; "+" agrega. */
function Pasillos({ ubicaciones, sinUbicar, onAgregar, onVer }: {
  ubicaciones: Ubicacion[]; sinUbicar: { unidades: number; productos: number } | null;
  onAgregar: (padre: Ubicacion | null) => void; onVer: (u: Ubicacion | null) => void;
}) {
  const pasillos = ubicaciones.filter((u) => !u.parent_id);
  const chip = "inline-flex min-h-8 items-center rounded-md border px-2 py-0.5 text-[12px] font-medium transition";
  const cuenta = (n: number) => (Number(n) > 0 ? <span className="ml-1 rounded bg-[var(--brand-50)] px-1 text-[10px] font-semibold tabular-nums text-[var(--brand)]">{cant(Number(n))}</span> : null);
  return (
    <div className="basis-full space-y-1.5 pl-7 pb-1">
      {pasillos.length ? (
        <button type="button" onClick={() => onVer(null)} title="Lo que todavía no está en un pasillo o estante"
          className={`${chip} gap-1 border-dashed border-amber-300 bg-amber-50/60 text-amber-800 hover:border-amber-500`}>
          Sin ubicar {cuenta(sinUbicar?.unidades ?? 0)}
        </button>
      ) : null}
      {pasillos.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => onVer(p)} title="Ver lo que hay en el pasillo"
            className={`${chip} gap-1 ${p.activo ? "border-slate-300 bg-white text-slate-700 hover:border-[var(--brand)]" : "border-dashed border-slate-200 text-slate-400 line-through"}`}>
            <Rows3 className="h-3 w-3" /> Pasillo {p.nombre} {cuenta(p.unidades)}
          </button>
          <span className="text-slate-300">›</span>
          {ubicaciones.filter((e) => e.parent_id === p.id).map((e) => (
            <button key={e.id} type="button" onClick={() => onVer(e)} title="Ver lo que hay en el estante"
              className={`${chip} ${e.activo ? "border-slate-200 bg-slate-50 text-slate-600 hover:border-[var(--brand)]" : "border-dashed border-slate-200 text-slate-400 line-through"}`}>
              Estante {e.nombre} {cuenta(e.unidades)}
            </button>
          ))}
          {p.activo ? (
            <button type="button" onClick={() => onAgregar(p)} className={`${chip} gap-0.5 border-transparent text-[var(--brand)] hover:bg-[var(--brand-50)]`}>
              <Plus className="h-3 w-3" /> Estante
            </button>
          ) : null}
        </div>
      ))}
      <button type="button" onClick={() => onAgregar(null)} className={`${chip} gap-0.5 border-transparent px-1 text-[var(--brand)] hover:bg-[var(--brand-50)]`}>
        <Plus className="h-3 w-3" /> Agregar pasillo
      </button>
    </div>
  );
}

/** Lo que hay en un pasillo / estante / Sin ubicar, con Trasladar y Editar. */
function ModalLugar({ u, padre, depositoId, deposito, recarga, puedeEditar, onClose, onEditar, onTrasladar }: {
  u: Ubicacion | null; padre: Ubicacion | null; depositoId: string; deposito: string; recarga: number; puedeEditar: boolean;
  onClose: () => void; onEditar: () => void; onTrasladar: () => void;
}) {
  const [items, setItems] = useState<Contenido[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [buscar, setBuscar] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    setError(null);
    const q = new URLSearchParams({ deposito_id: depositoId, ...(u ? { ubicacion_id: u.id } : {}) });
    apiFetch<Contenido[]>(`/api/inventario/ubicaciones/contenido?${q}`, { signal: ctrl.signal })
      .then(setItems).catch((e) => { if (!ctrl.signal.aborted) setError((e as Error).message); });
    return () => ctrl.abort();
  }, [u, depositoId, recarga]);

  const t = buscar.trim().toLowerCase();
  const vista = (items ?? []).filter((i) => !t || i.nombre.toLowerCase().includes(t) || (i.sku ?? "").toLowerCase().includes(t));
  const unidades = (items ?? []).reduce((a, i) => a + Number(i.cantidad), 0);
  const valor = (items ?? []).reduce((a, i) => a + Number(i.cantidad) * Number(i.costo), 0);
  const esPasillo = !!u && !u.parent_id;

  return (
    <ModalDocumento titulo={nombreLugar(u)}
      subtitulo={`${deposito}${padre ? ` › Pasillo ${padre.nombre}` : ""}${items ? ` · ${cant(unidades)} unid. · ${gs(valor)}` : ""}`}
      ancho="max-w-2xl" onClose={onClose}
      footer={
        <>
          {u && puedeEditar ? <button type="button" onClick={onEditar} className={`${BOTON_SECUNDARIO} max-sm:flex-1`}><Pencil className="h-4 w-4" /> Editar</button> : null}
          <button type="button" onClick={onTrasladar} disabled={!items?.length} className={`${BOTON_PRIMARIO} max-sm:flex-1`} style={{ backgroundColor: TEAL }}>
            <ArrowLeftRight className="h-4 w-4" /> {u ? "Trasladar" : "Ubicar en un estante"}
          </button>
        </>
      }>
      {!u ? <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-800">Lo que entra al depósito (compras, ajustes, traslados) queda acá hasta que lo pasás a un pasillo o estante.</p> : null}
      {items && items.length > 8 ? <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar producto o SKU…" className={`${INPUT} mb-3`} /> : null}
      {error ? <p className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700">{error}</p>
        : !items ? <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
        : !items.length ? <p className="py-8 text-center text-sm text-slate-500">{u ? "No hay mercadería acá." : "Todo está ubicado en pasillos o estantes."}</p>
        : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100">
            {vista.map((i) => (
              <li key={`${i.producto_id}-${i.ubicacion_id ?? ""}`} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-800 [overflow-wrap:anywhere]">{i.nombre}</p>
                  <p className="text-[11px] text-slate-400">{i.sku ?? ""}{esPasillo && i.ubicacion ? ` · ${i.ubicacion}` : ""}</p>
                </div>
                <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{cant(Number(i.cantidad))} <span className="text-[11px] font-normal text-slate-400">unid.</span></p>
              </li>
            ))}
          </ul>
        )}
    </ModalDocumento>
  );
}

/** Traslado entre Sin ubicar / pasillos / estantes de un mismo depósito. */
function ModalTrasladoUbicacion({ depositoId, desdeInicial, ubicaciones, onClose, onHecho }: {
  depositoId: string; desdeInicial: string; ubicaciones: Ubicacion[]; onClose: () => void; onHecho: () => void;
}) {
  const [desde, setDesde] = useState(desdeInicial);
  const [hacia, setHacia] = useState("");
  const [items, setItems] = useState<Contenido[] | null>(null);
  const [cants, setCants] = useState<Record<string, string>>({});
  const [motivo, setMotivo] = useState("");
  const [buscar, setBuscar] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pasillos = ubicaciones.filter((u) => !u.parent_id);
  const lugares: [string, string][] = [["", "Sin ubicar"], ...pasillos.flatMap((p): [string, string][] => [
    [p.id, `Pasillo ${p.nombre}`],
    ...ubicaciones.filter((e) => e.parent_id === p.id).map((e): [string, string] => [e.id, `Pasillo ${p.nombre} › Estante ${e.nombre}`]),
  ])];
  const activos = new Set(ubicaciones.filter((u) => u.activo).map((u) => u.id));
  const destinos = lugares.filter(([id]) => id !== desde && (id === "" || activos.has(id)));
  // Lo que muestra el selector es lo que se manda (si el elegido dejó de servir, el primero).
  const haciaEf = destinos.some(([id]) => id === hacia) ? hacia : (destinos[0]?.[0] ?? "");

  useEffect(() => {
    const ctrl = new AbortController();
    setItems(null);
    setCants({});
    const q = new URLSearchParams({ deposito_id: depositoId, ...(desde ? { ubicacion_id: desde } : {}) });
    apiFetch<Contenido[]>(`/api/inventario/ubicaciones/contenido?${q}`, { signal: ctrl.signal })
      // De un pasillo solo se mueve lo que está en el pasillo mismo (lo de sus estantes, desde cada estante).
      .then((r) => setItems(r.filter((i) => (i.ubicacion_id ?? "") === desde)))
      .catch((e) => { if (!ctrl.signal.aborted) setError((e as Error).message); });
    return () => ctrl.abort();
  }, [desde, depositoId]);

  const elegidos = Object.entries(cants).map(([id, v]) => ({ producto_id: id, cantidad: Number(v.replace(",", ".")) })).filter((x) => x.cantidad > 0);
  const t = buscar.trim().toLowerCase();
  const vista = (items ?? []).filter((i) => !t || i.nombre.toLowerCase().includes(t) || (i.sku ?? "").toLowerCase().includes(t));

  async function guardar() {
    if (busy || !elegidos.length) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/inventario/ubicaciones/trasladar", {
        method: "POST",
        body: JSON.stringify({ deposito_id: depositoId, desde_id: desde || null, hacia_id: haciaEf || null, motivo: motivo.trim() || null, items: elegidos }),
      });
      onHecho();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <ModalDocumento titulo="Trasladar dentro del depósito" subtitulo="El stock del depósito no cambia: solo dónde está." ancho="max-w-2xl" z="z-[130]"
      onClose={busy ? undefined : onClose}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy} className={`${BOTON_SECUNDARIO} max-sm:flex-1`}>Cancelar</button>
          <button type="button" onClick={guardar} disabled={busy || !elegidos.length || !destinos.length} className={`${BOTON_PRIMARIO} max-sm:flex-1`} style={{ backgroundColor: TEAL }}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowLeftRight className="h-4 w-4" />} Trasladar{elegidos.length ? ` (${elegidos.length})` : ""}
          </button>
        </>
      }>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <span className={ET}>Desde</span>
            <Select value={desde} onChange={setDesde} block options={lugares} etiqueta="Desde" />
          </div>
          <div>
            <span className={ET}>Hacia</span>
            <Select value={haciaEf} onChange={setHacia} block options={destinos} etiqueta="Hacia" />
          </div>
        </div>
        {items && items.length > 8 ? <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar producto o SKU…" className={INPUT} /> : null}
        {!items ? <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
          : !items.length ? <p className="py-6 text-center text-sm text-slate-500">No hay mercadería en el origen.</p>
          : (
            <ul className="max-h-[45vh] divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-100">
              {vista.map((i) => (
                <li key={i.producto_id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-800 [overflow-wrap:anywhere]">{i.nombre}</p>
                    <p className="text-[11px] text-slate-400">Hay {cant(Number(i.cantidad))}{i.sku ? ` · ${i.sku}` : ""}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button type="button" onClick={() => setCants((c) => ({ ...c, [i.producto_id]: String(i.cantidad) }))}
                      className="rounded-md px-2 py-1 text-[11px] font-semibold text-[var(--brand)] hover:bg-[var(--brand-50)]">Todo</button>
                    <input inputMode="decimal" value={cants[i.producto_id] ?? ""} placeholder="0" aria-label={`Cantidad de ${i.nombre}`}
                      onChange={(e) => setCants((c) => ({ ...c, [i.producto_id]: e.target.value.replace(/[^0-9.,]/g, "") }))}
                      className={`${INPUT} w-20 text-right tabular-nums ${Number((cants[i.producto_id] ?? "").replace(",", ".")) > Number(i.cantidad) ? "border-rose-300" : ""}`} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        <label className="block">
          <span className={ET}>Motivo (opcional)</span>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value.slice(0, 200))} placeholder="Ej. Reorganización del pasillo 2" className={INPUT} />
        </label>
        {error ? <p className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700">{error}</p> : null}
      </div>
    </ModalDocumento>
  );
}

function ModalUbicacion({ u, depositoId, padre, deposito, onClose, onGuardado }: {
  u: Ubicacion | null; depositoId: string; padre: Ubicacion | null; deposito: string; onClose: () => void; onGuardado: () => void;
}) {
  const esEstante = !!padre;
  const que = esEstante ? "estante" : "pasillo";
  const [nombre, setNombre] = useState(u?.nombre ?? "");
  const [activo, setActivo] = useState(u?.activo ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!nombre.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/inventario/ubicaciones", {
        method: "POST",
        body: JSON.stringify({ id: u?.id ?? null, deposito_id: depositoId, parent_id: padre?.id ?? null, nombre: nombre.trim(), activo }),
      });
      onGuardado();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <ModalDocumento titulo={u ? `Editar ${que}` : `Nuevo ${que}`}
      subtitulo={esEstante ? `${deposito} › Pasillo ${padre!.nombre}` : deposito} ancho="max-w-md" onClose={busy ? undefined : onClose}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy} className={`${BOTON_SECUNDARIO} max-sm:flex-1`}>Cancelar</button>
          <button type="submit" form="form-ubicacion" disabled={busy || !nombre.trim()} className={`${BOTON_PRIMARIO} max-sm:flex-1`} style={{ backgroundColor: TEAL }}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {u ? "Guardar cambios" : `Crear ${que}`}
          </button>
        </>
      }>
      <form id="form-ubicacion" onSubmit={guardar} className="space-y-4">
        <label className="block">
          <span className={ET}>{esEstante ? "Estante" : "Pasillo"} *</span>
          <input autoFocus value={nombre} onChange={(e) => setNombre(e.target.value.toUpperCase().slice(0, 20))} maxLength={20}
            placeholder={esEstante ? "Ej. 1, A, Arriba" : "Ej. 1, 2, A"} className={INPUT} />
          <span className="mt-1 block text-[11px] text-slate-400">
            Solo el número o la letra: se muestra como &quot;{esEstante ? "Estante" : "Pasillo"} {nombre.trim() || "1"}&quot;.
          </span>
        </label>
        {u ? <Check checked={activo} onChange={setActivo} label="Activo"
          detalle={esEstante ? "Inactivo deja de aparecer en la lista." : "Inactivo deja de aparecer en la lista, con sus estantes."} /> : null}
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
          Es un lugar dentro del depósito: tocalo para ver qué tiene y trasladar entre pasillos y estantes. La caja vende del depósito como siempre.
        </p>
        {error ? <p className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700">{error}</p> : null}
      </form>
    </ModalDocumento>
  );
}
