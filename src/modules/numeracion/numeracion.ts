import type { Prisma } from '../../generated/prisma/client.js';

/** Tipos numerados con secuencias_numeracion (spec 004; plan §5). */
export type TipoNumerado = 'REC' | 'DEV';

/**
 * Siguiente número correlativo del tipo y año, en la transacción que lo usa:
 * sin huecos ni repetidos aunque se pidan varios a la vez; un anulado conserva
 * el suyo (plan 004 §9). Formato `REC-2026-0001` hasta que la spec 020 lo
 * vuelva configurable.
 */
export async function siguienteNumeroDe(
  tx: Prisma.TransactionClient,
  tipo: TipoNumerado,
  anio: number,
): Promise<string> {
  const [fila] = await tx.$queryRaw<{ ultimo: number }[]>`
    INSERT INTO secuencias_numeracion (tipo, anio, ultimo) VALUES (${tipo}, ${anio}, 1)
    ON CONFLICT (tipo, anio) DO UPDATE SET ultimo = secuencias_numeracion.ultimo + 1
    RETURNING ultimo`;
  return `${tipo}-${anio}-${String(fila.ultimo).padStart(4, '0')}`;
}
