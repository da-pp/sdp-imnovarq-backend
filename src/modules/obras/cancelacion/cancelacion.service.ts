import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import type { Moneda, Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoObras } from '../acceso.js';
import { AvisosObra } from '../avisos.js';
import { CambiosDeEstado } from '../cambios.js';
import { EVENTOS_OBRAS, type EventoObra } from '../eventos.js';
import {
  COMPROMETIDO,
  type ComprometidoPort,
  TAREAS_ASIGNADAS,
  type TareasAsignadasPort,
} from '../puertos/puertos.js';
import { vistaObra } from '../vistas.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { TRANSICIONES } from '../../cobros/cuotas/estados.js';
import { saldoDeCancelacion } from './saldo.js';

type Tx = Prisma.TransactionClient;

const monto = (d: { toFixed(n: number): string } | null | undefined) =>
  d ? d.toFixed(2) : '0.00';

/**
 * RF-7: la Arquitecta cancela con motivo (la web pide deslizar para
 * confirmar); se cierran las tareas abiertas (007), se avisa a todos y se
 * propone el saldo con el cliente por moneda, que Administración confirma.
 */
@Injectable()
export class CancelacionObras {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly acceso: AccesoObras,
    private readonly cambios: CambiosDeEstado,
    private readonly avisos: AvisosObra,
    @Inject(TAREAS_ASIGNADAS) private readonly tareas: TareasAsignadasPort,
    @Inject(COMPROMETIDO) private readonly comprometido: ComprometidoPort,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Las monedas del presupuesto y de su plan de cuotas. */
  private async monedas(presupuestoId: string): Promise<Moneda[]> {
    const [p, cuotas] = await Promise.all([
      this.prisma.presupuesto.findUniqueOrThrow({
        where: { id: presupuestoId },
        select: { moneda: true },
      }),
      this.prisma.cuota.findMany({
        where: { presupuestoId },
        distinct: ['moneda'],
        select: { moneda: true },
      }),
    ]);
    return [...new Set([p.moneda, ...cuotas.map((c) => c.moneda)])];
  }

  private async partes(obra: { id: string; presupuestoId: string }) {
    const lista = [];
    for (const moneda of await this.monedas(obra.presupuestoId)) {
      const [pagos, m] = await Promise.all([
        this.prisma.pago.aggregate({
          where: { moneda, cuota: { presupuestoId: obra.presupuestoId } },
          _sum: { monto: true },
        }),
        this.comprometido.montos(obra.id, moneda),
      ]);
      const p = { cobrado: monto(pagos._sum.monto), ...m };
      lista.push({ moneda, ...p, saldo: saldoDeCancelacion(p) });
    }
    return lista;
  }

  async cancelar(
    u: UsuarioActual,
    obraId: string,
    d: { version: number; motivo: string },
  ) {
    const obra = await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    if (obra.version !== d.version) throw new ErrorNegocio('OBRA_MODIFICADA');
    const partes = await this.partes(obra);
    await this.prisma.$transaction(async (tx) => {
      await this.cambios.transicionar(tx, obra, 'cancelar', {
        usuarioId: u.id,
        motivo: d.motivo,
        visibleCliente: true,
      });
      await tx.liquidacionCancelacion.createMany({
        data: partes.map((p) => ({ obraId: obra.id, ...p })),
      });
      // N-017: lo pendiente no se cobra más (ni recordatorios ni morosos); la
      // cuota en validación espera a Administración, que puede validarla.
      const anulables = await tx.cuota.findMany({
        where: {
          OR: [{ presupuestoId: obra.presupuestoId }, { obraId: obra.id }],
          estado: {
            in: Object.keys(
              TRANSICIONES.anular,
            ) as (keyof typeof TRANSICIONES.anular)[],
          },
        },
        select: { id: true },
      });
      if (anulables.length) {
        const ids = anulables.map((c) => c.id);
        await tx.cuota.updateMany({
          where: { id: { in: ids } },
          data: { estado: 'ANULADA', version: { increment: 1 } },
        });
        await this.auditoria.registrar(
          {
            accion: 'CUOTAS_ANULADAS',
            usuarioId: u.id,
            entidad: 'obra',
            entidadId: obra.id,
            obraId: obra.id,
            detalle: { cuotas: ids, motivo: d.motivo },
          },
          tx,
        );
      }
      await this.outbox.add(tx, {
        topic: EVENTOS_OBRAS.cancelada,
        key: `obra-${obra.id}`,
        payload: {
          obraId: obra.id,
          presupuestoId: obra.presupuestoId,
          clienteId: obra.clienteId,
          motivo: d.motivo,
        } satisfies EventoObra,
      });
    });
    this.outbox.notify();
    await this.tareas.cancelarAbiertas(obra.id);
    await this.avisos.avisar('OBRA_CANCELADA', obra, () => ({
      motivo: d.motivo,
    }));
    const administracion = await this.prisma.usuario.findMany({
      where: { perfil: 'ADMINISTRACION', estado: 'ACTIVA' },
      select: { email: true },
    });
    for (const a of administracion)
      await this.notificador.enviar({
        tipo: 'LIQUIDACION_CANCELACION',
        para: a.email,
        datos: { obraId: obra.id, nombre: obra.nombre },
      });
    return vistaObra(
      await this.prisma.obra.findUniqueOrThrow({ where: { id: obraId } }),
    );
  }
}
