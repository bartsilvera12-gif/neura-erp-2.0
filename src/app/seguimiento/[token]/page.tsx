/**
 * Seguimiento del pedido para el cliente: /seguimiento/<token> (receta 196). Le llega por WhatsApp
 * cuando el delivery sale hacia su casa. Sin cuenta: el link es la llave. Se refresca solo.
 */
import type { Metadata, Viewport } from "next";
import { Bike, Check, CheckCircle2, Clock, CreditCard, Package, TriangleAlert } from "lucide-react";
import { clienteConfig } from "@/cliente.config";
import { seguimientoPorToken } from "@/lib/entregas/rutas";

export const dynamic = "force-dynamic";
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" };

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const s = await seguimientoPorToken((await params).token).catch(() => null);
  return { title: s ? `Pedido ${s.etiqueta} · ${s.tienda}` : "Seguimiento de pedido", robots: { index: false, follow: false } };
}

const hora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("es-PY", { timeZone: "America/Asuncion", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }) : null;

export default async function SeguimientoPage({ params }: { params: Promise<{ token: string }> }) {
  const s = await seguimientoPorToken((await params).token).catch(() => null);
  const estilo = { "--brand": clienteConfig.color } as React.CSSProperties;
  if (!s) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 p-6 text-center" style={estilo}>
        <div className="max-w-sm space-y-2">
          <Package className="mx-auto h-10 w-10 text-slate-300" />
          <p className="text-lg font-bold text-slate-900">No encontramos este pedido</p>
          <p className="text-sm text-slate-500">Revisá el link que te llegó por WhatsApp.</p>
        </div>
      </div>
    );
  }
  const paso = s.estado === "entregado" ? 4 : s.estado === "en_camino" ? 3 : 2;
  const pasos = [
    { n: 1, titulo: "Pedido recibido", detalle: hora(s.pedido_at), icono: Package },
    { n: 2, titulo: s.pago_at ? "Pago confirmado · preparando" : "Preparando tu pedido", detalle: hora(s.pago_at), icono: CreditCard },
    { n: 3, titulo: "En camino", detalle: s.en_camino_at ? `${hora(s.en_camino_at)} · lo lleva ${s.repartidor}` : null, icono: Bike },
    { n: 4, titulo: "Entregado", detalle: hora(s.entregado_at), icono: CheckCircle2 },
  ];
  const quien = s.cliente ? `${s.cliente}, ` : "";
  const cabecera =
    s.estado === "entregado" ? { t: `${quien}${quien ? "tu" : "Tu"} pedido llegó 🎉`, c: "bg-emerald-600" }
    : s.estado === "en_camino" ? { t: `${quien}${s.repartidor.split(" ")[0]} va en camino con tu pedido 🛵`, c: "bg-blue-600" }
    : s.estado === "no_entregado" ? { t: `${quien}${quien ? "no" : "No"} pudimos entregar tu pedido`, c: "bg-rose-600" }
    : { t: `${quien}${quien ? "estamos" : "Estamos"} preparando tu pedido`, c: "bg-[var(--brand)]" };

  return (
    <div className="min-h-dvh bg-slate-50 pb-10" style={estilo}>
      {/* Se actualiza solo mientras está abierto. */}
      {s.estado !== "entregado" ? <meta httpEquiv="refresh" content="30" /> : null}
      <header className={`${cabecera.c} px-4 pb-8 pt-6 text-white`}>
        <div className="mx-auto max-w-xl">
          <p className="text-xs font-semibold uppercase tracking-wide opacity-80">{s.tienda} · Pedido {s.etiqueta}</p>
          <h1 className="mt-1 text-2xl font-bold">{cabecera.t}</h1>
          {s.estado === "en_camino" ? <p className="mt-1 text-sm opacity-90">Tené el celular a mano por si te llama.</p> : null}
        </div>
      </header>
      <main className="mx-auto -mt-4 max-w-xl space-y-3 px-4">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          {s.estado === "no_entregado" ? (
            <p className="flex items-start gap-2 text-sm text-rose-800">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> El delivery no pudo entregarlo{s.motivo ? ` (${s.motivo.toLowerCase()})` : ""}. Escribinos por WhatsApp y coordinamos otra entrega.
            </p>
          ) : (
            <ol className="space-y-0">
              {pasos.map((x, i) => {
                const hecho = x.n < paso || (x.n === paso && s.estado === "entregado");
                const actual = x.n === paso && s.estado !== "entregado";
                const Icono = x.icono;
                return (
                  <li key={x.n} className="relative flex gap-3 pb-5 last:pb-0">
                    {i < pasos.length - 1 ? <span className={`absolute left-[17px] top-9 h-[calc(100%-2.25rem)] w-0.5 ${x.n < paso ? "bg-emerald-400" : "bg-slate-200"}`} /> : null}
                    <span className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${hecho ? "bg-emerald-500 text-white" : actual ? "bg-blue-600 text-white ring-4 ring-blue-100" : "bg-slate-100 text-slate-400"}`}>
                      {hecho ? <Check className="h-5 w-5" /> : <Icono className="h-4 w-4" />}
                    </span>
                    <div className="min-w-0 pt-1.5">
                      <p className={`text-sm font-semibold ${hecho || actual ? "text-slate-900" : "text-slate-400"}`}>{x.titulo}</p>
                      {x.detalle && (hecho || actual) ? <p className="text-xs text-slate-500">{x.detalle}</p> : actual ? <p className="flex items-center gap-1 text-xs text-blue-700"><Clock className="h-3 w-3" /> Ahora</p> : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
        <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700 shadow-sm">
          <p className="font-semibold text-slate-900">Tu pedido</p>
          <ul>{s.items.map((i, k) => <li key={k}><b className="tabular-nums">{i.cantidad.toLocaleString("es-PY")}</b> × {i.nombre}</li>)}</ul>
        </section>
        <p className="text-center text-xs text-slate-400">Esta página se actualiza sola.</p>
      </main>
    </div>
  );
}
