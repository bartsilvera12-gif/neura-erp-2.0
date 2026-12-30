"use client";

/** Caja › Resumen WhatsApp: el resumen por día del WhatsApp de ventas, en pantalla propia. */
import { EncabezadoPagina } from "@/components/EncabezadoPagina";
import { ResumenDiario } from "@/modules/pedidos-mostrador/ResumenDiario";

export default function ResumenWhatsapp() {
  return (
    <div className="space-y-4 pb-10">
      <EncabezadoPagina
        kicker="Caja"
        titulo="Resumen por día"
        volver={{ href: "/caja/panel", label: "Caja" }}
        subtitulo="El WhatsApp de ventas día por día: cuántos chats cayeron, cuántas ventas se pagaron y la conversión (ventas ÷ chats). Tocá un día para ver quién compró."
      />
      <ResumenDiario enPagina />
    </div>
  );
}
