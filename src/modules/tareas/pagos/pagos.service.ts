import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { aplicarTransicion, validarTransicion } from '../transiciones.js';

type Tx = Prisma.TransactionClient;

/**
 * CA-6.2: lo que Administración tiene que pagar a los contratistas. El pago
 * en sí es de la 010, que llama a `marcarPagadas` en su transacción.
 */
@Injectable()
export class PagosTareas {
  constructor(private readonly prisma: PrismaService) {}

  /** Tareas Aprobada con monto, obra, contratista y fecha; sin fotos. */
  async aPagar(u: UsuarioActual, contratistaId?: string) {
    if (u.perfil !== 'ADMINISTRACION' && u.perfil !== 'ARQUITECTA')
      throw new ErrorNegocio('SIN_PERMISO');
    const ts = await this.prisma.tarea.findMany({
      where: {
        estado: 'APROBADA',
        ...(contratistaId && { contratistaPrevistoId: contratistaId }),
      },
      include: {
        obra: { select: { id: true, nombre: true } },
        contratistaPrevisto: {
          select: { id: true, nombre: true, apellido: true },
        },
      },
      orderBy: [{ aprobadaEn: 'asc' }, { id: 'asc' }],
    });
    return ts.map((t) => ({
      tareaId: t.id,
      titulo: t.titulo,
      obra: t.obra,
      contratista: t.contratistaPrevisto,
      monto: t.montoContratista?.toFixed(2) ?? '0.00',
      aprobadaEn: t.aprobadaEn?.toISOString() ?? null,
    }));
  }

  /** Spec 010: pasa a Pagada las tareas aprobadas, en la transacción del pago. */
  async marcarPagadas(
    tx: Tx,
    tareaIds: readonly string[],
    usuarioId: string,
    ahora: Date,
  ) {
    for (const id of [...new Set(tareaIds)].sort()) {
      const { tarea, destino } = await validarTransicion(tx, id, 'PAGAR');
      await aplicarTransicion(tx, tarea, destino, {
        usuarioId,
        contratistaId: tarea.contratistaPrevistoId,
        extra: { pagadaEn: ahora },
      });
    }
  }
}
