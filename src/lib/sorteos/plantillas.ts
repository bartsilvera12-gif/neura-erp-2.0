/**
 * Plantillas de WhatsApp de un canal (receta 188), solo servidor: sincronizar desde Meta o YCloud,
 * crear una nueva (queda "en revisión" hasta que Meta la apruebe) y leerlas para la pantalla.
 * Necesita el ID de la cuenta de WhatsApp Business (waba_id) en las claves del canal; para crear
 * plantillas con foto/video/PDF por Meta, también el ID de la app (app_id).
 */
import { systemClient } from "@/lib/supabase/clients";
import { CHAT_BUCKET, secretosDelCanal } from "@/lib/conversaciones/servidor";
import { GRAPH } from "@/modules/conversaciones/conectores/reales";
import {
  numerosVariables, type BotonPlantilla, type EncabezadoPlantilla, type NuevaPlantilla, type PlantillaFila,
} from "@/modules/sorteos/campanas";

const YCLOUD = "https://api.ycloud.com/v2";
const TIEMPO = 25_000;

type Canal = { id: string; empresa_id: string; proveedor: string; identificador: string | null };
type Componente = Record<string, unknown>;
type PlantillaRemota = { externo_id: string | null; nombre: string; idioma: string; categoria: string | null; estado: string; motivo: string | null; componentes: Componente[] };

const texto = (c: Record<string, unknown>, k: string) => (typeof c[k] === "string" ? (c[k] as string).trim() : "");

export async function canalDePlantillas(empresaId: string, canalId: string): Promise<Canal> {
  const { data } = await systemClient().from("chat_canales").select("id, empresa_id, proveedor, identificador")
    .eq("id", canalId).eq("empresa_id", empresaId).maybeSingle();
  const c = data as Canal | null;
  if (!c) throw new Error("No existe ese canal");
  if (c.proveedor !== "meta" && c.proveedor !== "ycloud" && c.proveedor !== "simulador") {
    throw new Error("Las plantillas y campañas necesitan un canal de la API oficial (Meta o YCloud). Por QR no se pueden mandar.");
  }
  return c;
}

async function credenciales(c: Canal) {
  const s = await secretosDelCanal(c.id);
  const waba = texto(s, "waba_id");
  if (!waba) throw new Error("Falta el ID de la cuenta de WhatsApp Business en el canal (Omnicanal › Canales › editar)");
  if (c.proveedor === "meta") {
    const token = texto(s, "access_token");
    if (!token) throw new Error("Falta el token de Meta en el canal");
    return { waba, token, appId: texto(s, "app_id"), key: "" };
  }
  const key = texto(s, "api_key");
  if (!key) throw new Error("Falta la API key de YCloud en el canal");
  return { waba, token: "", appId: "", key };
}

function errorProveedor(j: Record<string, unknown>, status: number) {
  const e = (j.error ?? {}) as Record<string, unknown>;
  const usuario = [e.error_user_title, e.error_user_msg].filter((x) => typeof x === "string" && x).join(": ");
  return (usuario || String(e.message ?? j.message ?? `Error ${status} del proveedor`)).slice(0, 400);
}

async function pedir(url: string, init: RequestInit = {}) {
  const r = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIEMPO) });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new Error(errorProveedor(j, r.status));
  return j;
}

// ── Leer las plantillas del proveedor ────────────────────────────────────────
async function remotasMeta(waba: string, token: string): Promise<PlantillaRemota[]> {
  const out: PlantillaRemota[] = [];
  let url: string | null = `${GRAPH}/${encodeURIComponent(waba)}/message_templates?fields=id,name,language,status,category,components,rejected_reason&limit=100`;
  for (let i = 0; i < 30 && url; i++) {
    const j = await pedir(url, { headers: { Authorization: `Bearer ${token}` } });
    for (const t of (j.data as Record<string, unknown>[] | undefined) ?? []) {
      if (typeof t.name !== "string") continue;
      out.push({
        externo_id: typeof t.id === "string" ? t.id : null, nombre: t.name, idioma: String(t.language ?? "es"),
        categoria: typeof t.category === "string" ? t.category : null, estado: String(t.status ?? "PENDING").toUpperCase(),
        motivo: typeof t.rejected_reason === "string" && t.rejected_reason !== "NONE" ? t.rejected_reason : null,
        componentes: Array.isArray(t.components) ? (t.components as Componente[]) : [],
      });
    }
    const sig = (j.paging as { next?: string } | undefined)?.next;
    url = typeof sig === "string" && sig ? sig : null;
  }
  return out;
}

async function remotasYcloud(waba: string, key: string): Promise<PlantillaRemota[]> {
  const out: PlantillaRemota[] = [];
  for (let offset = 0, i = 0; i < 50; i++, offset += 100) {
    const qs = new URLSearchParams({ "filter.wabaId": waba, limit: "100", offset: String(offset) });
    const j = await pedir(`${YCLOUD}/whatsapp/templates?${qs}`, { headers: { "X-API-Key": key, Accept: "application/json" } });
    const filas = ((j.items ?? j.data ?? []) as Record<string, unknown>[]);
    for (const t of filas) {
      if (typeof t.name !== "string") continue;
      out.push({
        externo_id: typeof t.officialTemplateId === "string" ? t.officialTemplateId : null, nombre: t.name, idioma: String(t.language ?? "es"),
        categoria: typeof t.category === "string" ? t.category : null, estado: String(t.status ?? "PENDING").toUpperCase(),
        motivo: typeof t.reason === "string" ? t.reason : null,
        componentes: Array.isArray(t.components) ? (t.components as Componente[]) : [],
      });
    }
    if (filas.length < 100) break;
  }
  return out;
}

/** Lo que la pantalla necesita saber de los componentes de Meta. */
function resumen(componentes: Componente[]) {
  const de = (tipo: string) => componentes.find((c) => String(c.type ?? "").toUpperCase() === tipo);
  const header = de("HEADER");
  const formato = String(header?.format ?? "").toUpperCase();
  const encabezado: EncabezadoPlantilla = !header ? "ninguno" : formato === "TEXT" ? "texto" : formato === "IMAGE" ? "imagen" : formato === "VIDEO" ? "video" : formato === "DOCUMENT" ? "documento" : "ninguno";
  const cuerpo = typeof de("BODY")?.text === "string" ? String(de("BODY")!.text) : "";
  const botones: BotonPlantilla[] = (((de("BUTTONS")?.buttons ?? []) as Record<string, unknown>[])).map((b) => {
    const t = String(b.type ?? "").toUpperCase();
    return {
      tipo: t === "URL" ? "enlace" : t === "PHONE_NUMBER" ? "llamada" : "respuesta",
      texto: String(b.text ?? ""),
      valor: typeof b.url === "string" ? b.url : typeof b.phone_number === "string" ? b.phone_number : null,
    };
  });
  return {
    encabezado, cuerpo, variables: numerosVariables(cuerpo).length, botones,
    encabezado_texto: encabezado === "texto" && typeof header?.text === "string" ? String(header.text) : null,
    pie: typeof de("FOOTER")?.text === "string" ? String(de("FOOTER")!.text) : null,
  };
}

/** Trae todas las plantillas del proveedor y actualiza la copia local. Devuelve cuántas hay. */
export async function sincronizarPlantillas(empresaId: string, canalId: string): Promise<number> {
  const canal = await canalDePlantillas(empresaId, canalId);
  if (canal.proveedor === "simulador") return 0;
  const cr = await credenciales(canal);
  const remotas = canal.proveedor === "meta" ? await remotasMeta(cr.waba, cr.token) : await remotasYcloud(cr.waba, cr.key);
  const ahora = new Date().toISOString();
  const filas = remotas.map((t) => {
    const r = resumen(t.componentes);
    return {
      empresa_id: empresaId, canal_id: canal.id, nombre: t.nombre, idioma: t.idioma, categoria: t.categoria, estado: t.estado,
      motivo: t.motivo, externo_id: t.externo_id, componentes: t.componentes, cuerpo: r.cuerpo, variables: r.variables,
      encabezado: r.encabezado, botones: r.botones, sincronizado_at: ahora,
    };
  });
  const db = systemClient();
  for (let i = 0; i < filas.length; i += 200) {
    const { error } = await db.from("campana_plantillas").upsert(filas.slice(i, i + 200), { onConflict: "canal_id,nombre,idioma" });
    if (error) throw new Error("No se pudieron guardar las plantillas");
  }
  // Las que ya no están en el proveedor (se borraron allá) se sacan de la lista.
  const vigentes = new Set(filas.map((f) => `${f.nombre}|${f.idioma}`));
  const { data: locales } = await db.from("campana_plantillas").select("id, nombre, idioma").eq("canal_id", canal.id);
  const sobran = ((locales ?? []) as { id: string; nombre: string; idioma: string }[]).filter((l) => !vigentes.has(`${l.nombre}|${l.idioma}`)).map((l) => l.id);
  if (sobran.length) await db.from("campana_plantillas").delete().in("id", sobran);
  return filas.length;
}

/** Lista local para la pantalla (de los canales de la empresa). */
export async function listarPlantillas(empresaId: string): Promise<PlantillaFila[]> {
  const { data, error } = await systemClient().from("campana_plantillas")
    .select("id, canal_id, nombre, idioma, categoria, estado, motivo, componentes, sincronizado_at")
    .eq("empresa_id", empresaId).order("nombre");
  if (error) throw new Error("No se pudieron leer las plantillas");
  return ((data ?? []) as (Omit<PlantillaFila, "cuerpo" | "variables" | "encabezado" | "encabezado_texto" | "pie" | "botones"> & { componentes: Componente[] })[])
    .map(({ componentes, ...p }) => ({ ...p, ...resumen(componentes ?? []) }));
}

// ── Crear ────────────────────────────────────────────────────────────────────
async function subirEjemploMeta(appId: string, token: string, path: string): Promise<string> {
  if (!appId) throw new Error("Para una plantilla con foto, video o PDF falta el ID de la app de Meta en el canal (Omnicanal › Canales › editar)");
  const { data, error } = await systemClient().storage.from(CHAT_BUCKET).download(path);
  if (error || !data) throw new Error("No se encontró el archivo del encabezado: subilo de nuevo");
  const bytes = new Uint8Array(await data.arrayBuffer());
  const mime = data.type || "application/octet-stream";
  const ini = await pedir(`${GRAPH}/${encodeURIComponent(appId)}/uploads?file_length=${bytes.byteLength}&file_type=${encodeURIComponent(mime)}`, {
    method: "POST", headers: { Authorization: `Bearer ${token}` },
  });
  if (typeof ini.id !== "string") throw new Error("Meta no aceptó el archivo del encabezado");
  const sub = await pedir(`${GRAPH}/${ini.id}`, { method: "POST", headers: { Authorization: `OAuth ${token}`, file_offset: "0" }, body: Buffer.from(bytes) });
  if (typeof sub.h !== "string") throw new Error("Meta no devolvió el archivo del encabezado");
  return sub.h;
}

function componentes(p: NuevaPlantilla, handle: string | null): Componente[] {
  const out: Componente[] = [];
  if (p.encabezado === "texto" && p.encabezado_texto) out.push({ type: "HEADER", format: "TEXT", text: p.encabezado_texto });
  if (handle) out.push({ type: "HEADER", format: p.encabezado === "imagen" ? "IMAGE" : p.encabezado === "video" ? "VIDEO" : "DOCUMENT", example: { header_handle: [handle] } });
  const n = numerosVariables(p.cuerpo).length;
  out.push({ type: "BODY", text: p.cuerpo, ...(n ? { example: { body_text: [p.ejemplos.slice(0, n)] } } : {}) });
  if (p.pie?.trim()) out.push({ type: "FOOTER", text: p.pie.trim() });
  if (p.botones.length) {
    out.push({
      type: "BUTTONS",
      buttons: p.botones.map((b) => b.tipo === "respuesta" ? { type: "QUICK_REPLY", text: b.texto }
        : b.tipo === "enlace" ? { type: "URL", text: b.texto, url: b.valor }
        : { type: "PHONE_NUMBER", text: b.texto, phone_number: (b.valor ?? "").replace(/\s/g, "") }),
    });
  }
  return out;
}

/** Manda la plantilla a revisión de Meta y la guarda como "en revisión". */
export async function crearPlantilla(empresaId: string, p: NuevaPlantilla): Promise<void> {
  const canal = await canalDePlantillas(empresaId, p.canal_id);
  const conMedia = ["imagen", "video", "documento"].includes(p.encabezado);
  let externo: string | null = null;
  let estado = "PENDING";
  let comps: Componente[];
  if (canal.proveedor === "simulador") {
    comps = componentes(p, conMedia ? "ejemplo" : null);
    estado = "APPROVED";
  } else {
    const cr = await credenciales(canal);
    if (canal.proveedor === "meta") {
      if (conMedia && p.encabezado_path && !p.encabezado_path.startsWith(`${empresaId}/`)) throw new Error("Archivo inválido");
      const handle = conMedia ? await subirEjemploMeta(cr.appId, cr.token, p.encabezado_path!) : null;
      comps = componentes(p, handle);
      const j = await pedir(`${GRAPH}/${encodeURIComponent(cr.waba)}/message_templates`, {
        method: "POST", headers: { Authorization: `Bearer ${cr.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: p.nombre, language: p.idioma, category: p.categoria, components: comps }),
      });
      externo = typeof j.id === "string" ? j.id : null;
      estado = typeof j.status === "string" ? j.status.toUpperCase() : "PENDING";
    } else {
      if (conMedia) throw new Error("Con YCloud, las plantillas con foto, video o PDF se crean en el panel de YCloud; después tocá Sincronizar");
      comps = componentes(p, null);
      const j = await pedir(`${YCLOUD}/whatsapp/templates`, {
        method: "POST", headers: { "X-API-Key": cr.key, "Content-Type": "application/json" },
        body: JSON.stringify({ wabaId: cr.waba, name: p.nombre, language: p.idioma, category: p.categoria, components: comps }),
      });
      estado = typeof j.status === "string" ? j.status.toUpperCase() : "PENDING";
    }
  }
  const r = resumen(comps);
  const { error } = await systemClient().from("campana_plantillas").upsert({
    empresa_id: empresaId, canal_id: canal.id, nombre: p.nombre, idioma: p.idioma, categoria: p.categoria, estado, motivo: null,
    externo_id: externo, componentes: comps, cuerpo: r.cuerpo, variables: r.variables, encabezado: r.encabezado, botones: r.botones,
    sincronizado_at: new Date().toISOString(),
  }, { onConflict: "canal_id,nombre,idioma" });
  if (error) throw new Error("La plantilla se mandó a Meta pero no se pudo guardar: tocá Sincronizar");
}
