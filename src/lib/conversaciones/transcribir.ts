/**
 * Audios de WhatsApp a texto (para que el bot los entienda y la bandeja los muestre). Solo servidor.
 * Usa la API de transcripción compatible con OpenAI de:
 *   - Groq (GROQ_API_KEY), modelo whisper-large-v3-turbo — rápida y barata; o
 *   - OpenAI (OPENAI_API_KEY), modelo whisper-1.
 * TRANSCRIPCION_MODELO cambia el modelo. Sin clave, no transcribe (devuelve null) y todo sigue como antes.
 */
const MAX_BYTES = 24 * 1024 * 1024; // límite de las APIs (25 MB)

function proveedor(): { url: string; clave: string; modelo: string } | null {
  const groq = process.env.GROQ_API_KEY?.trim();
  if (groq) return { url: "https://api.groq.com/openai/v1/audio/transcriptions", clave: groq, modelo: process.env.TRANSCRIPCION_MODELO?.trim() || "whisper-large-v3-turbo" };
  const openai = process.env.OPENAI_API_KEY?.trim();
  if (openai) return { url: "https://api.openai.com/v1/audio/transcriptions", clave: openai, modelo: process.env.TRANSCRIPCION_MODELO?.trim() || "whisper-1" };
  return null;
}

export function transcripcionConfigurada(): boolean {
  return !!proveedor();
}

const EXTENSION: Record<string, string> = {
  "audio/ogg": "ogg", "audio/opus": "ogg", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a", "audio/m4a": "m4a",
  "audio/x-m4a": "m4a", "audio/aac": "m4a", "audio/wav": "wav", "audio/x-wav": "wav", "audio/webm": "webm", "audio/amr": "amr",
};

/** El texto del audio, o null si no hay clave, es muy grande o la API falló. Nunca tira. */
export async function transcribirAudio(datos: Buffer, mime: string): Promise<string | null> {
  const p = proveedor();
  if (!p || !datos.length || datos.length > MAX_BYTES) return null;
  const tipo = mime.split(";")[0].trim().toLowerCase();
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(datos)], { type: tipo || "audio/ogg" }), `audio.${EXTENSION[tipo] ?? "ogg"}`);
  form.append("model", p.modelo);
  form.append("language", "es");
  form.append("response_format", "json");
  try {
    const r = await fetch(p.url, { method: "POST", headers: { Authorization: `Bearer ${p.clave}` }, body: form, signal: AbortSignal.timeout(60_000) });
    if (!r.ok) {
      console.error("[transcribir]", r.status, (await r.text().catch(() => "")).slice(0, 200));
      return null;
    }
    const j = (await r.json()) as { text?: string };
    const t = (j.text ?? "").replace(/\s+/g, " ").trim();
    return t.length ? t.slice(0, 2000) : null;
  } catch (e) {
    console.error("[transcribir]", (e as Error).message);
    return null;
  }
}

/** Prefijo con el que se guarda la transcripción en el contenido del mensaje de audio. */
export const PREFIJO_TRANSCRIPCION = "🎤 ";
