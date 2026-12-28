// Spec 014 (N-072, plan §6.3): el plano de referencia de cada partida es el
// archivo `partida-plano` cuyo `storage_key` guarda `partidas.plano_key`. Se
// comparte entre versiones (copia.ts copia la clave) y se busca por la clave.
import type { Prisma } from '../../../generated/prisma/client.js';

export type PlanoPartida = { archivoId: string; nombre: string; mime: string };

export type Planos = Map<string, PlanoPartida>;

/** Los archivos de los planos de esas partidas, por `storage_key`. */
export async function planosDe(
  db: Prisma.TransactionClient,
  partidas: readonly { planoKey: string | null }[],
): Promise<Planos> {
  const claves = [
    ...new Set(partidas.flatMap((p) => (p.planoKey ? [p.planoKey] : []))),
  ];
  if (!claves.length) return new Map();
  const archivos = await db.archivo.findMany({
    where: { storageKey: { in: claves } },
    select: { id: true, storageKey: true, nombre: true, mime: true },
  });
  return new Map(
    archivos.map((a) => [
      a.storageKey,
      { archivoId: a.id, nombre: a.nombre, mime: a.mime },
    ]),
  );
}

/** `{nombre, mime}` del plano de la partida en las vistas; null si no tiene. */
export const planoEnVista = (
  q: { planoKey: string | null },
  planos: Planos | undefined,
) => {
  const a = q.planoKey ? planos?.get(q.planoKey) : undefined;
  return a ? { nombre: a.nombre, mime: a.mime } : null;
};
