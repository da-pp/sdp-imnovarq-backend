import { Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { actor, type UsuarioActual } from '../../auth/sesion-actual.js';
import { cargar, tomarBorrador, totalesDe } from '../carga.js';
import { validarPlan } from '../dominio/calculadora.js';
import { montosDelPlan } from '../dominio/montos-plan.js';
import { EVENTOS_PRESUPUESTO } from '../eventos.js';
import { PresupuestosService } from '../presupuestos.service.js';
import { planPropuesto } from '../vistas/arquitecta.js';
import type { Confirmacion, Cuota, Plan } from './esquemas.js';

type Tx = Prisma.TransactionClient;

/** Plan de cuotas (RF-10). */
@Injectable()
export class PlanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly outbox: Outbox<Tx>,
    private readonly presupuestos: PresupuestosService,
  ) {}

  /** La cuota 1 es la seña, al aceptar (CA-10.2). */
  private exigirSena(cuotas: Cuota[]) {
    const primera = [...cuotas].sort((a, b) => a.numero - b.numero)[0];
    if (primera?.numero !== 1 || primera.disparadorTipo !== 'AL_ACEPTAR')
      throw new ErrorNegocio('SENA_REQUERIDA');
    if (new Set(cuotas.map((c) => c.numero)).size !== cuotas.length)
      throw new ErrorNegocio('VALIDACION', 'Hay cuotas con el mismo número');
  }

  /** Reemplaza el plan del borrador por montos fijos y porcentajes del total. */
  private async guardar(
    tx: Tx,
    presupuestoId: string,
    cuotas: Cuota[],
    total: string,
  ) {
    const ordenadas = [...cuotas].sort((a, b) => a.numero - b.numero);
    const montos = montosDelPlan(
      ordenadas.map((c) => ({
        numero: c.numero,
        monto: c.monto ?? '0',
        porcentaje: c.porcentaje ?? null,
      })),
      total,
    );
    await tx.cuotaPlan.deleteMany({ where: { presupuestoId } });
    await tx.cuotaPlan.createMany({
      data: ordenadas.map((c, i) => ({
        presupuestoId,
        numero: c.numero,
        monto: montos[i],
        porcentaje: c.porcentaje ?? null,
        disparadorTipo: c.disparadorTipo,
        disparadorValor: (c.disparadorValor ?? undefined) as
          Prisma.InputJsonValue | undefined,
      })),
    });
  }

  /**
   * Se guarda aunque no sume y lo informa (planValido, erroresPlan); el envío
   * lo exige (CA-10.3).
   */
  async reemplazar(presupuestoId: string, p: Plan) {
    this.exigirSena(p.cuotas);
    return this.prisma.$transaction(async (tx) => {
      await tomarBorrador(tx, presupuestoId);
      const total = totalesDe(await cargar(tx, presupuestoId)).total;
      await this.guardar(tx, presupuestoId, p.cuotas, total);
      return this.presupuestos.vista(presupuestoId, tx);
    });
  }

  /**
   * Tras una aceptación parcial (CA-10.4): aplica el reparto propuesto o el
   * plan que ajustó la Arquitecta, que tiene que sumar lo aceptado.
   */
  async confirmar(presupuestoId: string, c: Confirmacion, u: UsuarioActual) {
    if (c.cuotas) this.exigirSena(c.cuotas);
    const vista = await this.prisma.$transaction(async (tx) => {
      // Se lee antes de apagar la marca: el reparto propuesto depende de ella.
      const p = await cargar(tx, presupuestoId);
      const { count } = await tx.presupuesto.updateMany({
        where: { id: presupuestoId, planPendiente: true },
        data: { planPendiente: false },
      });
      if (!count) {
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'No hay un plan para confirmar',
        );
      }
      const total = totalesDe(
        p,
        p.partidas.filter((x) => x.estado === 'ACEPTADA').map((x) => x.id),
      ).total;
      const cuotas: Cuota[] =
        c.cuotas ??
        (planPropuesto(p) ?? []).map(
          (q) =>
            ({
              numero: q.numero,
              monto: q.monto,
              disparadorTipo: q.disparadorTipo,
              disparadorValor: q.disparadorValor,
            }) as Cuota,
        );
      const fijos = cuotas.map((q) => ({
        ...q,
        monto:
          q.monto ??
          montosDelPlan(
            [
              {
                numero: q.numero,
                monto: '0',
                porcentaje: q.porcentaje ?? null,
              },
            ],
            total,
          )[0],
        porcentaje: undefined,
      }));
      const errores = validarPlan(
        fijos.map((q) => ({
          numero: q.numero,
          monto: q.monto,
          disparadorTipo: q.disparadorTipo,
        })),
        total,
      );
      const suma = errores.find((e) => e.codigo === 'PLAN_NO_SUMA_TOTAL');
      if (suma) throw new ErrorNegocio('PLAN_NO_SUMA_TOTAL', undefined, suma);
      await this.guardar(tx, presupuestoId, fijos, total);
      await this.auditoria.registrar(
        {
          accion: 'PLAN_CONFIRMADO',
          usuarioId: actor(u),
          entidad: 'presupuesto',
          entidadId: presupuestoId,
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_PRESUPUESTO.planConfirmado,
        key: presupuestoId,
        payload: { presupuestoId, version: p.version },
      });
      return this.presupuestos.vista(presupuestoId, tx);
    });
    this.outbox.notify();
    return vista;
  }
}
