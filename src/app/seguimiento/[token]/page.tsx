/**
 * Seguimiento del pedido para el cliente: /seguimiento/<token> (receta 196). Le llega por WhatsApp
 * cuando el delivery sale hacia su casa. Sin cuenta: el link es la llave. Se refresca solo.
 */
import type { Metadata, Viewport } from "next";
import { Package } from "lucide-react";
import { clienteConfig } from "@/cliente.config";
import { seguimientoPorToken } from "@/lib/entregas/rutas";
import { Seguimiento } from "./Seguimiento";

export const dynamic = "force-dynamic";
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" };

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const s = await seguimientoPorToken((await params).token).catch(() => null);
  return { title: s ? `Pedido ${s.etiqueta} · ${s.tienda}` : "Seguimiento de pedido", robots: { index: false, follow: false } };
}

export default async function SeguimientoPage({ params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token;
  const s = await seguimientoPorToken(token).catch(() => null);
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
  return <Seguimiento token={token} inicial={s} color={clienteConfig.color} />;
}
