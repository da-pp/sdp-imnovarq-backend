import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { aDia } from '../../cronograma/dias.js';
import {
  CERO,
  comparar,
  dec,
  restar,
  texto,
} from '../../presupuestos/dominio/decimal.js';
import {
  anticipoPendienteVista,
  INCLUDE_ANTICIPO,
  obraRef,
  pesos,
  sumarPesos,
} from '../vistas.js';

/**
 * Mis cobros del contratista (CA-10.1, plan §6.3): por tarea, lo aprobado, los
 * anticipos, lo pagado y el saldo; sus anticipos y sus pagos. Solo lo suyo y
 * sin cuentas bancarias.
 */
@Injectable()
export class MisCobrosService {
  constructor(private readonly prisma: PrismaService) {}

  async ver(u: UsuarioActual) {
    if (u.perfil !== 'CONTRATISTA') throw new ErrorNegocio('SIN_PERMISO');
    const [tareas, anticipos, pagos] = await Promise.all([
      this.prisma.tarea.findMany({
        where: {
          OR: [
            {
              contratistaPrevistoId: u.id,
              estado: { in: ['APROBADA', 'PAGADA'] },
            },
            { anticipos: { some: { contratistaId: u.id } } },
          ],
        },
        select: {
          id: true,
          titulo: true,
          estado: true,
          contratistaPrevistoId: true,
          montoContratista: true,
          aprobadaEn: true,
          obra: { select: { id: true, nombre: true } },
          pagoContratista: {
            select: {
              pagoId: true,
              monto: true,
              pago: { select: { contratistaId: true } },
            },
          },
          descuentosAnticipo: {
            where: { pago: { contratistaId: u.id } },
            select: { monto: true },
          },
          anticipos: {
            where: { contratistaId: u.id },
            select: { saldo: true },
          },
        },
        orderBy: [{ aprobadaEn: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.anticipo.findMany({
        where: { contratistaId: u.id },
        include: INCLUDE_ANTICIPO,
        orderBy: [{ fecha: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.pagoContratista.findMany({
        where: { contratistaId: u.id },
        include: { tareas: { select: { tareaId: true } } },
        orderBy: [{ fecha: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);

    return {
      tareas: tareas.map((t) => {
        const suya =
          t.contratistaPrevistoId === u.id &&
          (t.estado === 'APROBADA' || t.estado === 'PAGADA');
        const pago =
          t.pagoContratista?.pago.contratistaId === u.id
            ? t.pagoContratista
            : null;
        const aprobado = pago
          ? pesos(pago.monto)
          : suya
            ? pesos(t.montoContratista ?? '0')
            : '0.00';
        const descontado = pago
          ? sumarPesos(t.descuentosAnticipo.map((d) => d.monto))
          : sumarPesos(t.anticipos.map((a) => a.saldo));
        const pagado = pago
          ? texto(restar(dec(pesos(pago.monto)), dec(descontado)))
          : '0.00';
        const saldo = restar(
          restar(dec(aprobado), dec(descontado)),
          dec(pagado),
        );
        return {
          tareaId: t.id,
          titulo: t.titulo,
          obra: obraRef(t.obra),
          estado: t.estado,
          aprobado,
          anticipos: descontado,
          pagado,
          saldo: texto(comparar(saldo, CERO) < 0 ? CERO : saldo),
          pagoId: pago?.pagoId ?? null,
        };
      }),
      anticipos: anticipos.map((a) => ({
        ...anticipoPendienteVista(a),
        medio: a.medio,
        tieneComprobante: true,
      })),
      pagos: pagos.map((p) => ({
        id: p.id,
        fecha: aDia(p.fecha),
        medio: p.medio,
        totalTareas: pesos(p.totalTareas),
        totalDescontado: pesos(p.totalDescontado),
        monto: pesos(p.monto),
        tieneComprobante: p.comprobanteArchivoId !== null,
        tareaIds: p.tareas.map((t) => t.tareaId).sort(),
      })),
    };
  }
}
