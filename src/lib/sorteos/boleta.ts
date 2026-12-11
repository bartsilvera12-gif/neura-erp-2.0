/**
 * Boleta en imagen de una compra confirmada (receta 123 + boleta-imagen.ts). Solo servidor.
 *
 *   boletaDeOrden(empresa, orden, base)  → JPEG listo (lo usa la descarga desde el ERP)
 *   enviarBoletaChat(conv, orden, base, pie) → la sube al chat y la manda por WhatsApp con `pie` como
 *        texto. Devuelve false si no pudo (el que llama manda el texto solo, como antes).
 */
import { systemClient } from "@/lib/supabase/clients";
import { clienteConfig } from "@/cliente.config";
import { firmarAdjuntosChat, pathAdjuntoChat, subirAdjuntoChat } from "@/lib/conversaciones/servidor";
import { conectorPara, type DestinoChat } from "@/modules/conversaciones/conectores";
import { generarBoleta } from "@/lib/sorteos/boleta-imagen";

const db = () => systemClient();

/** WhatsApp corta el pie de una imagen en 1024 caracteres. */
const PIE_MAX = 1000;

type Orden = {
  id: string; numero: number; token: string; sorteo: string; sorteo_id: string; estado: string;
  monto: number; comprador_nombre: string; numeros: string[];
};

async function bajarImagen(url: string | null): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const b = Buffer.from(await r.arrayBuffer());
    return b.length > 0 && b.length < 15 * 1024 * 1024 ? b : null;
  } catch {
    return null;
  }
}

export async function boletaDeOrden(empresaId: string, ordenId: string, base: string): Promise<{ datos: Buffer; nombre: string } | null> {
  const { data } = await db().rpc("sorteo_orden_json", { p_orden: ordenId });
  const o = data as Orden | null;
  if (!o || o.estado !== "confirmada") return null;
  const { data: s } = await db().from("sorteos").select("imagen_url, fecha_sorteo, empresa_id").eq("id", o.sorteo_id).maybeSingle();
  const sorteo = s as { imagen_url: string | null; fecha_sorteo: string | null; empresa_id: string } | null;
  if (!sorteo || sorteo.empresa_id !== empresaId) return null;
  const datos = await generarBoleta({
    empresa: clienteConfig.nombre,
    sorteo: o.sorteo,
    color: clienteConfig.color,
    imagen: await bajarImagen(sorteo.imagen_url),
    comprador: o.comprador_nombre,
    compra: o.numero,
    numeros: o.numeros ?? [],
    fechaSorteo: sorteo.fecha_sorteo,
    monto: Number(o.monto) || null,
    link: base ? `${base}/t/${o.token}` : null,
  });
  return { datos, nombre: `boleta-${o.numero}.jpg` };
}

type ConvChat = {
  id: string;
  empresa_id: string;
  canal: { id: string; tipo: string; proveedor: string; identificador: string | null } | null;
  contacto: { telefono: string | null; externo_id: string | null } | null;
};

export async function enviarBoletaChat(conv: ConvChat, ordenId: string, base: string, pie: string): Promise<boolean> {
  if (!conv.canal) return false;
  let boleta: Awaited<ReturnType<typeof boletaDeOrden>>;
  try {
    boleta = await boletaDeOrden(conv.empresa_id, ordenId, base);
  } catch (e) {
    console.error("[sorteos/boleta] generar", (e as Error).message);
    return false;
  }
  if (!boleta) return false;

  const path = pathAdjuntoChat(conv.empresa_id, conv.id, boleta.nombre);
  const { error: errSubir } = await subirAdjuntoChat(path, boleta.datos, "image/jpeg");
  if (errSubir) {
    console.error("[sorteos/boleta] subir", errSubir);
    return false;
  }
  // Pie largo (muchos números): la imagen sale sola y el texto va aparte.
  const caption = pie.length <= PIE_MAX ? pie : null;
  const { data, error } = await db()
    .from("chat_mensajes")
    .insert({
      empresa_id: conv.empresa_id, conversacion_id: conv.id, from_me: true, tipo: "imagen", contenido: caption,
      media_path: path, media_mime: "image/jpeg", media_nombre: boleta.nombre, media_size: boleta.datos.length, estado_entrega: "pendiente",
    })
    .select("id")
    .single();
  if (error || !data) return false;

  const destino: DestinoChat = {
    canal: { id: conv.canal.id, tipo: conv.canal.tipo, proveedor: conv.canal.proveedor, identificador: conv.canal.identificador },
    telefono: conv.contacto?.telefono ?? null,
    externoContacto: conv.contacto?.externo_id ?? null,
  };
  let estado = "enviado";
  let externo: string | null = null;
  let fallo: string | null = null;
  try {
    externo = (await conectorPara(conv.canal.proveedor).enviarMedia(destino, {
      tipo: "imagen", mime: "image/jpeg", nombre: boleta.nombre, caption,
      url: async () => (await firmarAdjuntosChat(conv.empresa_id, [path], 60 * 60 * 24)).get(path) ?? "",
    })).externo_id;
    if (conv.canal.proveedor === "simulador") estado = "entregado";
  } catch (e) {
    estado = "fallido";
    fallo = (e as Error).message || "No se pudo enviar la boleta";
  }
  await db().from("chat_mensajes").update({ estado_entrega: estado, externo_id: externo, error: fallo }).eq("id", (data as { id: string }).id);
  // Si la imagen no salió, el que llama manda el texto; si salió pero el pie no entraba, también.
  return estado !== "fallido" && caption !== null;
}
