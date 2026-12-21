/**
 * Hoja de etiquetas con el código de barras de un producto (botón "Imprimir" del formulario de
 * producto). Code 128 en SVG (sin dependencias, el mismo del pedido de mostrador): lo lee cualquier
 * lector, también los EAN-13 propios del local (2…).
 *
 * Cada etiqueta mide 50 × 30 mm (la más común en impresoras de etiquetas); en una impresora común
 * salen en grilla sobre A4 y se recortan.
 */
import { svgCode128 } from "@/modules/pedidos-mostrador/code128";

export type DatosEtiqueta = { nombre: string; codigo: string; precio?: number | null };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** Error legible si el código no se puede imprimir (solo ASCII 32–126). */
export function problemaCodigo(codigo: string): string | null {
  const c = codigo.trim();
  if (!c) return "Cargá o generá un código de barras primero.";
  if (c.length > 48) return "El código es demasiado largo para una etiqueta.";
  if (!/^[\x20-\x7e]+$/.test(c)) return "El código tiene letras con tilde, ñ u otros caracteres que no van en un código de barras.";
  return null;
}

export function hojaEtiquetas(d: DatosEtiqueta, cantidad: number): string {
  const codigo = d.codigo.trim();
  const svg = svgCode128(codigo, { alto: 40 });
  const precio = d.precio && d.precio > 0 ? `Gs. ${Math.round(d.precio).toLocaleString("es-PY")}` : "";
  const una = `<div class="et">
  <div class="nom">${esc(d.nombre.trim() || "Producto")}</div>
  <div class="bar">${svg}</div>
  <div class="pie"><span class="cod">${esc(codigo)}</span>${precio ? `<span class="pre">${esc(precio)}</span>` : ""}</div>
</div>`;
  const n = Math.max(1, Math.min(500, Math.floor(cantidad) || 1));
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Código de barras · ${esc(d.nombre)}</title>
<style>
  @page { margin: 6mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000; }
  .hoja { display: flex; flex-wrap: wrap; gap: 2mm; }
  .et { width: 50mm; height: 30mm; padding: 1.5mm 2.5mm; border: 0.2mm dashed #bbb; display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; break-inside: avoid; page-break-inside: avoid; }
  .nom { font-size: 8pt; font-weight: bold; line-height: 1.15; max-height: 2.3em; overflow: hidden; }
  .bar { flex: 1; display: flex; align-items: center; min-height: 0; }
  .bar svg { width: 100%; height: 100% !important; max-height: 14mm; aspect-ratio: auto !important; }
  .pie { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; font-size: 7.5pt; }
  .cod { letter-spacing: 0.3pt; }
  .pre { font-weight: bold; font-size: 9pt; }
  @media print { .et { border-color: transparent; } }
</style></head><body><div class="hoja">${una.repeat(n)}</div>
<script>window.addEventListener("load", function () { setTimeout(function () { window.focus(); window.print(); }, 150); });</script>
</body></html>`;
}
