/**
 * Hoja de ruta del delivery: /ruta/<token> (receta 196). Sin usuario: el link es la llave.
 * Lo arma la tienda en Caja › Pedidos de WhatsApp. Fuera del layout autenticado.
 */
import type { Metadata, Viewport } from "next";
import { clienteConfig } from "@/cliente.config";
import { PanelDelivery } from "@/modules/entregas/PanelDelivery";

export const dynamic = "force-dynamic";
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" };
export const metadata: Metadata = { title: "Hoja de ruta", robots: { index: false, follow: false } };

export default async function RutaPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PanelDelivery fuente={{ tipo: "ruta", token }} color={clienteConfig.color} />;
}
