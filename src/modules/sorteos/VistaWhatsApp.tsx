"use client";

/** Vista previa de un mensaje de plantilla como se ve en WhatsApp (receta 188). */
import { ExternalLink, FileText, Image as ImageIcon, Phone, Reply, Video } from "lucide-react";
import type { BotonPlantilla, EncabezadoPlantilla } from "./campanas";

/** *negrita*, _cursiva_ y ~tachado~ de WhatsApp; los {{n}} sin completar se resaltan. */
function Formato({ texto }: { texto: string }) {
  const partes = texto.split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|\{\{\d+\}\})/g);
  return (
    <>
      {partes.map((p, i) =>
        /^\*.+\*$/.test(p) ? <strong key={i}>{p.slice(1, -1)}</strong>
        : /^_.+_$/.test(p) ? <em key={i}>{p.slice(1, -1)}</em>
        : /^~.+~$/.test(p) ? <s key={i}>{p.slice(1, -1)}</s>
        : /^\{\{\d+\}\}$/.test(p) ? <span key={i} className="rounded bg-amber-200/70 px-1 font-mono text-[12px] text-amber-900">{p}</span>
        : <span key={i}>{p}</span>,
      )}
    </>
  );
}

export function VistaWhatsApp({
  cuerpo, encabezado = "ninguno", encabezadoTexto, encabezadoUrl, pie, botones = [], compacta = false,
}: {
  cuerpo: string; encabezado?: EncabezadoPlantilla; encabezadoTexto?: string | null; encabezadoUrl?: string | null;
  pie?: string | null; botones?: BotonPlantilla[]; compacta?: boolean;
}) {
  const IconoMedia = encabezado === "video" ? Video : encabezado === "documento" ? FileText : ImageIcon;
  return (
    <div className={`rounded-2xl bg-[#efe7dd] bg-[radial-gradient(#d9cfc3_1px,transparent_1px)] [background-size:14px_14px] ${compacta ? "p-3" : "p-4 sm:p-5"}`}>
      <div className="max-w-[320px]">
        <div className="relative rounded-xl rounded-tl-none bg-white p-1.5 shadow-sm">
          <span className="absolute -left-2 top-0 h-0 w-0 border-r-[10px] border-t-[10px] border-r-transparent border-t-white [transform:scaleX(-1)]" aria-hidden />
          {encabezado === "imagen" || encabezado === "video" || encabezado === "documento" ? (
            encabezadoUrl && encabezado === "imagen" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={encabezadoUrl} alt="" className="mb-1 aspect-[1.91/1] w-full rounded-lg object-cover" />
            ) : (
              <div className={`mb-1 flex aspect-[1.91/1] w-full flex-col items-center justify-center gap-1 rounded-lg ${encabezadoUrl ? "bg-slate-700 text-white" : "bg-slate-100 text-slate-400"}`}>
                <IconoMedia className="h-8 w-8" />
                <span className="text-[11px]">{encabezadoUrl ? (encabezado === "video" ? "Video" : "PDF") : encabezado === "imagen" ? "Foto" : encabezado === "video" ? "Video" : "PDF"}</span>
              </div>
            )
          ) : null}
          <div className="px-1.5 pb-1 pt-0.5">
            {encabezado === "texto" && encabezadoTexto ? <p className="mb-1 text-[14px] font-bold text-slate-900">{encabezadoTexto}</p> : null}
            <p className={`whitespace-pre-wrap break-words text-[14px] leading-snug text-slate-900 ${compacta ? "line-clamp-6" : ""}`}>
              {cuerpo ? <Formato texto={cuerpo} /> : <span className="text-slate-400">Tu mensaje va a aparecer acá…</span>}
            </p>
            {pie ? <p className="mt-1 text-[12px] text-slate-500">{pie}</p> : null}
            <p className="mt-0.5 text-right text-[10px] text-slate-400">10:24</p>
          </div>
          {botones.length ? (
            <div className="-mx-1.5 -mb-1.5 mt-1 divide-y divide-slate-100 border-t border-slate-100">
              {botones.slice(0, compacta ? 3 : 10).map((b, i) => {
                const Icono = b.tipo === "enlace" ? ExternalLink : b.tipo === "llamada" ? Phone : Reply;
                return (
                  <div key={i} className="flex items-center justify-center gap-1.5 py-2 text-[13px] font-medium text-[#0a84c1]">
                    <Icono className="h-3.5 w-3.5" /> {b.texto || "Botón"}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
