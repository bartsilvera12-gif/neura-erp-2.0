import type { Modulo } from "@/modules/types";

/**
 * Manifiesto del módulo Caja (POS por sucursal: apertura, venta, arqueo, cierre, crédito).
 * Ítem propio del menú lateral (familia "Caja", separado de Finanzas) que abre su panel de
 * tarjetas con foto (/caja/panel). Las rutas no cambian (Órdenes de venta sigue en /caja), así los
 * perfiles guardados y los links siguen valiendo.
 */
export const moduloCaja: Modulo = {
  id: "caja",
  label: "Caja",
  href: "/caja/panel",
  panel: true,
  icon: "wallet",
  familia: "Caja",
  roles: ["ADMIN", "SUPERVISOR", "CAJERO", "VENDEDOR"],
  children: [
    { label: "Nueva venta", href: "/caja/nueva", palabras: ["vender", "facturar", "punto de venta", "pos"] },
    { label: "Apertura y cierre", href: "/caja/turnos", palabras: ["arqueo", "turno", "abrir caja", "cerrar caja"] },
    { label: "Órdenes de venta", href: "/caja", palabras: ["ventas", "facturas emitidas", "anular venta"] },
    // Receta 99: devoluciones y descuentos sobre ventas ya hechas (se emiten desde la venta).
    { label: "Notas de crédito", href: "/caja/notas-credito", palabras: ["nota de credito", "devolucion", "devolver", "descuento", "saldo a favor"] },
    // Receta 68: pedidos por QR de las mesas (cola + cuentas abiertas) y la pantalla de cocina.
    // Receta 75: se apagan con Rubro y funciones (Mesas y QR / Cocina y estaciones).
    { label: "Pedidos de mesas", href: "/caja/mesas", permiso: "pedidos_mesas", funcion: "mesas" },
    { label: "Cocina", href: "/caja/cocina", permiso: "cocina", funcion: "cocina" },
    // Receta 77: pedidos de mostrador (el vendedor arma y envía a caja; la caja cobra en Nueva venta).
    { label: "Pedidos", href: "/caja/pedidos", permiso: "pedidos_mostrador", funcion: "pedidos" },
    // Receta 172: los pedidos que toma el bot vendedor por WhatsApp (se preparan y se envían a caja).
    { label: "Pedidos de WhatsApp", href: "/caja/pedidos-whatsapp", permiso: "pedidos_mostrador", funcion: "pedidos", roles: ["ADMIN", "SUPERVISOR", "CAJERO"], palabras: ["bot", "pedidos online", "envios", "delivery", "comprobante"] },
    // Resumen por día del WhatsApp de ventas: chats, ventas pagadas, conversión y quién compró.
    { label: "Resumen WhatsApp", href: "/caja/resumen-whatsapp", permiso: "pedidos_mostrador", funcion: "pedidos", roles: ["ADMIN", "SUPERVISOR", "CAJERO"], palabras: ["resumen por dia", "conversion", "chats", "ventas del bot", "comprobantes"] },
    // Control del reparto: mapa en vivo de los deliverys y el detalle de sus entregas.
    { label: "Deliverys en vivo", href: "/caja/deliverys", permiso: "pedidos_mostrador", funcion: "pedidos", roles: ["ADMIN", "SUPERVISOR", "CAJERO"], palabras: ["delivery", "mapa", "reparto", "hoja de ruta", "gps", "tony"] },
    // Retiros del delivery (receta 206): cuánto retira del local, entrega y le queda en mano.
    { label: "Retiros del delivery", href: "/caja/retiros", permiso: "pedidos_mostrador", funcion: "pedidos", roles: ["ADMIN", "SUPERVISOR", "CAJERO"], palabras: ["retiro", "stock", "pendrives", "delivery", "sobrante", "tony"] },
    // Receta 170: Envíos (kanban de entregas, rubro Comercio). La función la enciende Neura por SQL.
    { label: "Envíos", href: "/caja/envios", permiso: "envios_operar", funcion: "envios" },
  ],
};
