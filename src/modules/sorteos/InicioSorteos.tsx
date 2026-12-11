"use client";

/**
 * Inicio de un ERP de sorteos (receta 189): cómo viene el sorteo de un vistazo.
 *   · Portada con el sorteo, cuenta regresiva y avance de números vendidos.
 *   · Hoy (contra ayer a la misma hora), recaudado, por revisar y quiénes escribieron.
 *   · Últimos 14 días, canales de venta, top compradores y vendedores, últimas compras.
 * Se actualiza solo cada minuto.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRight, ArrowDownRight, ArrowUpRight, CalendarClock, ClipboardCheck, Loader2, Megaphone, MessageCircle,
  Plus, ShoppingCart, Trophy, Users,
} from "lucide-react";
import { apiFetch } from "@/lib/api/client-fetch";
import { clienteConfig } from "@/cliente.config";
import { Select } from "@/components/Select";
import { Columnas, Dona, SERIES } from "@/components/graficos/Graficos";
import { gs, telefonoLindo } from "./ui";
import { Avatar } from "./Podio";

type Bloque = { boletas: number; monto: number; compras: number };
type Datos = {
  sorteo: { id: string; nombre: string; estado: string; imagen_url: string | null; fecha_sorteo: string | null; precio: number; slug: string } | null;
  stats?: { total: number; vendidos: number; reservados: number; monto: number; ordenes: number; por_revisar: number };
  hoy?: Bloque; ayer?: Bloque;
  por_dia?: { dia: string; boletas: number; monto: number }[];
  canales?: { canal: string; boletas: number; monto: number }[];
  vendedores?: { nombre: string; boletas: number; monto: number }[];
  compradores?: { nombre: string; telefono: string | null; boletas: number; monto: number }[];
  ultimas?: { id: string; numero: number; nombre: string; cantidad: number; monto: number; canal: string; estado: string; created_at: string }[];
  escribieron_hoy?: number;
  sorteos: { id: string; nombre: string; estado: string }[];
};

const num = (n: number) => Number(n || 0).toLocaleString("es-PY");
const CANAL: Record<string, string> = { whatsapp: "WhatsApp", vendedor: "Vendedores", web: "Página web", manual: "En el local" };
/** Los últimos 14 días en cero (hora de Paraguay), para el gráfico vacío. */
const ultimos14 = () => {
  const hoy = Date.parse(new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10) + "T12:00:00Z");
  return Array.from({ length: 14 }, (_, i) => ({ dia: new Date(hoy - (13 - i) * 86400000).toISOString().slice(0, 10), boletas: 0, monto: 0 }));
};
const diaCorto = (d: string) => { const [, m, dd] = d.split("-"); return `${dd}/${m}`; };
const hace = (iso: string) => {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return min < 1 ? "recién" : min < 60 ? `hace ${min} min` : min < 1440 ? `hace ${Math.round(min / 60)} h` : `hace ${Math.round(min / 1440)} d`;
};

function faltan(fecha: string | null) {
  if (!fecha) return null;
  const ms = Date.parse(fecha) - Date.now();
  if (ms <= 0) return { texto: "Ya es el sorteo", corto: "¡Hoy!" };
  const d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000), m = Math.floor((ms % 3600000) / 60000);
  return d > 0 ? { texto: `Faltan ${d} día${d === 1 ? "" : "s"} y ${h} h`, corto: `${d}d ${h}h` } : { texto: `Faltan ${h} h ${m} min`, corto: `${h}h ${m}m` };
}

function Anillo({ pct }: { pct: number }) {
  const r = 52, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 128 128" className="h-32 w-32 -rotate-90" aria-hidden>
      <circle cx="64" cy="64" r={r} fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="12" />
      <circle cx="64" cy="64" r={r} fill="none" stroke="white" strokeWidth="12" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(pct, 100) / 100)} style={{ transition: "stroke-dashoffset 1s ease" }} />
    </svg>
  );
}

/** Chip de comparación con ayer a la misma hora. */
function Delta({ hoy, ayer }: { hoy: number; ayer: number }) {
  const chip = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold";
  if (!ayer && !hoy) return <span className={`${chip} bg-slate-100 text-slate-500`}>Igual que ayer</span>;
  if (!ayer) return <span className={`${chip} bg-emerald-50 text-emerald-700`}><ArrowUpRight className="h-3 w-3" /> Ayer a esta hora: 0</span>;
  const v = Math.round(((hoy - ayer) / ayer) * 100);
  const sube = v >= 0;
  return (
    <span className={`${chip} ${sube ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
      {sube ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}{Math.abs(v)}% vs ayer
    </span>
  );
}

const nota = (texto: string, tono = "bg-slate-100 text-slate-500") => (
  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${tono}`}>{texto}</span>
);

function Kpi({ valor, label, pie, href, acento, alerta }: { valor: string; label: string; pie?: ReactNode; href?: string; acento: string; alerta?: boolean }) {
  const cuerpo = (
    <>
      <span className={`absolute inset-y-4 left-0 w-1 rounded-r-full ${acento}`} aria-hidden />
      <p className="flex items-center justify-between gap-2 text-[13px] font-medium text-slate-500">
        {label}
        {href ? <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--brand)]" /> : null}
      </p>
      <p className="mt-1 truncate text-[28px] font-bold leading-tight tracking-tight tabular-nums text-slate-900">{valor}</p>
      <div className="mt-auto pt-2">{pie}</div>
    </>
  );
  const clase = `group relative flex min-h-[118px] flex-col overflow-hidden rounded-2xl border bg-white py-4 pl-5 pr-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-shadow ${alerta ? "border-amber-300 bg-amber-50/40" : "border-slate-200"} ${href ? "hover:shadow-[0_8px_24px_rgba(15,23,42,0.08)]" : ""}`;
  return href ? <Link href={href} className={clase}>{cuerpo}</Link> : <div className={clase}>{cuerpo}</div>;
}

function Tarjeta({ titulo, extra, children }: { titulo: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-slate-900">{titulo}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

const ATAJOS = [
  { href: "/sorteos/vender", label: "Vender", icono: ShoppingCart, tono: "bg-emerald-100 text-emerald-700" },
  { href: "/sorteos/revision", label: "Por revisar", icono: ClipboardCheck, tono: "bg-amber-100 text-amber-700" },
  { href: "/omnicanal", label: "WhatsApp", icono: MessageCircle, tono: "bg-green-100 text-green-700" },
  { href: "/sorteos/campanas", label: "Campañas", icono: Megaphone, tono: "bg-sky-100 text-sky-700" },
  { href: "/sorteos/audiencias", label: "Audiencias", icono: Users, tono: "bg-fuchsia-100 text-fuchsia-700" },
  { href: "/sorteos/top", label: "Top compradores", icono: Trophy, tono: "bg-yellow-100 text-yellow-700" },
];

export function InicioSorteos() {
  const [sorteo, setSorteo] = useState("");
  const [d, setD] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hora = new Date().getHours();
  const saludo = hora < 12 ? "Buen día" : hora < 19 ? "Buenas tardes" : "Buenas noches";

  const cargar = useCallback(() => apiFetch<Datos>(`/api/sorteos/inicio${sorteo ? `?sorteo=${sorteo}` : ""}`)
    .then((x) => { setD(x); setError(null); }).catch((e) => setError((e as Error).message)), [sorteo]);
  useEffect(() => { void cargar(); const t = setInterval(() => void cargar(), 60000); return () => clearInterval(t); }, [cargar]);

  // Sin datos todavía (cargando, sin sorteos o sin permiso): el mismo tablero, en cero.
  const s = d?.sorteo ?? null;
  const st = d?.stats ?? { total: 0, vendidos: 0, reservados: 0, monto: 0, ordenes: 0, por_revisar: 0 };
  const pct = st.total ? Math.round((st.vendidos / st.total) * 100) : 0;
  const f = faltan(s?.fecha_sorteo ?? null);
  const cero = { boletas: 0, monto: 0, compras: 0 };
  const hoy = d?.hoy ?? cero, ayer = d?.ayer ?? cero;
  const porDia = d?.por_dia?.length ? d.por_dia : ultimos14();
  const sorteos = d?.sorteos ?? [];
  const totalCanal = (d?.canales ?? []).reduce((a, c) => a + Number(c.boletas), 0);
  const maxVend = Math.max(1, ...(d?.vendedores ?? []).map((v) => Number(v.boletas)));

  return (
    <div className="space-y-5 pb-10">
      {error ? (
        <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">{/permiso/i.test(error) ? "Tu perfil no ve los números de los sorteos: el tablero queda en cero." : error}</p>
      ) : null}
      {/* Portada del sorteo */}
      <section className="relative overflow-hidden rounded-[28px] text-white shadow-[0_20px_50px_-20px_rgba(15,23,42,0.45)]">
        {s?.imagen_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={s.imagen_url} alt="" className="absolute inset-0 h-full w-full object-cover" />
        ) : null}
        <div className={`absolute inset-0 ${s?.imagen_url ? "bg-gradient-to-r from-slate-950/90 via-slate-900/70 to-slate-900/30" : "bg-gradient-to-br from-[var(--brand)] to-[color-mix(in_srgb,var(--brand)_55%,black)]"}`} />
        <div className="relative flex flex-col gap-6 p-5 sm:p-7 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0 space-y-3">
            <p className="text-sm text-white/80">{saludo} · {new Date().toLocaleDateString("es-PY", { weekday: "long", day: "numeric", month: "long" })}</p>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold leading-tight sm:text-3xl">{s ? s.nombre : d ? "Todavía no hay sorteos" : clienteConfig.nombre}</h1>
              {s ? (
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.estado === "activo" ? "bg-emerald-400/25 text-emerald-50 ring-1 ring-emerald-300/50" : "bg-white/15"}`}>
                  {s.estado === "activo" ? "● A la venta" : s.estado}
                </span>
              ) : !d && !error ? <Loader2 className="h-5 w-5 animate-spin text-white/80" /> : null}
            </div>
            {f ? <p className="inline-flex items-center gap-2 rounded-2xl bg-white/12 px-3 py-1.5 text-sm backdrop-blur"><CalendarClock className="h-4 w-4" /> {f.texto} · {new Date(s!.fecha_sorteo!).toLocaleDateString("es-PY", { day: "2-digit", month: "2-digit" })}</p> : null}
            {d && !s ? <p className="max-w-md text-sm text-white/85">Creá el primero (números, precio, combos y premios) y acá vas a ver cómo se vende en vivo.</p> : null}
            <div className="flex flex-wrap gap-2 pt-1">
              {s ? (
                <>
                  <Link href="/sorteos/vender" className="inline-flex items-center gap-2 rounded-2xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 shadow"><ShoppingCart className="h-4 w-4" /> Vender</Link>
                  <Link href={`/sorteos/${s.id}`} className="inline-flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-2.5 text-sm font-semibold backdrop-blur hover:bg-white/25">Ver sorteo <ArrowRight className="h-4 w-4" /></Link>
                </>
              ) : (
                <Link href="/sorteos/nuevo" className="inline-flex items-center gap-2 rounded-2xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 shadow"><Plus className="h-4 w-4" /> Crear sorteo</Link>
              )}
              {s && sorteos.length > 1 ? (
                <div className="min-w-48 [&_button]:bg-white/95">
                  <Select value={sorteo || s.id} onChange={setSorteo} etiqueta="Sorteo" options={sorteos.map((x): [string, string] => [x.id, x.estado === "activo" ? `${x.nombre} · activo` : x.nombre])} />
                </div>
              ) : null}
            </div>
          </div>
          <div className="flex items-center gap-5">
            <div className="relative">
              <Anillo pct={pct} />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-3xl font-bold tabular-nums">{pct}%</span>
                <span className="text-[11px] text-white/80">vendido</span>
              </div>
            </div>
            <div className="space-y-1 text-sm">
              <p><b className="text-lg tabular-nums">{num(st.vendidos)}</b> <span className="text-white/75">de {num(st.total)} números</span></p>
              <p className="text-white/75">{num(st.reservados)} reservados</p>
              <p className="text-white/75">{num(Math.max(st.total - st.vendidos - st.reservados, 0))} libres</p>
            </div>
          </div>
        </div>
      </section>

      {/* Indicadores */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi acento="bg-emerald-500" label="Boletas hoy" valor={num(hoy.boletas)} pie={<Delta hoy={hoy.boletas} ayer={ayer.boletas} />} />
        <Kpi acento="bg-sky-500" label="Recaudado hoy" valor={gs(hoy.monto)} pie={<Delta hoy={hoy.monto} ayer={ayer.monto} />} />
        <Kpi acento="bg-violet-500" label="Total del sorteo" valor={gs(st.monto)} href="/sorteos/ventas" pie={nota(`${num(st.ordenes)} compra${st.ordenes === 1 ? "" : "s"}`)} />
        <Kpi acento="bg-amber-500" label="Por revisar" valor={num(st.por_revisar)} href="/sorteos/revision" alerta={st.por_revisar > 0}
          pie={st.por_revisar > 0 ? nota("Revisar ahora", "bg-amber-100 text-amber-800") : nota("Todo al día", "bg-emerald-50 text-emerald-700")} />
        <Kpi acento="bg-green-500" label="Escribieron hoy" valor={num(d?.escribieron_hoy ?? 0)} href="/omnicanal" pie={nota("por WhatsApp")} />
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Tarjeta titulo="Boletas vendidas por día" extra={<span className="text-xs text-slate-500">últimos 14 días</span>}>
            <Columnas
              datos={porDia.map((x) => ({ x: x.dia, valores: [Number(x.boletas)], nota: gs(Number(x.monto)) }))}
              series={[{ label: "Boletas", color: SERIES[0] }]}
              etiquetaX={diaCorto} fmt={num} resaltar={porDia.at(-1)?.dia}
              ariaLabel="Boletas vendidas por día en los últimos 14 días" vacio="Todavía no hay ventas confirmadas"
            />
          </Tarjeta>
        </div>
        <Tarjeta titulo="¿Por dónde se vende?">
          {totalCanal ? (
            <Dona centro={num(totalCanal)} sub="boletas" fmt={num}
              partes={(d?.canales ?? []).map((c, i) => ({ label: CANAL[c.canal] ?? c.canal, valor: Number(c.boletas), color: SERIES[i % SERIES.length] }))} />
          ) : <p className="py-10 text-center text-sm text-slate-400">Sin ventas todavía</p>}
        </Tarjeta>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Tarjeta titulo="Mejores compradores" extra={<Link href="/sorteos/top" className="text-xs font-semibold text-[var(--brand)] hover:underline">Ver todos</Link>}>
          {d?.compradores?.length ? (
            <ol className="space-y-2.5">
              {d!.compradores!.map((c, i) => (
                <li key={`${c.nombre}-${i}`} className="flex items-center gap-3">
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${i === 0 ? "bg-amber-400 text-white" : i === 1 ? "bg-slate-300 text-slate-700" : i === 2 ? "bg-orange-300 text-white" : "bg-slate-100 text-slate-500"}`}>{i + 1}</span>
                  <Avatar nombre={c.nombre} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900">{c.nombre}</p>
                    <p className="truncate text-xs text-slate-500">{c.telefono ? telefonoLindo(c.telefono) : ""}</p>
                  </div>
                  <span className="text-sm font-bold tabular-nums text-slate-900">{num(c.boletas)}<span className="ml-0.5 text-xs font-normal text-slate-400">bol.</span></span>
                </li>
              ))}
            </ol>
          ) : <p className="py-6 text-center text-sm text-slate-400">Todavía nadie compró</p>}
        </Tarjeta>

        <Tarjeta titulo="Vendedores" extra={<Link href="/sorteos/vendedores/ranking" className="text-xs font-semibold text-[var(--brand)] hover:underline">Ranking</Link>}>
          {d?.vendedores?.length ? (
            <ul className="space-y-3">
              {d!.vendedores!.map((v) => (
                <li key={v.nombre}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="truncate font-medium text-slate-800">{v.nombre}</span>
                    <span className="shrink-0 tabular-nums text-slate-600"><b className="text-slate-900">{num(v.boletas)}</b> bol. · {gs(v.monto)}</span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-[var(--brand)] transition-all duration-700" style={{ width: `${(Number(v.boletas) / maxVend) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="py-6 text-center text-sm text-slate-400">
              Sin ventas de vendedores.<br /><Link href="/sorteos/vendedores" className="font-medium text-[var(--brand)]">Sumá vendedores</Link> con su propio link.
            </div>
          )}
        </Tarjeta>

        <Tarjeta titulo="Últimas compras" extra={<Link href="/sorteos/ventas" className="text-xs font-semibold text-[var(--brand)] hover:underline">Ver todas</Link>}>
          {d?.ultimas?.length ? (
            <ul className="space-y-2.5">
              {d!.ultimas!.map((u) => (
                <li key={u.id} className="flex items-center gap-3">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${u.estado === "confirmada" ? "bg-emerald-500" : "bg-amber-400"}`} title={u.estado === "confirmada" ? "Confirmada" : "Por revisar"} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900">{u.nombre}</p>
                    <p className="truncate text-xs text-slate-500">{CANAL[u.canal] ?? u.canal} · {hace(u.created_at)}{u.estado === "en_revision" ? " · por revisar" : ""}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-bold tabular-nums text-slate-900">{num(u.cantidad)} bol.</p>
                    <p className="text-[11px] tabular-nums text-slate-500">{gs(u.monto)}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="py-6 text-center text-sm text-slate-400">Sin compras todavía</p>}
        </Tarjeta>
      </div>

      <section>
        <h2 className="mb-3 text-[15px] font-semibold text-slate-900">Accesos rápidos</h2>
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
          {ATAJOS.map((a) => (
            <Link key={a.href} href={a.href} className="group flex flex-col items-center gap-2 rounded-3xl border border-slate-200 bg-white p-4 text-center transition-shadow hover:shadow-[0_8px_30px_rgba(15,23,42,0.08)]">
              <span className={`flex h-12 w-12 items-center justify-center rounded-2xl transition-transform group-hover:scale-105 ${a.tono}`}><a.icono className="h-6 w-6" /></span>
              <span className="text-xs font-medium text-slate-700">{a.label}</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
