// Spec 010: bloqueos de legajos, ayudantes y cambios de CBU (FOR UPDATE y
// `version`), y validación de archivos subidos por tus (Constitución IV).
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Resultado } from './dominio/estados.js';
import { ENTIDAD_FOTO_LEGAJO } from './archivos/registro.js';

export type Tx = Prisma.TransactionClient;

export function exigir<E>(r: Resultado<E>, que: string): E {
  if (r.ok) return r.a;
  throw new ErrorNegocio(
    r.error,
    r.error === 'SIN_PERMISO' ? undefined : `No se puede ${que} en este estado`,
  );
}

export async function bloquearLegajo(tx: Tx, id: string, version?: number) {
  await tx.$executeRaw`SELECT 1 FROM legajos WHERE id = ${id}::uuid FOR UPDATE`;
  const l = await tx.legajo.findUnique({
    where: { id },
    include: { usuario: true },
  });
  if (!l) throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && l.version !== version)
    throw new ErrorNegocio('LEGAJO_MODIFICADO');
  return l;
}

/** Ayudante del legajo (si es de otro, 404). */
export async function bloquearAyudante(
  tx: Tx,
  legajoId: string,
  id: string,
  version?: number,
) {
  await tx.$executeRaw`SELECT 1 FROM ayudantes WHERE id = ${id}::uuid FOR UPDATE`;
  const a = await tx.ayudante.findUnique({ where: { id } });
  if (!a || a.contratistaLegajoId !== legajoId)
    throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && a.version !== version)
    throw new ErrorNegocio('AYUDANTE_MODIFICADO');
  return a;
}

export async function bloquearCambioCbu(tx: Tx, id: string) {
  await tx.$executeRaw`SELECT 1 FROM cambios_cbu WHERE id = ${id}::uuid FOR UPDATE`;
  const c = await tx.cambioCbu.findUnique({ where: { id } });
  if (!c) throw new ErrorNegocio('NO_ENCONTRADO');
  return c;
}

/**
 * La foto (del legajo o de un ayudante) es un archivo `legajo-foto` subido
 * para este legajo y que no usa nadie más; si no, 422 COMPROBANTE_INVALIDO.
 */
export async function exigirFoto(tx: Tx, legajoId: string, archivoId: string) {
  const a = await tx.archivo.findUnique({
    where: { id: archivoId },
    include: {
      legajoFoto: { select: { id: true } },
      ayudanteFoto: { select: { id: true } },
    },
  });
  if (
    !a ||
    a.entidad !== ENTIDAD_FOTO_LEGAJO ||
    a.entidadId !== legajoId ||
    a.legajoFoto ||
    a.ayudanteFoto
  )
    throw new ErrorNegocio('COMPROBANTE_INVALIDO');
}
