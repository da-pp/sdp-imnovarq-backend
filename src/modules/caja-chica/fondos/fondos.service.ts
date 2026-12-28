import { Inject, Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { aDia, aFecha } from '../../cronograma/dias.js';
import { hoyDe } from '../../legajos/vistas.js';
import {
  esUuid,
  exigirAdministracion,
  exigirFechaPasada,
  exigirLectura,
  PERFILES_RESPONSABLE,
  responsableValido,
  type Tx,
  veTodo,
} from '../acceso.js';
import { exigirComprobante } from '../archivos/registro.js';
import { type MovimientoCsv, rendicionCsv } from '../dominio/csv.js';
import type {
  CambioResponsable,
  NuevaAmpliacion,
  NuevoFondo,
} from '../esquemas.js';
import {
  bloquearFondo,
  bloquearObraCompartida,
  exigirObraConCarga,
} from '../transiciones.js';
import {
  type AmpliacionConDetalle,
  ampliacionVista,
  type FondoConRendicion,
  fondoDeListaVista,
  INCLUDE_AMPLIACION,
  INCLUDE_LISTA,
  INCLUDE_MOVIMIENTOS,
  INCLUDE_RENDICION,
  pesos,
  rendicionVista,
  resumenDe,
} from '../vistas.js';

const nombreDe = (p: { nombre: string; apellido: string }) =>
  `${p.nombre} ${p.apellido}`;

/** Choque con un índice único de Prisma (P2002) sobre la columna indicada. */
const choqueUnico = (e: unknown, columna: string) => {
  const err = e as { code?: string; meta?: unknown; message?: string };
  return (
    err.code === 'P2002' &&
    JSON.stringify(err.meta ?? err.message ?? '').includes(columna)
  );
};

/**
 * Fondos de caja chica (RF-1, RF-5; plan §6.1): asignación con comprobante,
 * ampliaciones, cambio de responsable, lista, rendición, CSV y comprobantes.
 * Nada se edita ni se borra salvo el responsable (H3, H9).
 */
@Injectable()
export class FondosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly archivos: ArchivosService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** H17: usuarios activos que pueden ser responsables (regla 6). */
  async responsablesPosibles(u: UsuarioActual) {
    exigirAdministracion(u);
    const us = await this.prisma.usuario.findMany({
      where: { estado: 'ACTIVA', perfil: { in: [...PERFILES_RESPONSABLE] } },
      select: { id: true, nombre: true, apellido: true, perfil: true },
      orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }, { id: 'asc' }],
    });
    return us.map((x) => ({
      id: x.id,
      nombre: x.nombre,
      apellido: x.apellido,
      perfil: x.perfil as (typeof PERFILES_RESPONSABLE)[number],
    }));
  }

  /** CA-1.1, CA-1.3, CA-1.4. Idempotente por `id`. */
  async asignar(u: UsuarioActual, f: NuevoFondo, contexto?: ContextoPeticion) {
    exigirAdministracion(u);
    exigirFechaPasada(f.fecha, this.reloj);
    const pedido = {
      obraId: f.obraId,
      responsableId: f.responsableId,
      monto: pesos(f.monto),
      fecha: f.fecha,
      comprobanteId: f.comprobanteId,
    };
    return altaIdempotente({
      id: f.id,
      buscar: (id) =>
        this.prisma.fondoCajaChica.findUnique({
          where: { id },
          include: INCLUDE_RENDICION,
        }),
      igual: (r: FondoConRendicion) =>
        mismoCuerpo(pedido, {
          obraId: r.obraId,
          responsableId: r.responsableId,
          monto: pesos(r.montoInicial),
          fecha: aDia(r.fecha),
          comprobanteId: r.comprobanteArchivoId,
        }),
      publicar: (r) => rendicionVista(r, u),
      crear: async () => {
        try {
          const creado = await this.prisma.$transaction(async (tx) => {
            exigirObraConCarga(await bloquearObraCompartida(tx, f.obraId));
            await this.siYaTieneFondo(tx, f.obraId);
            await responsableValido(tx, f.responsableId);
            await exigirComprobante(tx, f.obraId, f.comprobanteId);
            const r = await tx.fondoCajaChica.create({
              data: {
                id: f.id,
                obraId: f.obraId,
                responsableId: f.responsableId,
                montoInicial: pedido.monto,
                fecha: aFecha(f.fecha),
                comprobanteArchivoId: f.comprobanteId,
                asignadoPor: u.id,
              },
              include: INCLUDE_RENDICION,
            });
            await this.auditoria.registrar(
              {
                accion: 'CAJA_CHICA_FONDO_ASIGNADO',
                usuarioId: u.id,
                contexto,
                entidad: 'fondo-caja-chica',
                entidadId: r.id,
                obraId: f.obraId,
                detalle: {
                  responsableId: f.responsableId,
                  monto: pedido.monto,
                  fecha: f.fecha,
                  comprobanteId: f.comprobanteId,
                },
              },
              tx,
            );
            return r;
          });
          return rendicionVista(creado, u);
        } catch (e) {
          // Alta simultánea en la misma obra: gana una (UNIQUE obra_id, CA-1.3).
          if (choqueUnico(e, 'obra_id'))
            await this.siYaTieneFondo(this.prisma, f.obraId);
          throw e;
        }
      },
    });
  }

  /** CA-1.3: 409 con el fondo existente, para que la web ofrezca ampliarlo. */
  private async siYaTieneFondo(tx: Tx, obraId: string) {
    const existente = await tx.fondoCajaChica.findUnique({
      where: { obraId },
      select: { id: true },
    });
    if (existente)
      throw new ErrorNegocio('FONDO_EXISTENTE', undefined, {
        detalle: { fondoId: existente.id },
      });
  }

  /** CA-1.2, CA-1.4. Idempotente por `id`. */
  async ampliar(
    u: UsuarioActual,
    fondoId: string,
    a: NuevaAmpliacion,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    exigirFechaPasada(a.fecha, this.reloj);
    const fondo = await this.prisma.fondoCajaChica.findUnique({
      where: { id: fondoId },
      select: { id: true, obraId: true },
    });
    if (!fondo) throw new ErrorNegocio('NO_ENCONTRADO');
    const pedido = {
      fondoId,
      monto: pesos(a.monto),
      fecha: a.fecha,
      comprobanteId: a.comprobanteId,
      nota: a.nota ?? null,
    };
    const publicar = async (r: AmpliacionConDetalle, tx: Tx = this.prisma) => ({
      ampliacion: ampliacionVista(r),
      resumen: resumenDe(
        await tx.fondoCajaChica.findUniqueOrThrow({
          where: { id: r.fondoId },
          include: INCLUDE_MOVIMIENTOS,
        }),
      ),
    });
    return altaIdempotente({
      id: a.id,
      buscar: (id) =>
        this.prisma.ampliacionCajaChica.findUnique({
          where: { id },
          include: INCLUDE_AMPLIACION,
        }),
      igual: (r: AmpliacionConDetalle) =>
        mismoCuerpo(pedido, {
          fondoId: r.fondoId,
          monto: pesos(r.monto),
          fecha: aDia(r.fecha),
          comprobanteId: r.comprobanteArchivoId,
          nota: r.nota,
        }),
      publicar: (r) => publicar(r),
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          exigirObraConCarga(await bloquearObraCompartida(tx, fondo.obraId));
          await bloquearFondo(tx, fondoId);
          await exigirComprobante(tx, fondo.obraId, a.comprobanteId);
          const r = await tx.ampliacionCajaChica.create({
            data: {
              id: a.id,
              fondoId,
              monto: pedido.monto,
              fecha: aFecha(a.fecha),
              comprobanteArchivoId: a.comprobanteId,
              nota: pedido.nota,
              registradaPor: u.id,
            },
            include: INCLUDE_AMPLIACION,
          });
          await this.auditoria.registrar(
            {
              accion: 'CAJA_CHICA_FONDO_AMPLIADO',
              usuarioId: u.id,
              contexto,
              entidad: 'ampliacion-caja-chica',
              entidadId: r.id,
              obraId: fondo.obraId,
              detalle: {
                fondoId,
                monto: pedido.monto,
                fecha: a.fecha,
                comprobanteId: a.comprobanteId,
              },
            },
            tx,
          );
          return publicar(r, tx);
        }),
    });
  }

  /** H3: cambia el responsable (regla 6), en cualquier estado de la obra. */
  async cambiarResponsable(
    u: UsuarioActual,
    fondoId: string,
    c: CambioResponsable,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    const r = await this.prisma.$transaction(async (tx) => {
      const f = await bloquearFondo(tx, fondoId, c.version);
      await responsableValido(tx, c.responsableId);
      const nuevo = await tx.fondoCajaChica.update({
        where: { id: fondoId },
        data: { responsableId: c.responsableId, version: { increment: 1 } },
        include: INCLUDE_RENDICION,
      });
      await this.auditoria.registrar(
        {
          accion: 'CAJA_CHICA_RESPONSABLE_CAMBIADO',
          usuarioId: u.id,
          contexto,
          entidad: 'fondo-caja-chica',
          entidadId: fondoId,
          obraId: f.obraId,
          detalle: {
            antes: { responsableId: f.responsableId },
            despues: { responsableId: c.responsableId },
          },
        },
        tx,
      );
      return nuevo;
    });
    return rendicionVista(r, u);
  }

  /** CA-4.2: Arquitecta y Administración ven todos; el resto, los suyos. */
  async listar(u: UsuarioActual) {
    const fs = await this.prisma.fondoCajaChica.findMany({
      where: veTodo(u) ? {} : { responsableId: u.id },
      include: INCLUDE_LISTA,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return fs.map(fondoDeListaVista);
  }

  private async fondoDeObra(u: UsuarioActual, obraId: string) {
    const f = esUuid(obraId)
      ? await this.prisma.fondoCajaChica.findUnique({
          where: { obraId },
          include: INCLUDE_RENDICION,
        })
      : null;
    if (!f) throw new ErrorNegocio('NO_ENCONTRADO');
    exigirLectura(u, f);
    return f;
  }

  /** CA-5.1, CA-5.2. */
  async rendicion(u: UsuarioActual, obraId: string) {
    return rendicionVista(await this.fondoDeObra(u, obraId), u);
  }

  /** CA-5.1, H16: CSV con una fila por movimiento y los totales al final. */
  async csv(u: UsuarioActual, obraId: string) {
    const f = await this.fondoDeObra(u, obraId);
    const conceptos = new Map(f.gastos.map((g) => [g.id, g.concepto]));
    const movimientos: MovimientoCsv[] = [
      {
        tipo: 'ASIGNACION',
        fecha: aDia(f.fecha),
        orden: f.createdAt.toISOString(),
        concepto: null,
        proveedor: null,
        estado: null,
        motivo: null,
        monto: pesos(f.montoInicial),
        cargadoPor: nombreDe(f.asignador),
        reintegro: null,
      },
      ...f.ampliaciones.map((a): MovimientoCsv => ({
        tipo: 'AMPLIACION',
        fecha: aDia(a.fecha),
        orden: a.createdAt.toISOString(),
        concepto: a.nota,
        proveedor: null,
        estado: null,
        motivo: null,
        monto: pesos(a.monto),
        cargadoPor: nombreDe(a.registrador),
        reintegro: null,
      })),
      ...f.gastos.map((g): MovimientoCsv => ({
        tipo: 'GASTO',
        fecha: aDia(g.fecha),
        orden: g.createdAt.toISOString(),
        concepto: g.concepto,
        proveedor: g.proveedor,
        estado: g.estado,
        motivo: g.motivo,
        monto: pesos(g.monto),
        cargadoPor: nombreDe(g.cargador),
        reintegro: g.reintegroId,
      })),
      ...f.reintegros.map((r): MovimientoCsv => ({
        tipo: 'REINTEGRO',
        fecha: aDia(r.fecha),
        orden: r.createdAt.toISOString(),
        concepto: `Gastos: ${r.gastos.map((g) => conceptos.get(g.id) ?? g.id).join(', ')}`,
        proveedor: null,
        estado: null,
        motivo: null,
        monto: pesos(r.monto),
        cargadoPor: nombreDe(r.registrador),
        reintegro: r.id,
      })),
    ];
    return {
      nombre: `caja-chica-${obraId}-${hoyDe(this.reloj)}.csv`,
      contenido: rendicionCsv(movimientos, resumenDe(f)),
    };
  }

  /** Comprobante de la asignación, con el alcance del fondo. */
  async comprobanteFondo(u: UsuarioActual, id: string) {
    const f = esUuid(id)
      ? await this.prisma.fondoCajaChica.findUnique({ where: { id } })
      : null;
    if (!f) throw new ErrorNegocio('NO_ENCONTRADO');
    exigirLectura(u, f);
    return this.archivos.abrir(f.comprobanteArchivoId);
  }

  /** Comprobante de una ampliación, con el alcance del fondo. */
  async comprobanteAmpliacion(u: UsuarioActual, id: string) {
    const a = esUuid(id)
      ? await this.prisma.ampliacionCajaChica.findUnique({
          where: { id },
          include: { fondo: { select: { responsableId: true } } },
        })
      : null;
    if (!a) throw new ErrorNegocio('NO_ENCONTRADO');
    exigirLectura(u, a.fondo);
    return this.archivos.abrir(a.comprobanteArchivoId);
  }

  /** Comprobante de un reintegro, con el alcance del fondo. */
  async comprobanteReintegro(u: UsuarioActual, id: string) {
    const r = esUuid(id)
      ? await this.prisma.reintegroCajaChica.findUnique({
          where: { id },
          include: { fondo: { select: { responsableId: true } } },
        })
      : null;
    if (!r) throw new ErrorNegocio('NO_ENCONTRADO');
    exigirLectura(u, r.fondo);
    return this.archivos.abrir(r.comprobanteArchivoId);
  }
}
