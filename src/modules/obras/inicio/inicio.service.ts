import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoObras, esCliente } from '../acceso.js';
import { AvisosObra } from '../avisos.js';
import { CambiosDeEstado } from '../cambios.js';
import { EVENTOS_OBRAS, type EventoObra } from '../eventos.js';
import {
  CRONOGRAMA_ARMADO,
  type CronogramaArmadoPort,
  DISENO_CERRADO,
  type DisenoCerradoPort,
  TAREAS_ASIGNADAS,
  type TareasAsignadasPort,
} from '../puertos/puertos.js';
import { vistaObra } from '../vistas.js';
import { evaluarCondiciones } from './condiciones.js';

type Tx = Prisma.TransactionClient;

/** RF-5: condiciones de inicio e inicio de la obra (solo la Arquitecta, regla 1). */
@Injectable()
export class InicioObras {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly acceso: AccesoObras,
    private readonly cambios: CambiosDeEstado,
    private readonly avisos: AvisosObra,
    @Inject(CRONOGRAMA_ARMADO)
    private readonly cronograma: CronogramaArmadoPort,
    @Inject(TAREAS_ASIGNADAS) private readonly tareas: TareasAsignadasPort,
    @Inject(DISENO_CERRADO) private readonly diseno: DisenoCerradoPort,
  ) {}

  private async evaluar(obra: {
    id: string;
    presupuestoId: string;
    tieneDiseno: boolean;
  }) {
    const [sena, cronogramaArmado, tareasAsignadas, disenoAprobado] =
      await Promise.all([
        this.prisma.cuota.findFirst({
          where: {
            presupuestoId: obra.presupuestoId,
            esSena: true,
            estado: 'PAGADA',
          },
          select: { id: true },
        }),
        this.cronograma.armado(obra.id),
        this.tareas.todasAsignadasYAceptadas(obra.id),
        obra.tieneDiseno ? this.diseno.aprobado(obra.id) : true,
      ]);
    return evaluarCondiciones(obra.id, obra.tieneDiseno, {
      senaValidada: Boolean(sena),
      cronogramaArmado,
      tareasAsignadas,
      disenoAprobado,
    });
  }

  /** CA-5.1: las ve el personal de la obra, no el cliente ni el contratista. */
  async condiciones(u: UsuarioActual, obraId: string) {
    const obra = await this.acceso.obra(u, obraId);
    if (esCliente(u) || u.perfil === 'CONTRATISTA')
      throw new ErrorNegocio('SIN_PERMISO');
    return this.evaluar(obra);
  }

  /** CA-5.3: En curso, ObraIniciada (006 congela la línea base) y avisos. */
  async iniciar(u: UsuarioActual, obraId: string, version: number) {
    const obra = await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    if (obra.version !== version) throw new ErrorNegocio('OBRA_MODIFICADA');
    const r = await this.evaluar(obra);
    // Primero la transición: una obra ya iniciada responde TRANSICION_INVALIDA.
    if (obra.estado === 'PENDIENTE_DE_INICIO' && !r.puedeIniciar)
      throw new ErrorNegocio('CONDICIONES_INICIO_INCUMPLIDAS', undefined, {
        condiciones: r.condiciones,
      });
    await this.prisma.$transaction(async (tx) => {
      await this.cambios.transicionar(
        tx,
        obra,
        'iniciar',
        { usuarioId: u.id },
        { fechaInicio: new Date() },
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_OBRAS.iniciada,
        key: `obra-${obra.id}`,
        payload: {
          obraId: obra.id,
          presupuestoId: obra.presupuestoId,
          clienteId: obra.clienteId,
        } satisfies EventoObra,
      });
    });
    this.outbox.notify();
    await this.avisos.avisar('OBRA_INICIADA', obra);
    return vistaObra(
      await this.prisma.obra.findUniqueOrThrow({ where: { id: obraId } }),
    );
  }
}
