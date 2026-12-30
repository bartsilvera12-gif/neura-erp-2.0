/**
 * Tarjetas del WhatsApp de ventas (Pedidos de WhatsApp, Resumen WhatsApp, Deliverys en vivo, Retiros del
 * delivery). Salen en el panel de Caja, salvo con clienteConfig.whatsappEnComercial: ahí van al de Comercial.
 * Las rutas son siempre /caja/... (el acceso lo da el módulo Caja).
 */
import type { TarjetaPanel } from "@/components/ui/PanelModulo";

export const TARJETAS_WHATSAPP: TarjetaPanel[] = [
  { href: "/caja/pedidos-whatsapp", titulo: "Pedidos de WhatsApp", imagen: "/omnicanal/conversaciones-chat-dueno.webp", color: "150 40% 20%", posicion: "50% 45%" },
  { href: "/caja/resumen-whatsapp", titulo: "Resumen WhatsApp", imagen: "/reportes/ventas-mes-grafico-barras-dueno.webp", color: "160 42% 20%", posicion: "50% 45%" },
  { href: "/caja/deliverys", titulo: "Deliverys en vivo", imagen: "/inventario/traslados-autoelevador.webp", color: "220 45% 22%", posicion: "50% 50%" },
  { href: "/caja/retiros", titulo: "Retiros del delivery", imagen: "/inventario/categorias-cajas.webp", color: "190 50% 22%", posicion: "50% 50%" },
];

/** En el panel de Caja van después de "Pedidos" (antes de Envíos), como siempre estuvieron. */
export function insertarWhatsapp(tarjetas: TarjetaPanel[]): TarjetaPanel[] {
  const i = tarjetas.findIndex((t) => t.href === "/caja/envios");
  return i < 0 ? [...tarjetas, ...TARJETAS_WHATSAPP] : [...tarjetas.slice(0, i), ...TARJETAS_WHATSAPP, ...tarjetas.slice(i)];
}
