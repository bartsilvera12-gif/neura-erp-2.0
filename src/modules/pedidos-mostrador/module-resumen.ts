import type { Modulo } from "@/modules/types";

/**
 * Resumen WhatsApp: el resumen por día del WhatsApp de ventas (chats, ventas pagadas, conversión y quién
 * compró cada día, con su comprobante) como ítem propio del menú. Es la misma pantalla que se abre desde
 * Caja › Pedidos de WhatsApp; con este módulo encendido sale de ahí y queda aparte.
 */
export const moduloResumenWhatsapp: Modulo = {
  id: "resumen-whatsapp",
  label: "Resumen WhatsApp",
  href: "/resumen-whatsapp",
  icon: "chart",
  familia: "Resumen WhatsApp",
  roles: ["ADMIN", "SUPERVISOR", "CAJERO"],
  palabras: ["resumen por dia", "conversion", "chats", "ventas del bot", "comprobantes", "whatsapp"],
};
