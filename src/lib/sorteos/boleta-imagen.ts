/**
 * Imagen de la BOLETA que recibe el comprador por WhatsApp al confirmarse su compra (1080×1350, el
 * formato vertical que WhatsApp muestra entero). Solo servidor: SVG → JPEG con sharp.
 *
 *   ┌───────────────────────────┐
 *   │  foto del sorteo + marca  │  nombre del negocio y del sorteo
 *   ├───────────────────────────┤
 *   │  ✓ COMPRA CONFIRMADA      │  comprador, nº de compra
 *   │  [ 0012 ] [ 0345 ] …      │  sus números en fichas (los que no entran: "+N más")
 *   ├ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ┤  corte de ticket
 *   │  fecha del sorteo    [QR] │  el QR abre su compra (/t/<token>)
 *   └───────────────────────────┘
 *
 * Texto con la fuente DejaVu Sans (la instala el Dockerfile); en otra máquina cae a la sans del
 * sistema. Sin cédula ni teléfono: la imagen se reenvía.
 */
import sharp from "sharp";
import QRCode from "qrcode";

export type DatosBoleta = {
  empresa: string;
  sorteo: string;
  color: string;                 // color de la marca (#rrggbb)
  imagen?: Buffer | null;        // foto del sorteo (cualquier formato que lea sharp)
  comprador: string;
  compra: number;                // nº de compra
  numeros: string[];             // ya formateados (con ceros)
  fechaSorteo?: string | null;   // ISO
  monto?: number | null;
  link?: string | null;          // /t/<token>: va en el QR
};

const W = 1080;
const H = 1350;
const ALTO_FOTO = 430;
const FUENTE = "DejaVu Sans, Arial, Helvetica, sans-serif";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Recorta a `max` caracteres con "…" (el SVG no corta solo). */
const corto = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

function rgb(hex: string): [number, number, number] {
  const h = /^#?([0-9a-f]{6})$/i.exec(hex.trim())?.[1] ?? "3f8e91";
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}
/** Mezcla el color con blanco (peso > 0) o negro (peso < 0). */
function tono(hex: string, peso: number): string {
  const [r, g, b] = rgb(hex);
  const dest = peso >= 0 ? 255 : 0;
  const p = Math.abs(peso);
  return `rgb(${[r, g, b].map((c) => Math.round(c + (dest - c) * p)).join(",")})`;
}

/** "Jueves 24/12 · 19:00 h" (hora de Paraguay). */
function fechaLarga(iso: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("es-PY", {
    timeZone: "America/Asuncion", weekday: "long", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  const dia = p.weekday ? p.weekday[0].toUpperCase() + p.weekday.slice(1) : "";
  return `${dia} ${p.day}/${p.month} · ${p.hour}:${p.minute} h`;
}
const gs = (n: number) => `₲ ${Math.round(n).toLocaleString("es-PY")}`;

/** Fichas de números: columnas y tamaño según cuántos son; los que no entran van como "+N más". */
function fichas(numeros: string[], x0: number, y0: number, ancho: number, altoMax: number, color: string): string {
  const n = numeros.length;
  const cols = n <= 3 ? n : n <= 8 ? 4 : n <= 20 ? 5 : 6;
  const largo = Math.max(...numeros.map((x) => x.length), 1);
  const gap = n <= 3 ? 28 : 16;
  const fw = n <= 3 ? Math.min((ancho - gap * (cols - 1)) / cols, 300) : (ancho - gap * (cols - 1)) / cols;
  const fh = n <= 3 ? 190 : n <= 8 ? 104 : n <= 20 ? 84 : 66;
  // Pocos números: grandes y centrados en el espacio libre.
  if (n <= 3) {
    x0 += (ancho - (fw * cols + gap * (cols - 1))) / 2;
    y0 += Math.max(0, (altoMax - fh) / 2 - 20);
  }
  const filasMax = Math.max(1, Math.floor((altoMax + gap) / (fh + gap)));
  const caben = cols * filasMax;
  const visibles = n > caben ? numeros.slice(0, caben - 1) : numeros;
  const resto = n - visibles.length;
  const fs = Math.min(fh * (n <= 3 ? 0.55 : 0.5), (fw / Math.max(largo, 2)) * 1.45);
  const celdas = [...visibles.map((t) => ({ t, mas: false })), ...(resto > 0 ? [{ t: `+${resto.toLocaleString("es-PY")} más`, mas: true }] : [])];
  return celdas.map((c, i) => {
    const x = x0 + (i % cols) * (fw + gap);
    const y = y0 + Math.floor(i / cols) * (fh + gap);
    return c.mas
      ? `<rect x="${x}" y="${y}" width="${fw}" height="${fh}" rx="18" fill="#f1f5f9"/>
         <text x="${x + fw / 2}" y="${y + fh / 2}" dy="0.35em" text-anchor="middle" font-family="${FUENTE}" font-size="${Math.min(fs, 30, (fw - 20) / (c.t.length * 0.62))}" font-weight="700" fill="#475569">${esc(c.t)}</text>`
      : `<rect x="${x}" y="${y}" width="${fw}" height="${fh}" rx="18" fill="${tono(color, 0.88)}" stroke="${tono(color, 0.55)}" stroke-width="2"/>
         <text x="${x + fw / 2}" y="${y + fh / 2}" dy="0.35em" text-anchor="middle" font-family="${FUENTE}" font-size="${fs}" font-weight="800" letter-spacing="2" fill="${tono(color, -0.45)}">${esc(c.t)}</text>`;
  }).join("");
}

export async function generarBoleta(d: DatosBoleta): Promise<Buffer> {
  const color = d.color;
  const oscuro = tono(color, -0.55);

  // Foto del sorteo recortada al encabezado; sin foto, un degradé del color de la marca.
  let foto = "";
  if (d.imagen) {
    try {
      const jpg = await sharp(d.imagen).rotate().resize(W, ALTO_FOTO, { fit: "cover", position: "attention" }).jpeg({ quality: 85 }).toBuffer();
      foto = `<image href="data:image/jpeg;base64,${jpg.toString("base64")}" x="0" y="0" width="${W}" height="${ALTO_FOTO}" preserveAspectRatio="xMidYMid slice"/>`;
    } catch { /* imagen ilegible: queda el degradé */ }
  }

  const qr = d.link ? await QRCode.toDataURL(d.link, { margin: 1, width: 360, color: { dark: "#0f172a", light: "#ffffff" } }) : null;

  // Tarjeta del ticket.
  const cx = 60, cy = ALTO_FOTO - 70, cw = W - 120, ch = H - cy - 50;
  const corteY = H - 300;
  const nums = d.numeros.length ? d.numeros : ["—"];

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="fondo" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${tono(color, 0.1)}"/><stop offset="1" stop-color="${oscuro}"/>
    </linearGradient>
    <linearGradient id="velo" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#000" stop-opacity="0.05"/><stop offset="0.55" stop-color="${oscuro}" stop-opacity="0.55"/><stop offset="1" stop-color="${oscuro}" stop-opacity="0.95"/>
    </linearGradient>
    <filter id="sombra" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="14" stdDeviation="22" flood-color="#0f172a" flood-opacity="0.28"/></filter>
  </defs>

  <rect width="${W}" height="${H}" fill="url(#fondo)"/>
  ${foto}
  ${foto ? `<rect width="${W}" height="${ALTO_FOTO}" fill="url(#velo)"/>` : ""}

  <text x="${W / 2}" y="78" text-anchor="middle" font-family="${FUENTE}" font-size="30" font-weight="700" letter-spacing="6" fill="#ffffff" fill-opacity="0.9">${esc(corto(d.empresa.toUpperCase(), 40))}</text>
  <text x="${W / 2}" y="${ALTO_FOTO - 118}" text-anchor="middle" font-family="${FUENTE}" font-size="${d.sorteo.length > 28 ? 46 : 58}" font-weight="800" fill="#ffffff">${esc(corto(d.sorteo, 40))}</text>

  <g filter="url(#sombra)">
    <rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" rx="40" fill="#ffffff"/>
  </g>
  <!-- muescas del corte -->
  <circle cx="${cx}" cy="${corteY}" r="26" fill="${oscuro}"/>
  <circle cx="${cx + cw}" cy="${corteY}" r="26" fill="${oscuro}"/>
  <line x1="${cx + 44}" y1="${corteY}" x2="${cx + cw - 44}" y2="${corteY}" stroke="#cbd5e1" stroke-width="4" stroke-dasharray="14 12"/>

  <!-- sello -->
  <rect x="${W / 2 - 240}" y="${cy + 40}" width="480" height="64" rx="32" fill="#dcfce7"/>
  <circle cx="${W / 2 - 196}" cy="${cy + 72}" r="20" fill="#16a34a"/>
  <path d="M ${W / 2 - 206} ${cy + 72} l 7 8 l 14 -16" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="${W / 2 - 160}" y="${cy + 72}" dy="0.35em" font-family="${FUENTE}" font-size="28" font-weight="800" letter-spacing="2" fill="#166534">COMPRA CONFIRMADA</text>

  <text x="${W / 2}" y="${cy + 168}" text-anchor="middle" font-family="${FUENTE}" font-size="44" font-weight="800" fill="#0f172a">${esc(corto(d.comprador, 30))}</text>
  <text x="${W / 2}" y="${cy + 214}" text-anchor="middle" font-family="${FUENTE}" font-size="26" fill="#64748b">Compra N° ${d.compra}${d.monto ? ` · ${gs(d.monto)}` : ""} · ${nums.length.toLocaleString("es-PY")} ${nums.length === 1 ? "número" : "números"}</text>

  <text x="${cx + 60}" y="${cy + 280}" font-family="${FUENTE}" font-size="22" font-weight="700" letter-spacing="4" fill="#94a3b8">${nums.length === 1 ? "TU NÚMERO" : "TUS NÚMEROS"}</text>
  ${fichas(nums, cx + 60, cy + 304, cw - 120, corteY - (cy + 304) - 40, color)}

  <!-- pie -->
  <text x="${cx + 60}" y="${corteY + 78}" font-family="${FUENTE}" font-size="22" font-weight="700" letter-spacing="4" fill="#94a3b8">SORTEO</text>
  <text x="${cx + 60}" y="${corteY + 124}" font-family="${FUENTE}" font-size="32" font-weight="700" fill="#0f172a">${esc(d.fechaSorteo ? fechaLarga(d.fechaSorteo) : "Fecha a confirmar")}</text>
  <text x="${cx + 60}" y="${corteY + 186}" font-family="${FUENTE}" font-size="34" font-weight="800" fill="${tono(color, -0.2)}">¡Mucha suerte!</text>
  ${qr ? `<rect x="${cx + cw - 250}" y="${corteY + 34}" width="190" height="190" rx="20" fill="#ffffff" stroke="#e2e8f0" stroke-width="2"/>
  <image href="${qr}" x="${cx + cw - 240}" y="${corteY + 44}" width="170" height="170"/>
  <text x="${cx + cw - 155}" y="${corteY + 238}" text-anchor="middle" font-family="${FUENTE}" font-size="18" fill="#94a3b8">Tu compra</text>` : ""}
</svg>`;

  return sharp(Buffer.from(svg)).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer();
}
