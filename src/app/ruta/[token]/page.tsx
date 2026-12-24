/**
 * Hoja de ruta del delivery: /ruta/<token> (receta 196). Sin usuario: el link es la llave.
 * Si la ruta tiene un delivery con página fija (/delivery/<token>, receta 198), redirige ahí.
 * Lo arma la tienda en Caja › Pedidos de WhatsApp. Fuera del layout autenticado.
 */
import type { Metadata, Viewport } from "next";
import { clienteConfig } from "@/cliente.config";
import { redirect } from "next/navigation";
import { PanelDelivery } from "@/modules/entregas/PanelDelivery";
import { tokenDeliveryDeRuta } from "@/lib/entregas/rutas";

export const dynamic = "force-dynamic";
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" };
export const metadata: Metadata = { title: "Hoja de ruta", robots: { index: false, follow: false } };

export default async function RutaPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // Una sola página por delivery: si la ruta tiene delivery con página fija, se va ahí (links viejos incluidos).
  const delivery = await tokenDeliveryDeRuta(token);
  if (delivery) redirect(`/delivery/${delivery}`);
  return <PanelDelivery fuente={{ tipo: "ruta", token }} color={clienteConfig.color} />;
}
