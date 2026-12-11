/**
 * POST /api/sorteos/campanas/archivo  multipart `file` → { path, url } — foto, video o PDF del
 * encabezado de una plantilla o campaña (receta 188). Queda en el bucket privado del chat; al mandar,
 * el servidor le pasa al proveedor un link firmado.
 */
import { randomUUID } from "node:crypto";
import { withTenant } from "@/lib/api/with-tenant";
import { fail, ok } from "@/lib/api/responses";
import { firmarAdjuntosChat, subirAdjuntoChat } from "@/lib/conversaciones/servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TIPOS: Record<string, { ext: string; max: number }> = {
  "image/jpeg": { ext: "jpg", max: 5 }, "image/png": { ext: "png", max: 5 },
  "video/mp4": { ext: "mp4", max: 16 }, "application/pdf": { ext: "pdf", max: 16 },
};

export const POST = withTenant(async (ctx, req) => {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size < 1) return fail("Elegí un archivo.", 422, "invalid_input");
  const t = TIPOS[file.type];
  if (!t) return fail("Tiene que ser una foto JPG o PNG, un video MP4 o un PDF.", 422, "invalid_input");
  if (file.size > t.max * 1024 * 1024) return fail(`El archivo no puede superar ${t.max} MB.`, 422, "invalid_input");
  const limpio = file.name.replace(/\.[^.]+$/, "").normalize("NFD").replace(/[^\w-]+/g, "_").slice(0, 60) || "archivo";
  const path = `${ctx.empresaId}/campanas/${randomUUID().slice(0, 8)}-${limpio}.${t.ext}`;
  const { error } = await subirAdjuntoChat(path, Buffer.from(await file.arrayBuffer()), file.type);
  if (error) return fail("No se pudo guardar el archivo", 502, "storage_error");
  const url = (await firmarAdjuntosChat(ctx.empresaId, [path], 60 * 60)).get(path) ?? null;
  return ok({ path, url, mime: file.type });
}, { permiso: "sorteos_administrar" });
