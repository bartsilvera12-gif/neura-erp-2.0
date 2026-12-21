/**
 * Página fija del delivery: /delivery/<token> (receta 198). La guarda una vez en el celular y le
 * aparecen solas las rutas que le arma la tienda. Sin usuario: el link es la llave.
 */
import type { Metadata, Viewport } from "next";
import { clienteConfig } from "@/cliente.config";
import { PanelDelivery } from "@/modules/entregas/PanelDelivery";

export const dynamic = "force-dynamic";
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" };
export const metadata: Metadata = { title: "Mis entregas", robots: { index: false, follow: false }, appleWebApp: { capable: true, title: "Mis entregas", statusBarStyle: "default" } };

export default async function DeliveryPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PanelDelivery fuente={{ tipo: "repartidor", token }} color={clienteConfig.color} />;
}
