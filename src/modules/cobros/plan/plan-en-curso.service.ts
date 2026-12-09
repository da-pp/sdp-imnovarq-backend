import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import {
  type Cuota,
  type DisparadorCuota,
  Prisma,
} from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { disparadorEnTexto } from '../../presupuestos/dominio/variables.js';
import { AccesoCobros } from '../acceso.js';
import { puede } from '../cuotas/estados.js';
import { EVENTOS_COBROS } from '../eventos.js';
import { sumarDias } from '../sena/sena.js';
import type { PlanEnCurso } from './esquemas.js';

type Tx = Prisma.TransactionClient;

type Forma = {
  monto: string;
  disparadorTipo: string;
  disparadorValor: Record<string, unknown> | null;
};
export type Cambio = {
  numero: number;
  antes: Forma | null;
  despues: Forma | null;
};
type EventoPlan = { presupuestoId: string; version: number };

const forma = (c: Cuota): Forma => ({
  monto: c.monto.toFixed(2),
  disparadorTipo: c.disparadorTipo,
  disparadorValor: (c.disparadorValor ?? null) as Record<
    string,
    unknown
  > | null,
});

const igual = (a: Forma, b: Forma) =>
  a.monto === b.monto &&
  a.disparadorTipo === b.disparadorTipo &&
  JSON.stringify(a.disparadorValor) === JSON.stringify(b.disparadorValor);

const enTexto = (f: Forma) =>
  `${f.monto} — ${disparadorEnTexto(f.disparadorTipo, f.disparadorValor)}`;

/**
 * RF-7: el plan de cuotas con la obra en curso. Solo cambian las cuotas que
 * admiten `editar` (no pagadas ni en validación); la suma sigue igual al total
 * ya cobrado más lo pendiente; cada versión queda en cambios_plan.
 */
@Injectable()
export class PlanEnCursoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly acceso: AccesoCobros,
    private readonly auditoria: AuditoriaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  private async presupuesto(u: UsuarioActual, presupuestoId: string) {
    const p = await this.prisma.presupuesto.findUnique({
      where: { id: presupuestoId },
      select: { id: true, clienteId: true, estado: true },
    });
    if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
    await this.acceso.exigirFicha(u, p.clienteId);
    return p;
  }

  private async versionActual(c: Tx | PrismaService, presupuestoId: string) {
    const ultimo = await c.cambioPlan.findFirst({
      where: { presupuestoId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    return ultimo?.version ?? 0;
  }

  async ver(u: UsuarioActual, presupuestoId: string) {
    await this.presupuesto(u, presupuestoId);
    const cuotas = await this.prisma.cuota.findMany({
      where: { presupuestoId },
      orderBy: { numero: 'asc' },
    });
    if (!cuotas.length) throw new ErrorNegocio('NO_ENCONTRADO');
    return {
      presupuestoId,
      version: await this.versionActual(this.prisma, presupuestoId),
      cuotas: cuotas.map((c) => ({
        id: c.id,
        numero: c.numero,
        ...forma(c),
        concepto: c.concepto,
        estado: c.estado,
        editable: puede(c.estado, 'editar'),
      })),
    };
  }

  async historial(u: UsuarioActual, presupuestoId: string) {
    await this.presupuesto(u, presupuestoId);
    const filas = await this.prisma.cambioPlan.findMany({
      where: { presupuestoId },
      orderBy: { version: 'desc' },
    });
    return filas.map((f) => ({
      version: f.version,
      usuarioId: f.usuarioId,
      fecha: f.createdAt.toISOString(),
      cambios: (f.detalle as { cambios: Cambio[] }).cambios,
    }));
  }

  /** CA-7.1 a CA-7.3. */
  async guardar(u: UsuarioActual, presupuestoId: string, plan: PlanEnCurso) {
    await this.presupuesto(u, presupuestoId);
    const version = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM presupuestos WHERE id = ${presupuestoId}::uuid FOR UPDATE`;
      if ((await this.versionActual(tx, presupuestoId)) !== plan.version)
        throw new ErrorNegocio('CUOTA_MODIFICADA');
      const actuales = await tx.cuota.findMany({
        where: { presupuestoId },
        orderBy: { numero: 'asc' },
      });
      if (!actuales.length) throw new ErrorNegocio('NO_ENCONTRADO');

      const cambios: Cambio[] = [];
      for (const c of actuales) {
        const pedida = plan.cuotas.find((x) => x.numero === c.numero);
        const antes = forma(c);
        if (pedida && igual(antes, pedida)) continue;
        if (!puede(c.estado, 'editar'))
          throw new ErrorNegocio(
            'CUOTA_PAGADA_NO_EDITABLE',
            `La cuota ${c.numero} está ${c.estado === 'PAGADA' ? 'pagada' : 'en validación'}`,
          );
        cambios.push({ numero: c.numero, antes, despues: pedida ?? null });
      }
      for (const c of plan.cuotas)
        if (!actuales.some((x) => x.numero === c.numero))
          cambios.push({ numero: c.numero, antes: null, despues: c });
      const total = actuales.reduce(
        (s, c) => s.plus(c.monto),
        new Prisma.Decimal(0),
      );
      const nuevo = plan.cuotas.reduce(
        (s, c) => s.plus(c.monto),
        new Prisma.Decimal(0),
      );
      if (!total.equals(nuevo)) throw new ErrorNegocio('PLAN_NO_SUMA_TOTAL');
      if (!cambios.length) return plan.version;

      const sena = actuales.find((c) => c.esSena);
      const pagoSena = sena
        ? await tx.pago.findUnique({
            where: { cuotaId: sena.id },
            select: { fechaAcreditacion: true },
          })
        : null;
      const fechaDe = (f: Forma) => {
        const v = f.disparadorValor as { fecha?: string; dias?: number } | null;
        if (f.disparadorTipo === 'FECHA' && v?.fecha)
          return new Date(`${v.fecha}T00:00:00Z`);
        if (f.disparadorTipo === 'RELATIVO' && pagoSena && v?.dias)
          return sumarDias(
            pagoSena.fechaAcreditacion.toISOString().slice(0, 10),
            v.dias,
          );
        return null;
      };
      const datos = (f: Forma) => ({
        monto: f.monto,
        disparadorTipo: f.disparadorTipo as DisparadorCuota,
        disparadorValor:
          (f.disparadorValor as Prisma.InputJsonValue | null) ??
          Prisma.JsonNull,
        concepto: disparadorEnTexto(f.disparadorTipo, f.disparadorValor),
        fechaPrevista: fechaDe(f),
      });

      const p = await tx.presupuesto.findUniqueOrThrow({
        where: { id: presupuestoId },
        select: { moneda: true, obraId: true },
      });
      for (const ch of cambios) {
        const actual = actuales.find((c) => c.numero === ch.numero);
        if (actual && ch.despues)
          await tx.cuota.update({
            where: { id: actual.id },
            data: { ...datos(ch.despues), version: { increment: 1 } },
          });
        else if (actual) {
          if (await tx.comprobante.count({ where: { cuotaId: actual.id } }))
            throw new ErrorNegocio(
              'CUOTA_PAGADA_NO_EDITABLE',
              `La cuota ${actual.numero} tiene comprobantes: cambiala en lugar de quitarla`,
            );
          await tx.cuota.delete({ where: { id: actual.id } });
        } else if (ch.despues)
          await tx.cuota.create({
            data: {
              ...datos(ch.despues),
              presupuestoId,
              obraId: p.obraId,
              numero: ch.numero,
              moneda: p.moneda,
            },
          });
      }
      const version = plan.version + 1;
      await tx.cambioPlan.create({
        data: {
          presupuestoId,
          version,
          detalle: { cambios } as unknown as Prisma.InputJsonValue,
          usuarioId: u.id,
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'PLAN_MODIFICADO',
          usuarioId: u.id,
          entidad: 'presupuesto',
          entidadId: presupuestoId,
          obraId: p.obraId ?? undefined,
          detalle: { version, cambios: cambios.length },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_COBROS.planModificado,
        key: `plan-${presupuestoId}`,
        payload: { presupuestoId, version } satisfies EventoPlan,
      });
      return version;
    });
    this.outbox.notify();
    return { ...(await this.ver(u, presupuestoId)), version };
  }

  /** CA-7.2: aviso con el detalle al cliente y a Administración. */
  @OnOutboxMessage(EVENTOS_COBROS.planModificado, { consumer: 'cobros-avisos' })
  async avisar({ presupuestoId, version }: EventoPlan): Promise<void> {
    const cambio = await this.prisma.cambioPlan.findUnique({
      where: { presupuestoId_version: { presupuestoId, version } },
      include: {
        presupuesto: {
          select: {
            objeto: true,
            moneda: true,
            cliente: {
              select: {
                nombre: true,
                email: true,
                usuario: { select: { email: true } },
              },
            },
          },
        },
      },
    });
    if (!cambio) return;
    const { cliente, objeto, moneda } = cambio.presupuesto;
    const detalle = (cambio.detalle as { cambios: Cambio[] }).cambios.map(
      (c) =>
        `Cuota ${c.numero}: ${c.antes ? enTexto(c.antes) : 'nueva'} → ${c.despues ? enTexto(c.despues) : 'se quita'}`,
    );
    const admins = await this.prisma.usuario.findMany({
      where: { perfil: 'ADMINISTRACION', estado: 'ACTIVA' },
      select: { email: true },
    });
    const para = [
      cliente.usuario?.email ?? cliente.email,
      ...admins.map((a) => a.email),
    ].filter((x): x is string => !!x);
    for (const email of new Set(para))
      await this.notificador.enviar({
        tipo: 'PLAN_MODIFICADO',
        para: email,
        datos: { presupuestoId, version, objeto, moneda, detalle },
      });
  }
}
