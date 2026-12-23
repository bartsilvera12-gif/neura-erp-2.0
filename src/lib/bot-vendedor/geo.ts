/**
 * Ciudad real de una ubicación de WhatsApp (bot vendedor). Solo servidor.
 *
 * WhatsApp manda solo coordenadas: el bot no sabe a qué ciudad corresponden, y la tarifa de envío va
 * por ciudad. Esto le pregunta a OpenStreetMap (Nominatim, sin clave) la ciudad y el barrio del punto,
 * para que el bot cobre el envío de donde de verdad está el cliente y no de la ciudad que dijo.
 * Se manda solo el par de coordenadas, nada más del cliente. Si el servicio no contesta, devuelve
 * null y el bot sigue con la ciudad que dijo el cliente.
 */

export type LugarUbicacion = { ciudad: string | null; barrio: string | null; departamento: string | null };

const cache = new Map<string, LugarUbicacion | null>();

/** "-25.34157,-57.57516" (o con espacios) → [lat, lon]; null si no son coordenadas válidas. */
export function leerCoordenadas(t: string): [number, number] | null {
  const m = t.match(/(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}

export async function lugarDeUbicacion(ubicacion: string): Promise<LugarUbicacion | null> {
  const c = leerCoordenadas(ubicacion);
  if (!c) return null;
  // ~100 m: el mismo punto (o casi) no se vuelve a preguntar.
  const clave = `${c[0].toFixed(3)},${c[1].toFixed(3)}`;
  if (cache.has(clave)) return cache.get(clave) ?? null;
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&addressdetails=1&accept-language=es&lat=${c[0]}&lon=${c[1]}`;
    const r = await fetch(url, { headers: { "User-Agent": "NeuraERP-bot-vendedor/1.0" }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error(`Nominatim ${r.status}`);
    const a = ((await r.json()) as { address?: Record<string, string> }).address ?? {};
    // OSM en Paraguay: "Distrito de Itauguá", "Departamento de Central" → "Itauguá", "Central".
    const limpio = (x?: string) => x?.replace(/^(Distrito|Departamento|Municipio) de /i, "").trim() || null;
    const ciudad = limpio(a.city ?? a.town ?? a.municipality ?? a.village ?? a.city_district);
    const lugar: LugarUbicacion = {
      ciudad,
      barrio: limpio(a.suburb ?? a.neighbourhood ?? a.quarter ?? (a.village !== ciudad ? a.village : undefined) ?? a.hamlet),
      departamento: limpio(a.state),
    };
    if (cache.size > 2000) cache.clear();
    cache.set(clave, lugar.ciudad ? lugar : null);
    return lugar.ciudad ? lugar : null;
  } catch (e) {
    console.error("[bot-vendedor] ubicación", (e as Error).message);
    return null;
  }
}

/** "Barrio X, San Lorenzo (Central)" para el bot y el pedido. */
export function textoLugar(l: LugarUbicacion): string {
  return [l.barrio, l.ciudad].filter(Boolean).join(", ") + (l.departamento ? ` (${l.departamento})` : "");
}

// ── Links de Google Maps ────────────────────────────────────────────────────
// Muchos clientes no mandan la ubicación de WhatsApp sino un link de Google Maps
// ("maps.app.goo.gl/…"). Se sigue el link hasta la URL larga y de ahí salen las coordenadas
// (@lat,lng · q=lat,lng · !3dlat!4dlng). Si solo trae una dirección (Google la arma con un Plus
// Code y la calle), se busca esa dirección en OpenStreetMap.
// Google Maps, Apple Maps (maps.apple.com / maps.apple/p/…) y Waze: todos terminan en una URL con lat,lng.
const LINK_MAPS = /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|(?:beta\.)?maps\.apple\.com|maps\.apple\/|(?:www\.)?waze\.com\/(?:[a-z-]+\/)?(?:ul|live-map))\S*/i;

export const linkDeMaps = (texto: string | null | undefined): string | null => texto?.match(LINK_MAPS)?.[0] ?? null;

function coordenadasDeUrl(u: string): string | null {
  const d = decodeURIComponent(u);
  const m =
    d.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/) ??
    d.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/) ??
    // q=, /search/, /place/, /dir/…: "-25.341909,+-57.575278" (el "+" es un espacio codificado).
    d.match(/(-?\d{1,2}\.\d{3,})\s*,[\s+]*(-?\d{1,3}\.\d{3,})/);
  return m ? `${m[1]},${m[2]}` : null;
}

/** El link de Maps → { ubicacion: "lat,lng", lugar } (null si no se pudo). Nunca tira. */
export async function ubicacionDeLinkMaps(link: string): Promise<{ ubicacion: string; lugar: LugarUbicacion | null } | null> {
  try {
    let url = link;
    for (let i = 0; i < 4; i++) {
      const directas = coordenadasDeUrl(url);
      if (directas) return { ubicacion: directas, lugar: await lugarDeUbicacion(directas) };
      if (new URL(url).searchParams.get("q")) break; // ya trae la dirección: no hace falta seguir
      const r = await fetch(url, { redirect: "manual", headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(6000) });
      const sig = r.headers.get("location");
      if (!sig) break;
      url = new URL(sig, url).toString();
      // Desde servidores de afuera Google a veces manda a la página de consentimiento: el destino va en "continue".
      const cont = new URL(url).hostname.startsWith("consent.") ? new URL(url).searchParams.get("continue") : null;
      if (cont) url = cont;
    }
    const directas = coordenadasDeUrl(url);
    if (directas) return { ubicacion: directas, lugar: await lugarDeUbicacion(directas) };
    // Solo dirección: "MC5F+9W7, Soldado Ovelar, Fernando de la Mora 110328".
    const q = new URL(url).searchParams.get("q");
    // El "+" del Plus Code llega como espacio al leer el parámetro ("MC5F 9W7, …").
    const direccion = q?.replace(/^[23456789CFGHJMPQRVWX]{2,8}[+ ][23456789CFGHJMPQRVWX]{2,3}\s*,?\s*/i, "").trim();
    if (!direccion) return null;
    const r = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&countrycodes=py&accept-language=es&q=${encodeURIComponent(direccion)}`,
      { headers: { "User-Agent": "NeuraERP-bot-vendedor/1.0" }, signal: AbortSignal.timeout(6000) },
    );
    const [x] = (await r.json()) as { lat: string; lon: string; address?: Record<string, string> }[];
    if (!x) return null;
    const ubicacion = `${Number(x.lat).toFixed(6)},${Number(x.lon).toFixed(6)}`;
    return { ubicacion, lugar: await lugarDeUbicacion(ubicacion) };
  } catch (e) {
    console.error("[bot-vendedor] link de Maps", (e as Error).message);
    return null;
  }
}

/** Coordenadas escritas en un texto ("-25.3377, -57.576"), dentro de Paraguay. */
export function coordenadasEnTexto(t: string | null | undefined): string | null {
  const m = (t ?? "").match(/(-2[0-8]\.\d{3,})\s*,\s*(-(?:5[4-9]|6[0-3])\.\d{2,})/);
  return m ? `${m[1]},${m[2]}` : null;
}
