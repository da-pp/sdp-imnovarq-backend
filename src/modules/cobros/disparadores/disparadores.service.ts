import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type {
  Cuota,
  EstadoCuota,
  Prisma,
} from '../../../generated/prisma/client.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  EVENTOS_CRONOGRAMA,
  type HitoAprobado,
} from '../../cronograma/eventos.js';
import { siguiente } from '../cuotas/estados.js';
import { EVENTOS_COBROS, type EventoCuota } from '../eventos.js';
import { HITOS, type HitosPort } from '../puertos/puertos.js';
import { vistaCuota } from '../vistas.js';
import { DIAS_DE_ANTICIPO, hoyEnArgentina, masDias } from './fechas.js';

type Tx = Prisma.TransactionClient;

/** N-007: ninguna cuota se habilita antes de que la seña (la obra) esté paga. */
const conSenaPagada = {
  presupuesto: {
    cuotasCobro: { some: { esSena: true, estado: 'PAGADA' as const } },
  },
};

/** Para acotar el barrido (los e2e en paralelo comparten la base). */
export type Ambito = { presupuestoIds?: string[] };

export const enAmbito = (a?: Ambito) =>
  a?.presupuestoIds ? { presupuestoId: { in: a.presupuestoIds } } : {};

const hitoDe = (c: Pick<Cuota, 'disparadorValor'>) =>
  (c.disparadorValor as { hito?: string } | null)?.hito ?? '';

/**
 * Disparadores de las cuotas programadas (RF-6): fecha (3 días antes del
 * vencimiento, N-004), hito del cronograma (HitosPort, spec 006) y hito de
 * evento (lo marca Administración). Al habilitarse se avisa al cliente.
 */
@Injectable()
export class Disparadores {
  private readonly log = new Logger(Disparadores.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    @Inject(HITOS) private readonly hitos: HitosPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Programada → Habilitada, con su evento; null si otro ya la movió. */
  private async habilitar(
    cuotaId: string,
    auditar?: (tx: Tx) => Promise<void>,
    ahora: Date = this.reloj.ahora(),
  ): Promise<Cuota> {
    const cuota = await this.prisma.$transaction(async (tx) => {
      const [fila] = await tx.$queryRaw<{ estado: EstadoCuota }[]>`
        SELECT estado FROM cuotas WHERE id = ${cuotaId}::uuid FOR UPDATE`;
      if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
      const estado = siguiente(fila.estado, 'habilitar');
      const c = await tx.cuota.update({
        where: { id: cuotaId },
        data: {
          estado,
          habilitadaEn: ahora,
          version: { increment: 1 },
        },
      });
      await auditar?.(tx);
      await this.outbox.add(tx, {
        topic: EVENTOS_COBROS.cuotaHabilitada,
        key: cuotaId,
        payload: { cuotaId } satisfies EventoCuota,
      });
      return c;
    });
    this.outbox.notify();
    return cuota;
  }

  /** Habilita sin cortar el barrido si otro proceso la movió primero. */
  private async habilitarEnBarrido(
    cuotaId: string,
    ahora?: Date,
  ): Promise<boolean> {
    try {
      await this.habilitar(cuotaId, undefined, ahora);
      return true;
    } catch (e) {
      if (e instanceof ErrorNegocio) return false;
      throw e;
    }
  }

  /**
   * Barrido diario (lo llama el job de T023): habilita las cuotas con fecha
   * dentro del anticipo y las de hitos del cronograma ya aprobados.
   */
  async barrer(ahora: Date, ambito?: Ambito): Promise<{ habilitadas: number }> {
    const limite = masDias(hoyEnArgentina(ahora), DIAS_DE_ANTICIPO);
    let habilitadas = 0;
    const porFecha = await this.prisma.cuota.findMany({
      where: {
        estado: 'PROGRAMADA',
        disparadorTipo: { in: ['FECHA', 'RELATIVO'] },
        fechaPrevista: { lte: limite },
        ...conSenaPagada,
        ...enAmbito(ambito),
      },
      select: { id: true },
    });
    for (const c of porFecha)
      if (await this.habilitarEnBarrido(c.id, ahora)) habilitadas++;

    const porHito = await this.prisma.cuota.findMany({
      where: {
        estado: 'PROGRAMADA',
        disparadorTipo: 'HITO_CRONOGRAMA',
        ...conSenaPagada,
        ...enAmbito(ambito),
      },
      select: { id: true },
    });
    for (const c of porHito)
      if (
        (await this.hitos.aprobado(c.id)) &&
        (await this.habilitarEnBarrido(c.id, ahora))
      )
        habilitadas++;
    if (habilitadas) this.log.log(`Cuotas habilitadas: ${habilitadas}`);
    return { habilitadas };
  }

  /**
   * CA-6.1 y 006 CA-9.2: la Arquitecta aprobó el hito vinculado a la cuota.
   * Si la seña no está paga o la cuota ya no está programada, el barrido
   * diario la toma después (con HitosPort).
   */
  @OnOutboxMessage(EVENTOS_CRONOGRAMA.hitoAprobado, {
    consumer: 'cobros-hitos',
  })
  async alAprobarHito({ cuotaId }: HitoAprobado): Promise<void> {
    const c = await this.prisma.cuota.findFirst({
      where: {
        id: cuotaId,
        estado: 'PROGRAMADA',
        disparadorTipo: 'HITO_CRONOGRAMA',
        ...conSenaPagada,
      },
      select: { id: true },
    });
    if (c) await this.habilitarEnBarrido(c.id);
  }

  /** CA-6.2: Administración marca cumplido el hito de evento de la cuota. */
  async hitoCumplido(u: UsuarioActual, cuotaId: string) {
    const c = await this.prisma.cuota.findUnique({ where: { id: cuotaId } });
    if (!c) throw new ErrorNegocio('NO_ENCONTRADO');
    if (c.disparadorTipo !== 'HITO_EVENTO')
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'La cuota no se habilita por un hito de evento',
      );
    siguiente(c.estado, 'habilitar');
    const sena = await this.prisma.cuota.count({
      where: { presupuestoId: c.presupuestoId, esSena: true, estado: 'PAGADA' },
    });
    if (!sena)
      throw new ErrorNegocio(
        'CUOTA_NO_HABILITADA',
        'La seña todavía no está paga',
      );
    const hecha = await this.habilitar(cuotaId, (tx) =>
      this.auditoria.registrar(
        {
          accion: 'HITO_CUMPLIDO',
          usuarioId: u.id,
          entidad: 'cuota',
          entidadId: cuotaId,
          obraId: c.obraId ?? undefined,
          detalle: { hito: hitoDe(c), numero: c.numero },
        },
        tx,
      ),
    );
    return vistaCuota(hecha);
  }
}
