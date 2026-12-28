// Spec 014 (regla 4, H3, plan §6.4): fecha estimada de entrega al activarse el
// encargo. Plazo fijo (`fecha_entrega`) o relativo en días corridos desde la
// acreditación del anticipo (`dias_entrega`), como la 004 (CA-3.4). Puro.
import { sumarDias } from '../../cronograma/motor/calendario.js';

type Dia = string;

export type Plazo = { plazoDias: number | null; plazoFecha: Dia | null };

/**
 * null = sin plazo: la fecha queda "a confirmar" hasta que se programa la
 * entrega. Con `hoy`, un plazo fijo ya pasado también queda a confirmar
 * (T019, R6: el anticipo se validó después de la fecha pactada).
 */
export function fechaEstimada(
  plazo: Plazo,
  fechaAcreditacion: Dia,
  hoy?: Dia,
): Dia | null {
  if (plazo.plazoDias !== null && plazo.plazoFecha !== null)
    throw new Error('Un encargo no tiene plazo fijo y relativo a la vez');
  if (plazo.plazoFecha !== null)
    return hoy !== undefined && plazo.plazoFecha < hoy
      ? null
      : plazo.plazoFecha;
  if (plazo.plazoDias !== null)
    return sumarDias(fechaAcreditacion, plazo.plazoDias);
  return null;
}
