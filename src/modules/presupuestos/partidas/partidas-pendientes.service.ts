import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AlcanceClientes } from '../../clientes/alcance.js';
import { AceptacionService } from '../../publico/presupuestos/aceptacion.service.js';
import type { Aceptacion } from '../../publico/presupuestos/esquemas.js';
import { PublicoService } from '../../publico/presupuestos/publico.service.js';
import { cargar } from '../carga.js';

type Tx = Prisma.TransactionClient;

/**
 * RF-19: el cliente acepta desde su portal partidas que quedaron Pendiente,
 * mientras estén vigentes, con el mismo registro de aceptación (CA-19.1).
 * Lo aceptado espera de nuevo que la Arquitecta confirme el plan (CA-10.4).
 */
@Injectable()
export class PartidasPendientesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly alcance: AlcanceClientes,
    private readonly publico: PublicoService,
    private readonly aceptacion: AceptacionService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  async aceptar(
    presupuestoId: string,
    d: Aceptacion,
    contexto: ContextoPeticion,
    u: UsuarioActual,
  ) {
    if (!d.aceptaTerminos) throw new ErrorNegocio('TERMINOS_REQUERIDOS');
    const visible = await this.prisma.presupuesto.findFirst({
      where: {
        id: presupuestoId,
        clienteId: { in: await this.alcance.propias(u) },
      },
      select: { id: true },
    });
    if (!visible) throw new ErrorNegocio('NO_ENCONTRADO');

    await this.prisma.$transaction(async (tx) => {
      const [fila] = await tx.$queryRaw<{ estado: string }[]>`
        SELECT estado::text FROM presupuestos
        WHERE id = ${presupuestoId}::uuid FOR UPDATE`;
      const p = await cargar(tx, presupuestoId);
      const quien = await this.publico.exigirIdentidad(tx, p.clienteId, u);
      if (fila?.estado !== 'ACEPTADO' || p.tipo !== 'ENCARGO')
        throw new ErrorNegocio('TRANSICION_INVALIDA');
      const ids = this.aceptacion.partidasElegidas(p, d.partidas);
      const elegidas = p.partidas.filter((x) => ids.includes(x.id));
      if (elegidas.some((x) => x.estado !== 'PENDIENTE'))
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Hay partidas ya aceptadas',
        );
      const ahora = this.reloj.ahora();
      if (elegidas.some((x) => !x.venceEn || x.venceEn <= ahora))
        throw new ErrorNegocio('PARTIDA_VENCIDA');
      const { count } = await tx.partida.updateMany({
        where: { id: { in: ids }, presupuestoId, estado: 'PENDIENTE' },
        data: { estado: 'ACEPTADA' },
      });
      if (count !== ids.length) throw new ErrorNegocio('TRANSICION_INVALIDA');
      await tx.presupuesto.update({
        where: { id: presupuestoId },
        data: { planPendiente: true },
      });
      await this.aceptacion.registrar(
        tx,
        p,
        ids,
        quien.usuarioId,
        contexto,
        true,
      );
    });
    this.outbox.notify();
    const p = await cargar(this.prisma, presupuestoId);
    await this.publico.avisarArquitecta('PRESUPUESTO_ACEPTADO', p);
    // El plan vuelve a quedar pendiente de confirmar (CA-10.4).
    return {
      estado: 'ACEPTADO' as const,
      siguiente: 'ESPERAR_PLAN' as const,
      planPendiente: true,
    };
  }
}
