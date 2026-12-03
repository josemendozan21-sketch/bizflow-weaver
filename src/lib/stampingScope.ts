// Reglas de qué pedidos sin logo siguen visibles para Estampación.
// Un pedido al por mayor sin logo no se estampa, pero Estampación le hace la
// muestra de color (tinta / gel). Cuando la asesora aprueba esa muestra el pedido
// no debe desaparecer: queda en "Finalizadas" como consulta hasta que se despacha.

export interface StampingScopeOrder {
  logo_file?: string | null;
  stamp_size_status?: string | null;
  stamp_inkgel_status?: string | null;
  stamp_inkgel_photo_url?: string | null;
}

const DONE = ["aprobado", "finalizado"];

/** Sin logo y todavía esperando la muestra de color (trabajo pendiente). */
export function isColorSamplePending(o: StampingScopeOrder): boolean {
  return !o.logo_file && o.stamp_size_status === "aprobado" && !DONE.includes(o.stamp_inkgel_status ?? "");
}

/** Sin logo y con la muestra de color que subió Estampación ya aprobada. */
export function isColorSampleDone(o: StampingScopeOrder): boolean {
  return !o.logo_file && !!o.stamp_inkgel_photo_url && DONE.includes(o.stamp_inkgel_status ?? "");
}
