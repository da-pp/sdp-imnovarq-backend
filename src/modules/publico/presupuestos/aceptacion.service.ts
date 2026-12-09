import { Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  codigoDe,
  type PresupuestoCompleto,
} from '../../presupuestos/carga.js';
import { EVENTOS_PRESUPUESTO } from '../../presupuestos/eventos.js';
import { clausulasResueltas } from '../../presupuestos/vistas/arquitecta.js';
import type { Aceptacion } from './esquemas.js';
import { PublicoService } from './publico.service.js';

type Tx = Prisma.TransactionClient;

/** Lo que el cliente aceptó, tal como lo leyó (CA-15.1). */
export function textoDeTerminos(p: PresupuestoCompleto) {
  return [
    `Acepto el presupuesto ${codigoDe(p)} y sus condiciones.`,
    ...clausulasResueltas(p).map((c) => `${c.titulo}: ${c.textoFinal}`),
  ].join('\n');
}

/**
 * Aceptación (RF-15): total en una obra, por partidas en un encargo, con
 * términos, IP y User-Agent. Gana una sola respuesta: la transición es
 * condicionada sobre la fila bloqueada (plan §4.5).
 */
@Injectable()
export class AceptacionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly outbox: Outbox<Tx>,
    private readonly publico: PublicoService,
  ) {}

  async aceptar(
    token: string,
    d: Aceptacion,
    contexto: ContextoPeticion,
    u?: UsuarioActual,
  ) {
    if (!d.aceptaTerminos) throw new ErrorNegocio('TERMINOS_REQUERIDOS');
    const p = await this.publico.porToken(token);
    const partidas = this.partidasElegidas(p, d.partidas);

    const r = await this.prisma.$transaction(async (tx) => {
      const quien = await this.publico.exigirIdentidad(tx, p.clienteId, u);
      await this.publico.exigirAbierto(tx, p.id);
      const parcial =
        p.tipo === 'ENCARGO' && partidas.length < p.partidas.length;
      await tx.presupuesto.update({
        where: { id: p.id },
        data: { estado: 'ACEPTADO', planPendiente: parcial },
      });
      if (partidas.length)
        await tx.partida.updateMany({
          where: { id: { in: partidas }, presupuestoId: p.id },
          data: { estado: 'ACEPTADA' },
        });
      const aceptacion = await this.registrar(
        tx,
        p,
        partidas,
        quien.usuarioId,
        contexto,
        parcial,
      );
      await this.reactivarFicha(
        tx,
        p.clienteId,
        quien.conCuenta,
        quien.usuarioId,
      );
      return { aceptacion, conCuenta: quien.conCuenta, parcial };
    });
    this.outbox.notify();
    await this.publico.avisarArquitecta('PRESUPUESTO_ACEPTADO', p);
    // CA-10.4: con aceptación parcial, la seña espera que la Arquitecta
    // confirme el plan recalculado (evento presupuesto.plan-confirmado).
    return {
      estado: 'ACEPTADO' as const,
      siguiente: !r.conCuenta
        ? ('CREAR_CUENTA' as const)
        : r.parcial
          ? ('ESPERAR_PLAN' as const)
          : ('SUBIR_SENA' as const),
      planPendiente: r.parcial,
    };
  }

  /** Encargo: al menos una partida y todas del presupuesto; obra: ninguna. */
  partidasElegidas(p: PresupuestoCompleto, elegidas?: string[]) {
    if (p.tipo === 'OBRA') return [];
    const ids = [...new Set(elegidas ?? [])];
    if (!ids.length) throw new ErrorNegocio('SIN_PARTIDAS_ACEPTADAS');
    const propias = new Set(p.partidas.map((x) => x.id));
    if (ids.some((id) => !propias.has(id)))
      throw new ErrorNegocio(
        'VALIDACION',
        'Hay partidas que no son de este presupuesto',
      );
    return ids;
  }

  /** Aceptación, auditoría y evento PresupuestoAceptado (outbox). */
  async registrar(
    tx: Tx,
    p: PresupuestoCompleto,
    partidas: string[],
    usuarioId: string | null,
    contexto: ContextoPeticion,
    planPendiente = false,
  ) {
    const aceptacion = await tx.aceptacion.create({
      data: {
        presupuestoId: p.id,
        version: p.version,
        partidaIds: partidas,
        usuarioId,
        ip: contexto.ip ?? 'desconocida',
        userAgent: contexto.userAgent ?? 'desconocido',
        terminosTexto: textoDeTerminos(p),
      },
    });
    await this.auditoria.registrar(
      {
        accion: 'PRESUPUESTO_ACEPTADO',
        usuarioId,
        contexto,
        entidad: 'presupuesto',
        entidadId: p.id,
        detalle: { version: p.version, partidas: partidas.length },
      },
      tx,
    );
    await this.outbox.add(tx, {
      topic: EVENTOS_PRESUPUESTO.aceptado,
      key: p.id,
      payload: {
        presupuestoId: p.id,
        version: p.version,
        partidas,
        esAdicional: p.obraId != null,
        aceptacionId: aceptacion.id,
        // La spec 004 habilita la seña recién con presupuesto.plan-confirmado.
        planPendiente,
      },
    });
    return aceptacion;
  }

  /** D-023: aceptar reactiva una ficha inactiva (Potencial sin cuenta, Activo con). */
  private async reactivarFicha(
    tx: Tx,
    clienteId: string,
    conCuenta: boolean,
    usuarioId: string | null,
  ) {
    const { count } = await tx.cliente.updateMany({
      where: { id: clienteId, estado: 'INACTIVO' },
      data: {
        estado: conCuenta ? 'ACTIVO' : 'POTENCIAL',
        motivoInactivacion: null,
      },
    });
    if (count)
      await this.auditoria.registrar(
        {
          accion: 'CLIENTE_REACTIVADO',
          usuarioId,
          entidad: 'cliente',
          entidadId: clienteId,
          detalle: {
            antes: 'INACTIVO',
            despues: conCuenta ? 'ACTIVO' : 'POTENCIAL',
            motivo: 'presupuesto aceptado',
          },
        },
        tx,
      );
  }
}
