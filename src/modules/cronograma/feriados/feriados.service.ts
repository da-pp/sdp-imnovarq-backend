import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import {
  type AccionAuditoria,
  AuditoriaService,
} from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  CambiosCronograma,
  ESTADOS_EDITABLES,
  MOTIVOS_CLIENTE,
} from '../cambios/cambios.service.js';
import { aDia, aFecha } from '../dias.js';
import { EVENTOS_CRONOGRAMA, type FeriadosCambiados } from '../eventos.js';

type Tx = Prisma.TransactionClient;

export type Feriado = { fecha: string; descripcion: string };

const vista = (f: { fecha: Date; descripcion: string }): Feriado => ({
  fecha: aDia(f.fecha),
  descripcion: f.descripcion,
});

/** RF-2 (CA-2.1): feriados que saltea el cronograma; los mantiene Sistema. */
@Injectable()
export class FeriadosService {
  private readonly log = new Logger(FeriadosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly cambios: CambiosCronograma,
  ) {}

  /** Lo lee todo el personal; el cliente no. */
  async listar(u: UsuarioActual, anio?: number) {
    if (u.perfil === 'CLIENTE' || u.perfil === 'CONTACTO')
      throw new ErrorNegocio('SIN_PERMISO');
    const filas = await this.prisma.feriado.findMany({
      where: anio
        ? {
            fecha: {
              gte: aFecha(`${anio}-01-01`),
              lte: aFecha(`${anio}-12-31`),
            },
          }
        : {},
      orderBy: { fecha: 'asc' },
    });
    return filas.map(vista);
  }

  async alta(u: UsuarioActual, f: Feriado) {
    return this.escribir(u, 'FERIADO_CREADO', [f.fecha], async (tx) => {
      if (await tx.feriado.findUnique({ where: { fecha: aFecha(f.fecha) } }))
        throw new ErrorNegocio('FERIADO_DUPLICADO');
      return {
        antes: null,
        despues: vista(
          await tx.feriado.create({
            data: { fecha: aFecha(f.fecha), descripcion: f.descripcion },
          }),
        ),
      };
    });
  }

  /** Cambia la descripción o lo mueve de día. */
  async editar(u: UsuarioActual, fecha: string, d: Partial<Feriado>) {
    const nueva = d.fecha ?? fecha;
    return this.escribir(
      u,
      'FERIADO_EDITADO',
      [...new Set([fecha, nueva])],
      async (tx) => {
        const antes = await tx.feriado.findUnique({
          where: { fecha: aFecha(fecha) },
        });
        if (!antes) throw new ErrorNegocio('NO_ENCONTRADO');
        if (
          nueva !== fecha &&
          (await tx.feriado.findUnique({ where: { fecha: aFecha(nueva) } }))
        )
          throw new ErrorNegocio('FERIADO_DUPLICADO');
        await tx.feriado.delete({ where: { fecha: aFecha(fecha) } });
        const despues = await tx.feriado.create({
          data: {
            fecha: aFecha(nueva),
            descripcion: d.descripcion ?? antes.descripcion,
          },
        });
        return { antes: vista(antes), despues: vista(despues) };
      },
    );
  }

  async baja(u: UsuarioActual, fecha: string) {
    await this.escribir(u, 'FERIADO_ELIMINADO', [fecha], async (tx) => {
      const antes = await tx.feriado.findUnique({
        where: { fecha: aFecha(fecha) },
      });
      if (!antes) throw new ErrorNegocio('NO_ENCONTRADO');
      await tx.feriado.delete({ where: { fecha: aFecha(fecha) } });
      return { antes: vista(antes), despues: null };
    });
  }

  /** Escribe, audita y avisa al cronograma en una transacción. */
  private async escribir(
    u: UsuarioActual,
    accion: AccionAuditoria,
    fechas: string[],
    cambio: (
      tx: Tx,
    ) => Promise<{ antes: Feriado | null; despues: Feriado | null }>,
  ): Promise<Feriado | null> {
    const r = await this.prisma.$transaction(async (tx) => {
      const { antes, despues } = await cambio(tx);
      await this.auditoria.registrar(
        {
          accion,
          usuarioId: u.id,
          entidad: 'feriado',
          entidadId: (despues ?? antes)?.fecha ?? fechas[0],
          detalle: { antes, despues },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_CRONOGRAMA.feriadosCambiados,
        key: 'feriados',
        payload: { fechas } satisfies FeriadosCambiados,
      });
      return despues;
    });
    this.outbox.notify();
    return r;
  }

  /**
   * Recalcula las obras abiertas cuyo cronograma pasa por alguna de esas
   * fechas: con turnos ese día (feriado nuevo) o que lo abarcan (quitado).
   */
  @OnOutboxMessage(EVENTOS_CRONOGRAMA.feriadosCambiados, {
    consumer: 'cronograma',
  })
  async alCambiarFeriados({ fechas }: FeriadosCambiados): Promise<void> {
    const dias = fechas.map(aFecha);
    const obras = await this.prisma.obra.findMany({
      where: {
        estado: { in: [...ESTADOS_EDITABLES] },
        cronograma: { isNot: null },
        OR: dias.map((d) => ({
          tareas: { some: { inicio: { lte: d }, fin: { gte: d } } },
        })),
      },
      select: { id: true },
    });
    for (const o of obras) {
      const r = await this.cambios.recalcular(o.id, MOTIVOS_CLIENTE.EXTERNO);
      if (r?.resultado.conflictos.length)
        this.log.warn(
          `La obra ${o.id} quedó con conflictos de contratista tras cambiar feriados`,
        );
    }
  }
}
