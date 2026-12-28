import { Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente } from '../../../common/idempotencia.js';
import { enmascararCbu } from '../../../common/privacidad/enmascarar.js';
import type { CambioCbu } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import {
  AuditoriaService,
  type AccionAuditoria,
} from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoLegajos, esUuid, exigirAdministracion } from '../acceso.js';
import { transicionCambioCbu } from '../dominio/estados.js';
import type {
  FiltroCambiosCbu,
  RechazoCambioCbu,
  SolicitudCambioCbu,
} from '../esquemas.js';
import {
  claveLegajo,
  EVENTOS_LEGAJOS,
  type EventoCbuResuelto,
  type EventoCbuSolicitado,
} from '../eventos.js';
import {
  bloquearCambioCbu,
  bloquearLegajo,
  exigir,
  type Tx,
} from '../transiciones.js';
import { cambioCbuVista } from '../vistas.js';

/** Detalle de auditoría con CBU y alias enmascarados (regla 5). */
const detalleEnmascarado = (c: CambioCbu) => ({
  legajoId: c.legajoId,
  cbuAnterior: enmascararCbu(c.cbuAnterior),
  aliasAnterior: enmascararCbu(c.aliasAnterior),
  cbuNuevo: enmascararCbu(c.cbuNuevo),
  aliasNuevo: enmascararCbu(c.aliasNuevo),
});

/**
 * Cambios de CBU (CA-4.2, regla 3, H9): el contratista pide, Administración
 * confirma o rechaza. Hasta confirmarlo, el legajo conserva la cuenta anterior.
 */
@Injectable()
export class CambiosCbuService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoLegajos,
  ) {}

  private async auditar(
    tx: Tx,
    accion: AccionAuditoria,
    u: UsuarioActual,
    c: CambioCbu,
    contexto?: ContextoPeticion,
  ) {
    await this.auditoria.registrar(
      {
        accion,
        usuarioId: u.id,
        contexto,
        entidad: 'cambio-cbu',
        entidadId: c.id,
        detalle: detalleEnmascarado(c),
      },
      tx,
    );
  }

  /** La cuenta nueva reemplaza a la anterior entera: lo que no viene queda vacío. */
  async solicitar(
    u: UsuarioActual,
    s: SolicitudCambioCbu,
    contexto?: ContextoPeticion,
  ) {
    if (u.perfil !== 'CONTRATISTA') throw new ErrorNegocio('SIN_PERMISO');
    const legajo = await this.acceso.propio(u);
    const cbuNuevo = s.cbu ?? null;
    const aliasNuevo = s.alias ?? null;
    return altaIdempotente({
      id: s.id,
      buscar: (id) => this.prisma.cambioCbu.findUnique({ where: { id } }),
      igual: (r) =>
        r.legajoId === legajo.id &&
        r.solicitadoPor === u.id &&
        r.cbuNuevo === cbuNuevo &&
        r.aliasNuevo === aliasNuevo,
      publicar: cambioCbuVista,
      crear: async () => {
        const cambio = await this.prisma.$transaction(async (tx) => {
          // El bloqueo del legajo ordena los pedidos: a lo sumo uno pendiente.
          const l = await bloquearLegajo(tx, legajo.id);
          const pendiente = await tx.cambioCbu.count({
            where: { legajoId: l.id, estado: 'PENDIENTE' },
          });
          if (pendiente) throw new ErrorNegocio('CAMBIO_CBU_PENDIENTE');
          const c = await tx.cambioCbu.create({
            data: {
              id: s.id,
              legajoId: l.id,
              cbuAnterior: l.cbu,
              aliasAnterior: l.aliasCbu,
              cbuNuevo,
              aliasNuevo,
              solicitadoPor: u.id,
            },
          });
          await this.auditar(tx, 'CBU_CAMBIO_SOLICITADO', u, c, contexto);
          await this.outbox.add(tx, {
            topic: EVENTOS_LEGAJOS.cbuSolicitado,
            key: claveLegajo(l.id),
            payload: {
              cambioId: c.id,
              legajoId: l.id,
            } satisfies EventoCbuSolicitado,
          });
          return c;
        });
        this.outbox.notify();
        return cambioCbuVista(cambio);
      },
    });
  }

  /** Administración: con el CBU anterior y el nuevo completos. */
  async listar(u: UsuarioActual, f: FiltroCambiosCbu) {
    exigirAdministracion(u);
    const cs = await this.prisma.cambioCbu.findMany({
      where: { ...(f.estado && { estado: f.estado }) },
      include: {
        legajo: {
          select: {
            usuario: { select: { id: true, nombre: true, apellido: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return cs.map(({ legajo, ...c }) => ({
      ...cambioCbuVista(c),
      // D-015: se copian los campos para no devolver tipos de Prisma (T025).
      usuario: {
        id: legajo.usuario.id,
        nombre: legajo.usuario.nombre,
        apellido: legajo.usuario.apellido,
      },
    }));
  }

  /**
   * PENDIENTE → CONFIRMADO o RECHAZADO. Bloquea primero el legajo y después
   * el cambio (el mismo orden que el pedido y la edición).
   */
  private async resolver(
    u: UsuarioActual,
    id: string,
    accion: 'CONFIRMAR' | 'RECHAZAR',
    motivo: string | null,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    const previo = esUuid(id)
      ? await this.prisma.cambioCbu.findUnique({ where: { id } })
      : null;
    if (!previo) throw new ErrorNegocio('NO_ENCONTRADO');
    const resuelto = await this.prisma.$transaction(async (tx) => {
      await bloquearLegajo(tx, previo.legajoId);
      const c = await bloquearCambioCbu(tx, id);
      const estado = exigir(
        transicionCambioCbu(accion, c.estado, 'ADM'),
        accion === 'CONFIRMAR'
          ? 'confirmar el cambio de CBU'
          : 'rechazar el cambio de CBU',
      );
      if (estado === 'CONFIRMADO')
        await tx.legajo.update({
          where: { id: c.legajoId },
          data: {
            cbu: c.cbuNuevo,
            aliasCbu: c.aliasNuevo,
            version: { increment: 1 },
          },
        });
      const r = await tx.cambioCbu.update({
        where: { id },
        data: {
          estado,
          resueltoPor: u.id,
          resueltoEn: new Date(),
          motivoRechazo: motivo,
        },
      });
      await this.auditar(
        tx,
        estado === 'CONFIRMADO'
          ? 'CBU_CAMBIO_CONFIRMADO'
          : 'CBU_CAMBIO_RECHAZADO',
        u,
        r,
        contexto,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_LEGAJOS.cbuResuelto,
        key: claveLegajo(c.legajoId),
        payload: {
          cambioId: id,
          legajoId: c.legajoId,
          resultado: estado === 'CONFIRMADO' ? 'CONFIRMADO' : 'RECHAZADO',
        } satisfies EventoCbuResuelto,
      });
      return r;
    });
    this.outbox.notify();
    return cambioCbuVista(resuelto);
  }

  /** CA-4.2: aplica la cuenta nueva al legajo. */
  confirmar(u: UsuarioActual, id: string, contexto?: ContextoPeticion) {
    return this.resolver(u, id, 'CONFIRMAR', null, contexto);
  }

  rechazar(
    u: UsuarioActual,
    id: string,
    c: RechazoCambioCbu,
    contexto?: ContextoPeticion,
  ) {
    return this.resolver(u, id, 'RECHAZAR', c.motivo, contexto);
  }
}
