"use client";

/**
 * Inicio. En un ERP de sorteos (módulo "sorteos" encendido y sin Caja) muestra cómo viene el sorteo;
 * en el resto, el inicio de ventas e inventario de siempre.
 */
import { clienteConfig } from "@/cliente.config";
import { InicioSorteos } from "@/modules/sorteos/InicioSorteos";
import { InicioVentas } from "./InicioVentas";

const deSorteos = clienteConfig.modulos.includes("sorteos") && !clienteConfig.modulos.includes("caja");

export default function Inicio() {
  return deSorteos ? <InicioSorteos /> : <InicioVentas />;
}
