import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { EstadoObra, Prisma } from '../../generated/prisma/client.js';
import { type AccionObra, exigeMotivo, siguiente } from './estados.js';

type Tx = Prisma.TransactionClient;

export type DatosCambio = {
  usuarioId: string;
  motivo?: string;
  /** CA-6.1: si el cliente ve el motivo. */
  visibleCliente?: boolean;
};

/**
 * Aplica una transición de la obra y la registra (Constitución IV). La
 * escritura es condicional al estado y la version leídos: si otro cambio
 * ganó, OBRA_MODIFICADA, sin registrar nada.
 */
@Injectable()
export class CambiosDeEstado {
  async transicionar(
    tx: Tx,
    obra: { id: string; estado: EstadoObra; version: number },
    accion: AccionObra,
    datos: DatosCambio,
    extra: Prisma.ObraUpdateManyMutationInput = {},
  ): Promise<EstadoObra> {
    const a = siguiente(obra.estado, accion);
    const motivo = datos.motivo?.trim() || undefined;
    if (exigeMotivo(accion) && !motivo)
      throw new ErrorNegocio('VALIDACION', 'El motivo es obligatorio', {
        errores: [{ campo: 'motivo', mensaje: 'Indicá el motivo' }],
      });
    const { count } = await tx.obra.updateMany({
      where: { id: obra.id, estado: obra.estado, version: obra.version },
      data: { ...extra, estado: a, version: { increment: 1 } },
    });
    if (count !== 1) throw new ErrorNegocio('OBRA_MODIFICADA');
    await tx.cambioEstadoObra.create({
      data: {
        obraId: obra.id,
        de: obra.estado,
        a,
        motivo,
        visibleCliente: datos.visibleCliente ?? false,
        usuarioId: datos.usuarioId,
      },
    });
    return a;
  }

  /** El alta por la seña: el primer registro, sin usuario (lo hizo el sistema). */
  async alta(tx: Tx, obraId: string): Promise<void> {
    await tx.cambioEstadoObra.create({
      data: { obraId, de: null, a: 'PENDIENTE_DE_INICIO' },
    });
  }
}
