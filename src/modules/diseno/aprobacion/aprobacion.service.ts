import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoDiseno } from '../acceso.js';
import { estadoDelDiseno } from '../dominio/cierre.js';
import { transicionAmbiente, transicionVersion } from '../dominio/estados.js';
import type {
  Aprobacion,
  Exclusion,
  Inclusion,
  Reapertura,
} from '../esquemas.js';
import {
  claveAmbiente,
  claveObra,
  EVENTOS_DISENO,
  type EventoAmbiente,
  type EventoDisenoObra,
} from '../eventos.js';
import {
  ambientesDelChecklist,
  bloquearAmbiente,
  bloquearObra,
  bloquearVersion,
  cambiarVersion,
  exigir,
  type Tx,
} from '../transiciones.js';

/** Texto de la constancia que el cliente confirma (CA-6.2). */
export const textoConstancia = (d: {
  numero: number;
  ambiente: string;
  obra: string;
}) =>
  `Apruebo la versión ${d.numero} del diseño de «${d.ambiente}» de la obra «${d.obra}». Entiendo que, una vez aprobado, el ambiente solo se reabre con un adicional.`;

/**
 * Aprobación y cierre del diseño (RF-6), "Sin diseño" (H1) y reapertura por
 * adicional (RF-8). Bloquean la obra y el ambiente: el cierre se decide con
 * todos los ambientes a la vista.
 */
@Injectable()
export class AprobacionDiseno {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoDiseno,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  private async vista(ambienteId: string) {
    const a = await this.prisma.ambienteDiseno.findUniqueOrThrow({
      where: { id: ambienteId },
      include: { obra: { select: { disenoCerradoEn: true } } },
    });
    return {
      id: a.id,
      nombre: a.nombre,
      estado: a.estado,
      version: a.version,
      disenoCerrado: a.obra.disenoCerradoEn !== null,
    };
  }

  /** CA-6.3: con todos los ambientes aprobados o "Sin diseño", cierra el diseño. */
  private async cerrarSiCorresponde(
    tx: Tx,
    obra: { id: string; clienteId: string; disenadorId: string | null },
  ) {
    const [nombres, filas] = await Promise.all([
      ambientesDelChecklist(tx, obra.id),
      tx.ambienteDiseno.findMany({
        where: { obraId: obra.id },
        select: { nombre: true, estado: true },
      }),
    ]);
    if (!estadoDelDiseno(nombres, filas).cerrable) return false;
    await tx.obra.update({
      where: { id: obra.id },
      data: { disenoCerradoEn: this.reloj.ahora(), version: { increment: 1 } },
    });
    await this.eventoObra(tx, EVENTOS_DISENO.cerrado, {
      obraId: obra.id,
      clienteId: obra.clienteId,
      disenadorId: obra.disenadorId,
    });
    return true;
  }

  /** CA-6.2 a 6.4: el cliente aprueba la versión lista; deja la constancia. */
  async aprobar(
    u: UsuarioActual,
    versionId: string,
    d: Aprobacion,
    contexto?: ContextoPeticion,
  ) {
    const { version, obra, rol } = await this.acceso.version(u, versionId);
    this.acceso.exigirEscritura(obra);
    const ahora = this.reloj.ahora();
    await this.prisma.$transaction(async (tx) => {
      const o = await bloquearObra(tx, obra.id);
      const a = await bloquearAmbiente(tx, version.ambienteId);
      if (a.estado !== 'ABIERTO') throw new ErrorNegocio('AMBIENTE_CERRADO');
      const v = await bloquearVersion(tx, versionId, d.version);
      const destino = exigir(
        transicionVersion('APROBAR', v.estado, rol),
        'aprobar la versión',
      );
      if (!v.listaParaAprobarEn)
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'El Diseñador todavía no la marcó lista para aprobar',
        );
      await cambiarVersion(tx, v, destino, {
        usuarioId: u.id,
        extra: { respuestaClienteEn: ahora },
      });
      const ambiente = exigir(
        transicionAmbiente('APROBAR', a.estado, rol),
        'aprobar el ambiente',
      );
      await tx.ambienteDiseno.update({
        where: { id: a.id },
        data: {
          estado: ambiente,
          versionAprobadaId: v.id,
          aprobadoEn: ahora,
          version: { increment: 1 },
        },
      });
      await tx.aprobacionDiseno.create({
        data: {
          obraId: o.id,
          ambienteId: a.id,
          versionId: v.id,
          usuarioId: u.id,
          ip: contexto?.ip ?? '',
          userAgent: contexto?.userAgent ?? '',
          texto: textoConstancia({
            numero: v.numero ?? 0,
            ambiente: a.nombre,
            obra: o.nombre,
          }),
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'DISENO_AMBIENTE_APROBADO',
          usuarioId: u.id,
          contexto,
          entidad: 'ambiente-diseno',
          entidadId: a.id,
          obraId: o.id,
          detalle: { ambiente: a.nombre, versionId: v.id, numero: v.numero },
        },
        tx,
      );
      await this.eventoAmbiente(tx, EVENTOS_DISENO.ambienteAprobado, {
        obraId: o.id,
        ambienteId: a.id,
        versionId: v.id,
        usuarioId: u.id,
      });
      await this.cerrarSiCorresponde(tx, o);
    });
    this.outbox.notify();
    return this.vista(version.ambienteId);
  }

  /** H1: la Arquitecta marca "Sin diseño" un ambiente sin versiones. */
  async excluir(
    u: UsuarioActual,
    obraId: string,
    d: Exclusion,
    contexto?: ContextoPeticion,
  ) {
    const { obra, rol } = await this.acceso.obra(u, obraId);
    this.acceso.exigirRol(rol, 'ARQ');
    this.acceso.exigirEscritura(obra);
    const nombres = await ambientesDelChecklist(this.prisma, obraId);
    if (!nombres.includes(d.ambiente))
      throw new ErrorNegocio(
        'VALIDACION',
        'El ambiente no está en el checklist',
        {
          errores: [
            { campo: 'ambiente', mensaje: 'Elegí un ambiente del checklist' },
          ],
        },
      );
    const ambienteId = await this.prisma.$transaction(async (tx) => {
      const o = await bloquearObra(tx, obraId);
      const fila = await tx.ambienteDiseno.upsert({
        where: { obraId_nombre: { obraId, nombre: d.ambiente } },
        create: { obraId, nombre: d.ambiente },
        update: {},
      });
      const a = await bloquearAmbiente(tx, fila.id, d.version);
      const destino = exigir(
        transicionAmbiente('EXCLUIR', a.estado, rol),
        'excluir el ambiente',
      );
      if (await tx.versionDiseno.count({ where: { ambienteId: a.id } }))
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'El ambiente ya tiene versiones de diseño',
        );
      await tx.ambienteDiseno.update({
        where: { id: a.id },
        data: {
          estado: destino,
          motivoExclusion: d.motivo,
          version: { increment: 1 },
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'DISENO_AMBIENTE_EXCLUIDO',
          usuarioId: u.id,
          contexto,
          entidad: 'ambiente-diseno',
          entidadId: a.id,
          obraId,
          detalle: { ambiente: a.nombre, motivo: d.motivo },
        },
        tx,
      );
      await this.cerrarSiCorresponde(tx, o);
      return a.id;
    });
    this.outbox.notify();
    return this.vista(ambienteId);
  }

  /** Vuelve a incluir un ambiente "Sin diseño" mientras el diseño sigue abierto. */
  async incluir(
    u: UsuarioActual,
    obraId: string,
    d: Inclusion,
    contexto?: ContextoPeticion,
  ) {
    const { obra, rol } = await this.acceso.obra(u, obraId);
    this.acceso.exigirRol(rol, 'ARQ');
    this.acceso.exigirEscritura(obra);
    await this.prisma.$transaction(async (tx) => {
      const o = await bloquearObra(tx, obraId);
      const fila = await tx.ambienteDiseno.findFirst({
        where: { id: d.ambienteId, obraId },
      });
      if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
      if (o.disenoCerradoEn)
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'El diseño está cerrado: reabrilo con un adicional',
        );
      const a = await bloquearAmbiente(tx, fila.id, d.version);
      const destino = exigir(
        transicionAmbiente('INCLUIR', a.estado, rol),
        'incluir el ambiente',
      );
      await tx.ambienteDiseno.update({
        where: { id: a.id },
        data: {
          estado: destino,
          motivoExclusion: null,
          version: { increment: 1 },
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'DISENO_AMBIENTE_INCLUIDO',
          usuarioId: u.id,
          contexto,
          entidad: 'ambiente-diseno',
          entidadId: a.id,
          obraId,
          detalle: { ambiente: a.nombre },
        },
        tx,
      );
    });
    return this.vista(d.ambienteId);
  }

  /**
   * RF-8 (H2): la Arquitecta reabre un ambiente aprobado (o "Sin diseño" con
   * el diseño cerrado) por un adicional aceptado de la obra. La aprobación
   * anterior queda como constancia (CA-8.2).
   */
  async reabrir(
    u: UsuarioActual,
    obraId: string,
    d: Reapertura,
    contexto?: ContextoPeticion,
  ) {
    const { obra, rol } = await this.acceso.obra(u, obraId);
    this.acceso.exigirRol(rol, 'ARQ');
    this.acceso.exigirEscritura(obra);
    const adicional = await this.prisma.presupuesto.findFirst({
      where: { id: d.presupuestoAdicionalId, obraId, estado: 'ACEPTADO' },
      select: { id: true },
    });
    if (!adicional)
      throw new ErrorNegocio(
        'VALIDACION',
        'Hace falta un adicional aceptado de la obra',
        {
          errores: [
            {
              campo: 'presupuestoAdicionalId',
              mensaje: 'Elegí un adicional aceptado de esta obra',
            },
          ],
        },
      );
    const ambienteId = await this.prisma.$transaction(async (tx) => {
      const o = await bloquearObra(tx, obraId);
      const fila = await tx.ambienteDiseno.findUnique({
        where: { obraId_nombre: { obraId, nombre: d.ambiente } },
      });
      if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
      const a = await bloquearAmbiente(tx, fila.id);
      const destino = exigir(
        transicionAmbiente('REABRIR', a.estado, rol),
        'reabrir el ambiente',
      );
      if (a.estado === 'EXCLUIDO' && !o.disenoCerradoEn)
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Con el diseño abierto, volvé a incluirlo sin adicional',
        );
      await tx.ambienteDiseno.update({
        where: { id: a.id },
        data: {
          estado: destino,
          motivoExclusion: null,
          version: { increment: 1 },
        },
      });
      await tx.reaperturaDiseno.create({
        data: {
          ambienteId: a.id,
          presupuestoAdicionalId: adicional.id,
          motivo: d.motivo,
          usuarioId: u.id,
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'DISENO_AMBIENTE_REABIERTO',
          usuarioId: u.id,
          contexto,
          entidad: 'ambiente-diseno',
          entidadId: a.id,
          obraId,
          detalle: {
            ambiente: a.nombre,
            presupuestoAdicionalId: adicional.id,
            motivo: d.motivo,
          },
        },
        tx,
      );
      await this.eventoAmbiente(tx, EVENTOS_DISENO.ambienteReabierto, {
        obraId,
        ambienteId: a.id,
        versionId: a.versionAprobadaId,
        usuarioId: u.id,
      });
      if (o.disenoCerradoEn) {
        await tx.obra.update({
          where: { id: obraId },
          data: { disenoCerradoEn: null, version: { increment: 1 } },
        });
        await this.eventoObra(tx, EVENTOS_DISENO.reabierto, {
          obraId,
          clienteId: o.clienteId,
          disenadorId: o.disenadorId,
        });
      }
      return a.id;
    });
    this.outbox.notify();
    return this.vista(ambienteId);
  }

  private eventoAmbiente(tx: Tx, topico: string, e: EventoAmbiente) {
    return this.outbox.add(tx, {
      topic: topico,
      key: claveAmbiente(e.ambienteId),
      payload: e,
    });
  }

  private eventoObra(tx: Tx, topico: string, e: EventoDisenoObra) {
    return this.outbox.add(tx, {
      topic: topico,
      key: claveObra(e.obraId),
      payload: e,
    });
  }
}
