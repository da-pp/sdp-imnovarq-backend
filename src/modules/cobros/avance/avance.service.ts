import { Controller, Get, Inject, Injectable, Param } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { AccesoCobros } from '../acceso.js';
import { EVENTOS_COBROS } from '../eventos.js';
import type { EventoPago } from '../pagos/registro.js';
import {
  AVANCE_CERTIFICADO,
  type AvanceCertificadoPort,
} from '../puertos/puertos.js';
import * as respuestas from '../respuestas.js';
import { comparar } from './comparacion.js';
import { ParametrosCobros } from './parametros.js';

/** RF-9: ejecutado (AvanceCertificadoPort, spec 007) contra pagado. */
@Injectable()
export class AvanceCobros {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoCobros,
    private readonly parametros: ParametrosCobros,
    @Inject(AVANCE_CERTIFICADO) private readonly avance: AvanceCertificadoPort,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  async calcular(presupuestoId: string) {
    const p = await this.prisma.presupuesto.findUnique({
      where: { id: presupuestoId },
      select: { moneda: true },
    });
    const cuotas = await this.prisma.cuota.findMany({
      where: { presupuestoId },
      select: { monto: true, estado: true },
    });
    if (!p || !cuotas.length) throw new ErrorNegocio('NO_ENCONTRADO');
    const total = cuotas.reduce(
      (s, c) => s + BigInt(c.monto.mul(100).toFixed(0)),
      0n,
    );
    const pagado = cuotas
      .filter((c) => c.estado === 'PAGADA')
      .reduce((s, c) => s + BigInt(c.monto.mul(100).toFixed(0)), 0n);
    const enPesos = (n: bigint) =>
      `${n / 100n}.${String(n % 100n).padStart(2, '0')}`;
    const umbralPct = await this.parametros.umbralAlertaPct();
    return {
      presupuestoId,
      moneda: p.moneda,
      total: enPesos(total),
      pagado: enPesos(pagado),
      umbralPct,
      ...comparar({
        total: enPesos(total),
        pagado: enPesos(pagado),
        ejecutadoPct: await this.avance.avance(presupuestoId),
        umbralPct,
      }),
    };
  }

  /** CA-9.2: la Arquitecta, Administración y el cliente (lo suyo). */
  async ver(u: UsuarioActual, presupuestoId: string) {
    const p = await this.prisma.presupuesto.findUnique({
      where: { id: presupuestoId },
      select: { clienteId: true },
    });
    if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
    await this.acceso.exigirFicha(u, p.clienteId);
    return this.calcular(presupuestoId);
  }

  /** CA-9.3: al registrarse un pago se compara; la 007 avisará también al certificar. */
  @OnOutboxMessage(EVENTOS_COBROS.cuotaPagada, { consumer: 'cobros-avance' })
  async revisar({ cuotaId }: EventoPago): Promise<void> {
    const c = await this.prisma.cuota.findUnique({
      where: { id: cuotaId },
      select: {
        presupuestoId: true,
        presupuesto: { select: { objeto: true } },
      },
    });
    if (!c) return;
    const r = await this.calcular(c.presupuestoId);
    if (!r.alerta) return;
    const arquitectas = await this.prisma.usuario.findMany({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      select: { email: true },
    });
    for (const a of arquitectas)
      await this.notificador.enviar({
        tipo: 'ALERTA_EJECUTADO',
        para: a.email,
        datos: {
          presupuestoId: c.presupuestoId,
          objeto: c.presupuesto.objeto,
          pagadoPct: r.pagadoPct,
          ejecutadoPct: r.ejecutadoPct,
          umbralPct: r.umbralPct,
        },
      });
  }
}

const id = new IdPipe();

@ApiTags('cobros')
@Controller('presupuestos')
export class AvanceController {
  constructor(private readonly avance: AvanceCobros) {}

  @Get(':id/ejecutado-vs-pagado')
  @Requiere('plan-cuotas', 'LEER')
  @Devuelve(respuestas.ejecutadoVsPagado)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      '% ejecutado (avance certificado) contra % pagado, con la alerta por umbral (CA-9.2, CA-9.3)',
  })
  ver(@Param('id', id) presupuestoId: string, @Actual() u: UsuarioActual) {
    return this.avance.ver(u, presupuestoId);
  }
}
