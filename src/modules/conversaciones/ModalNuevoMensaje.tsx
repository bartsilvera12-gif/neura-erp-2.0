"use client";

/**
 * "Nuevo mensaje": empezar un chat con cualquier número por el WhatsApp por QR (no hay
 * plantillas ni ventana de 24 h). Crea o reabre la conversación, la asigna a quien la abre
 * y deja el texto escrito como borrador para revisarlo y mandarlo desde el chat.
 */
import { useState } from "react";
import { MessageSquarePlus } from "lucide-react";
import { apiFetch } from "@/lib/api/client-fetch";
import { ponerBorrador } from "@/modules/conversaciones/borradores";
import { AvisoError, Ventana, botonPrimario, botonSecundario, claseCampo, claseEtiqueta } from "@/modules/conversaciones/ui";

export function ModalNuevoMensaje({ onCerrar, onListo }: { onCerrar: () => void; onListo: (conversacionId: string) => void }) {
  const [telefono, setTelefono] = useState("");
  const [nombre, setNombre] = useState("");
  const [texto, setTexto] = useState("");
  const [abriendo, setAbriendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const digitos = telefono.replace(/\D/g, "");

  const abrir = async () => {
    setAbriendo(true);
    setError(null);
    try {
      const r = await apiFetch<{ id: string }>("/api/conversaciones/iniciar", {
        method: "POST",
        body: JSON.stringify({ telefono, nombre: nombre.trim() || null }),
      });
      if (texto.trim()) ponerBorrador(r.id, texto.trim());
      onListo(r.id);
    } catch (e) {
      setError((e as Error).message);
      setAbriendo(false);
    }
  };

  return (
    <Ventana titulo="Nuevo mensaje" detalle="Escribile por WhatsApp a un número que todavía no te escribió." icono={MessageSquarePlus} onCerrar={onCerrar}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (digitos.length >= 8 && !abriendo) void abrir();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={claseEtiqueta} htmlFor="nm-telefono">Número de WhatsApp</label>
            <input id="nm-telefono" className={claseCampo} value={telefono} onChange={(e) => setTelefono(e.target.value)} placeholder="0981 123 456" inputMode="tel" autoComplete="off" autoFocus />
          </div>
          <div>
            <label className={claseEtiqueta} htmlFor="nm-nombre">Nombre (opcional)</label>
            <input id="nm-nombre" className={claseCampo} value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Juan Pérez" autoComplete="off" />
          </div>
        </div>
        <div>
          <label className={claseEtiqueta} htmlFor="nm-texto">Mensaje (opcional)</label>
          <textarea id="nm-texto" className={`${claseCampo} min-h-[80px]`} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Hola, te escribimos de…" />
          <p className="mt-1 text-[11px] text-slate-500">Queda escrito en el chat: lo revisás y lo mandás desde ahí.</p>
        </div>
        <AvisoError>{error}</AvisoError>
        <div className="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-4">
          <button type="button" onClick={onCerrar} className={botonSecundario}>Cancelar</button>
          <button type="submit" disabled={abriendo || digitos.length < 8} className={botonPrimario}>
            {abriendo ? "Abriendo…" : "Abrir chat"}
          </button>
        </div>
      </form>
    </Ventana>
  );
}
