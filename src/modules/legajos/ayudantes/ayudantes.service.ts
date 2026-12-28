import { Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente } from '../../../common/idempotencia.js';
import { errorDeValidacion } from '../../../common/validacion/errores-de-campo.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoLegajos, esUuid } from '../acceso.js';
import { estadoAyudante, transicionAyudante } from '../dominio/estados.js';
import type {
  BajaAyudante,
  EdicionAyudante,
  NuevoAyudante,
} from '../esquemas.js';
import { revocarCredenciales } from '../credenciales/revocacion.js';
import { LegajosService } from '../legajos/legajos.service.js';
import {
  bloquearAyudante,
  bloquearLegajo,
  exigir,
  exigirFoto,
  type Tx,
} from '../transiciones.js';
import { ayudanteVista, INCLUDE_AYUDANTE } from '../vistas.js';

/**
 * Ayudantes de un contratista (RF-2): sin cuenta ni login (CA-2.2). Solo
 * Administración los da de alta, los edita y les da de baja.
 */
@Injectable()
export class AyudantesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoLegajos,
    private readonly archivos: ArchivosService,
    private readonly legajos: LegajosService,
  ) {}

  private async vista(id: string) {
    const a = await this.prisma.ayudante.findUniqueOrThrow({
      where: { id },
      include: INCLUDE_AYUDANTE,
    });
    return ayudanteVista(a, this.legajos.hoy(), true);
  }

  /** CA-2.1: alta con nombre, DNI y foto; la ART va como documento. */
  async alta(
    u: UsuarioActual,
    legajoId: string,
    a: NuevoAyudante,
    contexto?: ContextoPeticion,
  ) {
    const legajo = await this.acceso.deAdministracion(u, legajoId);
    if (legajo.usuario.perfil !== 'CONTRATISTA')
      errorDeValidacion([
        { campo: 'legajo', mensaje: 'solo los contratistas tienen ayudantes' },
      ]);
    return altaIdempotente({
      id: a.id,
      buscar: (id) => this.prisma.ayudante.findUnique({ where: { id } }),
      igual: (r) =>
        r.contratistaLegajoId === legajoId &&
        r.nombre === a.nombre &&
        r.dni === a.dni &&
        r.fotoArchivoId === (a.fotoId ?? null),
      publicar: (r) => this.vista(r.id),
      crear: async () => {
        await this.prisma.$transaction(async (tx) => {
          await bloquearLegajo(tx, legajoId);
          if (a.fotoId) await exigirFoto(tx, legajoId, a.fotoId);
          await tx.ayudante.create({
            data: {
              id: a.id,
              contratistaLegajoId: legajoId,
              nombre: a.nombre,
              dni: a.dni,
              fotoArchivoId: a.fotoId ?? null,
            },
          });
          await this.auditoria.registrar(
            {
              accion: 'AYUDANTE_ALTA',
              usuarioId: u.id,
              contexto,
              entidad: 'ayudante',
              entidadId: a.id,
              detalle: { legajoId },
            },
            tx,
          );
        });
        return this.vista(a.id);
      },
    });
  }

  /** Bloquea el ayudante activo con su versión. */
  private async activo(tx: Tx, legajoId: string, aid: string, version: number) {
    const a = await bloquearAyudante(tx, legajoId, aid, version);
    exigir(
      transicionAyudante('EDITAR', estadoAyudante(a.bajaEn), 'ADM'),
      'editar un ayudante dado de baja',
    );
    return a;
  }

  async editar(
    u: UsuarioActual,
    legajoId: string,
    aid: string,
    c: EdicionAyudante,
    contexto?: ContextoPeticion,
  ) {
    await this.acceso.deAdministracion(u, legajoId);
    await this.prisma.$transaction(async (tx) => {
      const a = await this.activo(tx, legajoId, aid, c.version);
      const campos: string[] = [];
      if (c.nombre !== undefined && c.nombre !== a.nombre)
        campos.push('nombre');
      if (c.dni !== undefined && c.dni !== a.dni) campos.push('dni');
      if (c.fotoId !== undefined && c.fotoId !== a.fotoArchivoId) {
        if (c.fotoId) await exigirFoto(tx, legajoId, c.fotoId);
        campos.push('fotoId');
      }
      if (!campos.length) return;
      await tx.ayudante.update({
        where: { id: aid },
        data: {
          nombre: c.nombre,
          dni: c.dni,
          fotoArchivoId: c.fotoId,
          version: { increment: 1 },
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'AYUDANTE_EDITADO',
          usuarioId: u.id,
          contexto,
          entidad: 'ayudante',
          entidadId: aid,
          detalle: { legajoId, campos },
        },
        tx,
      );
    });
    return this.vista(aid);
  }

  /** Activo → Baja (final). */
  async baja(
    u: UsuarioActual,
    legajoId: string,
    aid: string,
    c: BajaAyudante,
    contexto?: ContextoPeticion,
  ) {
    await this.acceso.deAdministracion(u, legajoId);
    await this.prisma.$transaction(async (tx) => {
      const a = await bloquearAyudante(tx, legajoId, aid, c.version);
      exigir(
        transicionAyudante('DAR_DE_BAJA', estadoAyudante(a.bajaEn), 'ADM'),
        'dar de baja al ayudante',
      );
      const ahora = new Date();
      await tx.ayudante.update({
        where: { id: aid },
        data: { bajaEn: ahora, bajaPor: u.id, version: { increment: 1 } },
      });
      // CA-7.2: en la misma transacción se revoca su credencial activa.
      await revocarCredenciales(
        tx,
        this.auditoria,
        { ayudanteId: aid },
        { motivo: 'Baja del ayudante', autorId: u.id, ahora, contexto },
      );
      await this.auditoria.registrar(
        {
          accion: 'AYUDANTE_BAJA',
          usuarioId: u.id,
          contexto,
          entidad: 'ayudante',
          entidadId: aid,
          detalle: { legajoId },
        },
        tx,
      );
    });
    return this.vista(aid);
  }

  /** Foto del ayudante: Administración, Arquitecta y titular. */
  async foto(u: UsuarioActual, legajoId: string, aid: string) {
    await this.acceso.legajo(u, legajoId);
    const a = esUuid(aid)
      ? await this.prisma.ayudante.findUnique({ where: { id: aid } })
      : null;
    if (!a || a.contratistaLegajoId !== legajoId || !a.fotoArchivoId)
      throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(a.fotoArchivoId);
  }
}
