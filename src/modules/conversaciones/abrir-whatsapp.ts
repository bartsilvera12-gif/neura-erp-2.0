"use client";

/**
 * Receta 194: los botones "WhatsApp" del ERP abren el chat en Omnicanal cuando la empresa tiene
 * un WhatsApp vinculado por QR y el usuario ve Conversaciones; si no, siguen abriendo wa.me.
 *
 * Toma el mismo link de wa.me que ya arma cada botón (número y texto): el texto queda como
 * borrador en el chat para revisarlo y mandarlo.
 *
 *   const wa = useWhatsappOmnicanal();
 *   <a href={href} target="_blank" onClick={(e) => wa.alClic(e, href, nombre)}>WhatsApp</a>
 *   if (await wa.abrir(href, nombre)) …  // false: no hay canal, abrí wa.me como siempre
 */
import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api/client-fetch";
import { useUsuario } from "@/lib/sesion/ContextoUsuario";
import { pantallaDeRuta, perfilVePantalla } from "@/modules/registry";
import { ponerBorrador } from "@/modules/conversaciones/borradores";

// Una consulta por pestaña: si el canal se conecta después, alcanza con recargar.
let disponible: Promise<boolean> | null = null;
const consultar = () =>
  (disponible ??= apiFetch<{ disponible: boolean }>("/api/conversaciones/iniciar").then((r) => !!r.disponible, () => false));

/** "https://wa.me/595981…?text=Hola" → { numero, texto }. */
export function leerLinkWa(href: string): { numero: string; texto: string } | null {
  try {
    const u = new URL(href);
    if (!/(^|\.)wa\.me$/.test(u.hostname)) return null;
    const numero = u.pathname.replace(/\D/g, "");
    return numero.length >= 8 ? { numero, texto: u.searchParams.get("text") ?? "" } : null;
  } catch {
    return null;
  }
}

export function useWhatsappOmnicanal() {
  const me = useUsuario();
  const router = useRouter();
  const ve = useMemo(() => {
    const p = pantallaDeRuta("/conversaciones");
    return !!me && !!p && perfilVePantalla(p, me.rol, me.perfil, me.funciones);
  }, [me]);
  const [hay, setHay] = useState(false);
  useEffect(() => {
    if (!ve) return;
    let vivo = true;
    void consultar().then((v) => vivo && setHay(v));
    return () => { vivo = false; };
  }, [ve]);
  const activo = ve && hay;

  const abrir = useCallback(
    async (href: string, nombre?: string | null): Promise<boolean> => {
      const wa = activo ? leerLinkWa(href) : null;
      if (!wa) return false;
      try {
        const r = await apiFetch<{ id: string }>("/api/conversaciones/iniciar", {
          method: "POST",
          body: JSON.stringify({ telefono: wa.numero, nombre: nombre?.trim() || null }),
        });
        ponerBorrador(r.id, wa.texto);
        router.push(`/conversaciones?c=${r.id}`);
        return true;
      } catch {
        return false;
      }
    },
    [activo, router],
  );

  /** onClick de un <a href="https://wa.me/…" target="_blank">: con canal, va a Omnicanal. */
  const alClic = useCallback(
    (e: MouseEvent, href: string, nombre?: string | null) => {
      if (!activo || !leerLinkWa(href) || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      void abrir(href, nombre).then((ok) => {
        if (!ok) window.open(href, "_blank", "noopener,noreferrer");
      });
    },
    [activo, abrir],
  );

  return { activo, abrir, alClic };
}
