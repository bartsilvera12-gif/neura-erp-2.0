/**
 * Envío de campañas (receta 188), solo servidor. Cada campaña "enviando" tiene a lo sumo un ciclo
 * por proceso que toma tandas de la cola (campana_tomar_lote, con skip locked: si hubiera dos
 * servidores no mandan dos veces al mismo) y manda la plantilla a cada persona respetando el ritmo.
 *
 * Si el servidor se reinicia a mitad de camino, la campaña sigue "enviando": la retoma el primero que
 * abra Campañas (reanudarCampanas) y lo que había quedado a medio mandar vuelve a la cola a los 5 min.
 */
import { systemClient } from "@/lib/supabase/clients";
import { firmarAdjuntosChat } from "@/lib/conversaciones/servidor";
import { conectorPara, type DestinoChat, type PlantillaSaliente } from "@/modules/conversaciones/conectores";
import { CONTEOS_VACIOS, completarTexto, type CampanaFila, type Conteos, type EncabezadoPlantilla } from "@/modules/sorteos/campanas";

type Campana = {
  id: string; empresa_id: string; estado: string; canal_id: string | null; plantilla_id: string | null;
  plantilla_nombre: string | null; idioma: string | null; variables: string[]; encabezado_url: string | null;
  encabezado_path: string | null; ritmo: number;
};
type Destinatario = { id: number; telefono: string; nombre: string | null; datos: Record<string, unknown> | null };

const g = globalThis as unknown as { __campanasEnCurso?: Set<string> };
const enCurso = (g.__campanasEnCurso ??= new Set<string>());
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Errores del proveedor que no se arreglan reintentando con otra persona: se pausa la campaña. */
const FATAL = /token|clave del proveedor|access token|template.*(not exist|does not exist|paused|disabled)|plantilla|132001|132015|132016|invalid oauth|waba/i;

export async function prepararEnvio(c: Campana) {
  const db = systemClient();
  const [{ data: canal }, { data: pl }] = await Promise.all([
    db.from("chat_canales").select("id, tipo, proveedor, identificador, activo").eq("id", c.canal_id ?? "").maybeSingle(),
    db.from("campana_plantillas").select("nombre, idioma, cuerpo, encabezado, estado").eq("id", c.plantilla_id ?? "").maybeSingle(),
  ]);
  if (!canal) throw new Error("El canal de la campaña ya no existe");
  if (!pl) throw new Error("La plantilla de la campaña ya no existe");
  const p = pl as { nombre: string; idioma: string; cuerpo: string | null; encabezado: EncabezadoPlantilla; estado: string };
  if (p.estado !== "APPROVED") throw new Error("La plantilla todavía no está aprobada por Meta");
  let link = c.encabezado_url;
  if (c.encabezado_path) link = (await firmarAdjuntosChat(c.empresa_id, [c.encabezado_path], 60 * 60 * 24 * 7)).get(c.encabezado_path) ?? null;
  const conMedia = p.encabezado === "imagen" || p.encabezado === "video" || p.encabezado === "documento";
  if (conMedia && !link) throw new Error("La plantilla lleva foto, video o PDF en el encabezado: subilo en la campaña");
  const ch = canal as DestinoChat["canal"] & { activo: boolean };
  return {
    canal: { id: ch.id, tipo: ch.tipo, proveedor: ch.proveedor, identificador: ch.identificador },
    plantilla: p,
    encabezado: conMedia && link ? { tipo: p.encabezado as "imagen" | "video" | "documento", link, nombre: c.encabezado_path?.split("/").pop() ?? null } : null,
  };
}

export function plantillaPara(c: Pick<Campana, "variables">, prep: Awaited<ReturnType<typeof prepararEnvio>>, d: Omit<Destinatario, "id">): PlantillaSaliente {
  const variables = (c.variables ?? []).map((v) => completarTexto(v, d, "cliente").slice(0, 1000) || "-");
  return { id: prep.plantilla.nombre, idioma: prep.plantilla.idioma, variables, texto: prep.plantilla.cuerpo ?? "", encabezado: prep.encabezado };
}

async function ciclo(id: string) {
  const db = systemClient();
  try {
    const { data } = await db.from("campanas").select("*").eq("id", id).maybeSingle();
    const c = data as Campana | null;
    if (!c || c.estado !== "enviando") return;
    let prep: Awaited<ReturnType<typeof prepararEnvio>>;
    try {
      prep = await prepararEnvio(c);
    } catch (e) {
      await db.from("campanas").update({ estado: "pausada", ultimo_error: (e as Error).message }).eq("id", id);
      return;
    }
    const conector = conectorPara(prep.canal.proveedor);
    const ritmo = Math.max(1, Math.min(c.ritmo || 20, 80));
    for (;;) {
      const inicio = Date.now();
      const { data: lote, error } = await db.rpc("campana_tomar_lote", { p_campana: id, p_n: ritmo });
      if (error) throw new Error(error.message);
      const filas = (lote ?? []) as Destinatario[];
      if (!filas.length) break;
      let fatal: string | null = null;
      await Promise.all(filas.map(async (d) => {
        try {
          const r = await conector.enviarPlantilla({ canal: prep.canal, telefono: d.telefono, externoContacto: null }, plantillaPara(c, prep, d));
          await db.from("campana_destinatarios").update({ estado: "enviado", externo_id: r.externo_id, enviado_at: new Date().toISOString(), error: null }).eq("id", d.id);
        } catch (e) {
          const msg = ((e as Error).message || "No se pudo enviar").slice(0, 300);
          if (FATAL.test(msg)) {
            fatal = msg;
            await db.from("campana_destinatarios").update({ estado: "pendiente", tomado_at: null }).eq("id", d.id);
          } else {
            await db.from("campana_destinatarios").update({ estado: "fallido", error: msg, enviado_at: new Date().toISOString() }).eq("id", d.id);
          }
        }
      }));
      if (fatal) {
        await db.from("campanas").update({ estado: "pausada", ultimo_error: fatal }).eq("id", id).eq("estado", "enviando");
        return;
      }
      // ¿La pausaron o cancelaron mientras mandaba?
      const { data: est } = await db.from("campanas").select("estado").eq("id", id).maybeSingle();
      if ((est as { estado: string } | null)?.estado !== "enviando") return;
      const resto = 1000 - (Date.now() - inicio);
      if (resto > 0) await esperar(resto);
    }
    // Sin pendientes: terminada (si no queda nada "enviando" de otro proceso).
    const { count } = await db.from("campana_destinatarios").select("id", { count: "exact", head: true }).eq("campana_id", id).in("estado", ["pendiente", "enviando"]);
    if (!count) await db.from("campanas").update({ estado: "terminada", terminada_at: new Date().toISOString() }).eq("id", id).eq("estado", "enviando");
  } catch (e) {
    console.error("[campanas] ciclo", id, (e as Error).message);
    await db.from("campanas").update({ ultimo_error: (e as Error).message.slice(0, 300) }).eq("id", id);
  } finally {
    enCurso.delete(id);
  }
}

/** Arranca (en segundo plano) el envío de una campaña si no se está mandando ya en este servidor. */
export function arrancarCampana(id: string) {
  if (enCurso.has(id)) return;
  enCurso.add(id);
  void ciclo(id);
}

/** Retoma las campañas "enviando" de la empresa que no tienen ciclo en este servidor. */
export async function reanudarCampanas(empresaId: string) {
  const { data } = await systemClient().from("campanas").select("id").eq("empresa_id", empresaId).eq("estado", "enviando");
  for (const c of (data ?? []) as { id: string }[]) arrancarCampana(c.id);
}

/** Webhook: estado de entrega de un mensaje de campaña (nunca vuelve atrás). */
export async function anotarEstadoCampana(externoId: string, estado: string, error?: string | null) {
  const ANTES: Record<string, string[]> = {
    entregado: ["enviando", "enviado"], leido: ["enviando", "enviado", "entregado"], fallido: ["enviando", "enviado", "entregado"],
  };
  if (!ANTES[estado]) return;
  await systemClient().from("campana_destinatarios").update({ estado, ...(estado === "fallido" ? { error: error ?? "El proveedor no pudo entregarlo" } : {}) })
    .eq("externo_id", externoId).in("estado", ANTES[estado]);
}

/** Las campañas con cuántos hay en cada estado. */
export async function conConteos(empresaId: string, filas: Omit<CampanaFila, "conteos">[]): Promise<CampanaFila[]> {
  if (!filas.length) return [];
  const { data } = await systemClient().rpc("campana_conteos", { p_empresa: empresaId, p_campanas: filas.map((f) => f.id) });
  const m = (data ?? {}) as Record<string, Conteos>;
  return filas.map((f) => ({ ...f, conteos: { ...CONTEOS_VACIOS, ...(m[f.id] ?? {}) } }));
}
