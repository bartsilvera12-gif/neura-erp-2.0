"use client";

/**
 * "Cerrar venta" desde el chat: elegís el pedido de WhatsApp de este cliente, se aprueba el pago a mano
 * (igual que arrastrarlo a "Por preparar" en Caja › Pedidos de WhatsApp) y el chat se cierra como venta
 * (VENTAS / Venta confirmada, CRM en Cerrado). Opcional: avisarle al cliente por WhatsApp.
 * Sin comprobante no se puede; sin la ubicación del mapa (delivery) se aprueba el pago pero el chat se
 * cierra recién cuando la mande (lo maneja el bot: estadoCierre).
 */
import { useEffect, useState } from "react";
import { BadgeCheck, Package, Bike } from "lucide-react";
import { apiFetch } from "@/lib/api/client-fetch";
import { pedirResumen } from "@/modules/conversaciones/api";
import type { FilaBandeja } from "@/modules/conversaciones/dominio";
import { AvisoError, Girando, Ventana, botonPrimario, botonSecundario } from "@/modules/conversaciones/ui";

type PedidoChat = { id: string; etiqueta: string; total: number; creado_at: string; pagado: boolean; encomienda: boolean; comprobante: boolean; ubicacion: boolean };

const gs = (n: number) => `Gs ${Math.round(n).toLocaleString("es-PY")}`;
const fecha = (iso: string) => new Date(iso).toLocaleString("es-PY", { timeZone: "America/Asuncion", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function ModalCerrarVenta({ conv, onCerrar, onListo }: { conv: FilaBandeja; onCerrar: () => void; onListo: (f: FilaBandeja | null, aviso: string) => void }) {
  const [pedidos, setPedidos] = useState<PedidoChat[] | null>(null);
  const [elegido, setElegido] = useState<string | null>(null);
  const [avisar, setAvisar] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let vivo = true;
    apiFetch<{ pedidos: PedidoChat[] }>(`/api/conversaciones/${conv.id}/pedidos`)
      .then((r) => {
        if (!vivo) return;
        setPedidos(r.pedidos);
        setElegido(r.pedidos.find((p) => !p.pagado && p.comprobante)?.id ?? null);
      })
      .catch((e) => vivo && (setError((e as Error).message), setPedidos([])));
    return () => {
      vivo = false;
    };
  }, [conv.id]);

  const pendientes = (pedidos ?? []).filter((p) => !p.pagado);
  const pagados = (pedidos ?? []).filter((p) => p.pagado);

  async function confirmar() {
    const p = pendientes.find((x) => x.id === elegido);
    if (!p) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/pedidos-mostrador/whatsapp/${p.id}`, { method: "POST", body: JSON.stringify({ accion: "aprobar_pago", avisar }) });
      const fila = await pedirResumen(conv.id).catch(() => null);
      onListo(fila, p.ubicacion ? `Venta cerrada: ${p.etiqueta}${avisar ? " · se le avisó al cliente" : ""}` : `Pago aprobado: ${p.etiqueta} · falta la ubicación, el chat sigue abierto`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Ventana titulo="Cerrar venta" detalle="Aprueba el pago del pedido y cierra el chat como venta (VENTAS · CRM en Cerrado)." icono={BadgeCheck} onCerrar={onCerrar}>
      {!pedidos ? (
        <p className="flex items-center gap-2 py-6 text-sm text-slate-500"><Girando className="h-4 w-4" /> Buscando los pedidos de este chat…</p>
      ) : (
        <div className="space-y-3">
          {pendientes.length ? (
            <>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Pedido a confirmar</p>
              <div className="space-y-2">
                {pendientes.map((p) => (
                  <label key={p.id} className={`flex items-center gap-3 rounded-xl border p-3 ${!p.comprobante ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-70" : elegido === p.id ? "cursor-pointer border-[var(--brand-400)] bg-[var(--brand-400)]/5" : "cursor-pointer border-slate-200 hover:bg-slate-50"}`}>
                    <input type="radio" name="pedido" className="h-4 w-4 accent-[var(--brand)]" disabled={!p.comprobante} checked={elegido === p.id} onChange={() => setElegido(p.id)} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900">{p.etiqueta} · {gs(p.total)}</p>
                      <p className="text-xs text-slate-500">Cargado {fecha(p.creado_at)}</p>
                      {!p.comprobante ? <p className="mt-0.5 text-xs font-medium text-rose-700">Falta el comprobante: no se puede cerrar la venta</p> : null}
                      {p.comprobante && !p.ubicacion ? <p className="mt-0.5 text-xs font-medium text-amber-700">Falta la ubicación del mapa: se aprueba el pago, se la pide y el chat se cierra cuando la mande</p> : null}
                    </div>
                    {p.encomienda ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800"><Package className="h-3 w-3" /> Transportadora</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-600"><Bike className="h-3 w-3" /> Delivery</span>
                    )}
                  </label>
                ))}
              </div>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--brand)]" checked={avisar} onChange={(e) => setAvisar(e.target.checked)} />
                <span>Avisarle al cliente por WhatsApp que su pedido quedó confirmado<span className="block text-xs text-slate-500">Destildalo si ya le confirmaste vos.</span></span>
              </label>
            </>
          ) : (
            <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">
              Este chat no tiene pedidos esperando el pago. Los pedidos los carga el bot cuando el cliente confirma; si vendiste por fuera, usá <b>Finalizar</b> con la tipificación de venta.
            </p>
          )}
          {pagados.length ? (
            <p className="text-xs text-slate-500">Ya confirmados: {pagados.map((p) => `${p.etiqueta} (${gs(p.total)})`).join(", ")}.</p>
          ) : null}
          <AvisoError>{error}</AvisoError>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className={botonSecundario} onClick={onCerrar} disabled={busy}>Cancelar</button>
            {pendientes.length ? (
              <button type="button" className={`${botonPrimario} inline-flex items-center gap-1.5`} onClick={() => void confirmar()} disabled={busy || !elegido}>
                {busy ? <Girando /> : <BadgeCheck className="h-4 w-4" />} Aprobar pago y cerrar venta
              </button>
            ) : null}
          </div>
        </div>
      )}
    </Ventana>
  );
}
