import { Inject, Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente } from '../../../common/idempotencia.js';
import { enmascararCbu } from '../../../common/privacidad/enmascarar.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { errorDeValidacion } from '../../../common/validacion/errores-de-campo.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoLegajos, type MiradaLegajo } from '../acceso.js';
import { ENTIDAD_DOCUMENTO_LEGAJO } from '../archivos/registro.js';
import { estadoAyudante, transicionAyudante } from '../dominio/estados.js';
import type {
  EdicionLegajo,
  FiltroLegajos,
  NuevoDocumento,
} from '../esquemas.js';
import { metricasContratistas } from '../metricas.js';
import { ParametrosLegajos } from '../parametros.js';
import {
  bloquearAyudante,
  bloquearLegajo,
  exigir,
  exigirFoto,
  type Tx,
} from '../transiciones.js';
import {
  esPendiente,
  historialDe,
  hoyDe,
  INCLUDE_LEGAJO,
  type LegajoConRelaciones,
  legajoCompleto,
  legajoParaArquitecta,
  resumenLegajo,
} from '../vistas.js';

/** Campos que solo tiene el legajo de un contratista (CA-1.4). */
const SOLO_CONTRATISTA = ['gremioIds', 'zona', 'cantidadAyudantes'] as const;

const aFecha = (dia: string | null) =>
  dia === null ? null : new Date(`${dia}T00:00:00Z`);
const diaDe = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

/** Legajos (RF-1): lista con pendientes, detalle, edición y documentos. */
@Injectable()
export class LegajosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoLegajos,
    private readonly archivos: ArchivosService,
    private readonly parametros: ParametrosLegajos,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /**
   * Gremios que se pueden asignar a un legajo (N-041): los rubros del catálogo
   * (no tienen baja lógica), sin abrir `GET /rubros` a Administración.
   */
  async gremios(u: UsuarioActual): Promise<{ id: string; nombre: string }[]> {
    if (u.perfil !== 'ADMINISTRACION' && u.perfil !== 'ARQUITECTA')
      throw new ErrorNegocio('SIN_PERMISO');
    const rubros = await this.prisma.rubro.findMany({
      select: { id: true, nombre: true },
      orderBy: [{ orden: 'asc' }, { nombre: 'asc' }],
    });
    return rubros.map((r) => ({ id: r.id, nombre: r.nombre }));
  }

  hoy() {
    return hoyDe(this.reloj);
  }

  /** Legajo como lo ve `mirada` (plan §6.5). */
  async vista(legajoId: string, mirada: MiradaLegajo) {
    const l = await this.prisma.legajo.findUniqueOrThrow({
      where: { id: legajoId },
      include: INCLUDE_LEGAJO,
    });
    const m = await this.metricas(l);
    if (mirada !== 'ARQ') return legajoCompleto(l, this.hoy(), historialDe(m));
    // CA-5.2: el promedio de las calificaciones de la 007, solo la Arquitecta.
    return legajoParaArquitecta(
      l,
      this.hoy(),
      m?.calificacion ?? null,
      historialDe(m),
    );
  }

  /** CA-5.1: las métricas de los candidatos (007), solo de contratistas. */
  private async metricas(l: LegajoConRelaciones) {
    if (l.usuario.perfil !== 'CONTRATISTA') return undefined;
    return (await metricasContratistas(this.prisma, [l.usuarioId])).get(
      l.usuarioId,
    );
  }

  /** Vista completa (Administración y titular). */
  async completo(legajoId: string) {
    const l = await this.prisma.legajo.findUniqueOrThrow({
      where: { id: legajoId },
      include: INCLUDE_LEGAJO,
    });
    return legajoCompleto(l, this.hoy(), historialDe(await this.metricas(l)));
  }

  /** CA-1.6: lista para Administración (pendientes por defecto) y la Arquitecta. */
  async listar(u: UsuarioActual, f: FiltroLegajos) {
    if (u.perfil !== 'ADMINISTRACION' && u.perfil !== 'ARQUITECTA')
      throw new ErrorNegocio('SIN_PERMISO');
    const pendientes = f.pendientes ?? u.perfil === 'ADMINISTRACION';
    const ls = await this.prisma.legajo.findMany({
      where: {
        usuario: {
          perfil: f.perfil ?? { in: ['CONTRATISTA', 'DISENADOR'] },
          // Los pendientes son de cuentas activas: a una dada de baja no se le completa nada.
          ...(pendientes && { estado: 'ACTIVA' }),
          ...(f.q && {
            OR: [
              { nombre: { contains: f.q, mode: 'insensitive' } },
              { apellido: { contains: f.q, mode: 'insensitive' } },
              { email: { contains: f.q, mode: 'insensitive' } },
            ],
          }),
        },
      },
      include: INCLUDE_LEGAJO,
      orderBy: [
        { usuario: { apellido: 'asc' } },
        { usuario: { nombre: 'asc' } },
      ],
    });
    const hoy = this.hoy();
    const dias = Math.max(...this.parametros.diasAviso);
    const resumenes = ls.map((l) => resumenLegajo(l, hoy, dias));
    return pendientes ? resumenes.filter(esPendiente) : resumenes;
  }

  async detalle(u: UsuarioActual, legajoId: string) {
    const { mirada } = await this.acceso.legajo(u, legajoId);
    return this.vista(legajoId, mirada);
  }

  /**
   * CA-1.1 (Administración): edita el legajo. El teléfono va a la cuenta con
   * su historial (H1); un CBU o alias nuevo queda como cambio CONFIRMADO
   * (H10), salvo que haya uno pendiente (409, H9).
   */
  async editar(
    u: UsuarioActual,
    legajoId: string,
    c: EdicionLegajo,
    contexto?: ContextoPeticion,
  ) {
    const previo = await this.acceso.deAdministracion(u, legajoId);
    if (previo.usuario.perfil === 'DISENADOR') {
      const invalidos = SOLO_CONTRATISTA.filter((k) => c[k] !== undefined);
      if (invalidos.length)
        errorDeValidacion(
          invalidos.map((campo) => ({
            campo,
            mensaje: 'no corresponde al legajo de un diseñador',
          })),
        );
    }

    await this.prisma.$transaction(async (tx) => {
      const l = await bloquearLegajo(tx, legajoId, c.version);
      const data: Prisma.LegajoUncheckedUpdateInput = {};
      const campos: string[] = [];
      const cambia = (
        campo: string,
        antes: unknown,
        despues: unknown,
        aplicar: () => void,
      ) => {
        if (despues === undefined || antes === despues) return;
        campos.push(campo);
        aplicar();
      };

      cambia('dni', l.dni, c.dni, () => (data.dni = c.dni));
      cambia(
        'fechaNacimiento',
        diaDe(l.fechaNacimiento),
        c.fechaNacimiento,
        () => (data.fechaNacimiento = aFecha(c.fechaNacimiento ?? null)),
      );
      if (c.fotoId && c.fotoId !== l.fotoArchivoId)
        await exigirFoto(tx, legajoId, c.fotoId);
      cambia(
        'fotoId',
        l.fotoArchivoId,
        c.fotoId,
        () => (data.fotoArchivoId = c.fotoId),
      );
      cambia(
        'nombreFantasia',
        l.nombreFantasia,
        c.nombreFantasia,
        () => (data.nombreFantasia = c.nombreFantasia),
      );
      cambia('cuit', l.cuit, c.cuit, () => (data.cuit = c.cuit));
      cambia(
        'condicionIva',
        l.condicionIva,
        c.condicionIva,
        () => (data.condicionIva = c.condicionIva),
      );
      cambia('banco', l.banco, c.banco, () => (data.banco = c.banco));
      cambia('zona', l.zona, c.zona, () => (data.zona = c.zona));
      cambia(
        'cantidadAyudantes',
        l.cantidadAyudantes,
        c.cantidadAyudantes,
        () => (data.cantidadAyudantes = c.cantidadAyudantes),
      );

      if (c.gremioIds !== undefined) {
        const ids = [...new Set(c.gremioIds)].sort();
        const actuales = (
          await tx.legajoGremio.findMany({ where: { legajoId } })
        )
          .map((g) => g.rubroId)
          .sort();
        if (ids.join() !== actuales.join()) {
          const existen = await tx.rubro.count({ where: { id: { in: ids } } });
          if (existen !== ids.length)
            errorDeValidacion([
              { campo: 'gremioIds', mensaje: 'hay gremios que no existen' },
            ]);
          await tx.legajoGremio.deleteMany({ where: { legajoId } });
          await tx.legajoGremio.createMany({
            data: ids.map((rubroId) => ({ legajoId, rubroId })),
          });
          campos.push('gremioIds');
        }
      }

      if (c.telefono !== undefined && c.telefono !== l.usuario.telefono) {
        await tx.historialDatoUsuario.create({
          data: {
            usuarioId: l.usuarioId,
            campo: 'telefono',
            antes: l.usuario.telefono,
            despues: c.telefono,
            porId: u.id,
          },
        });
        await tx.usuario.update({
          where: { id: l.usuarioId },
          data: { telefono: c.telefono },
        });
        campos.push('telefono');
      }

      const cuentaCambia = await this.cambiarCuenta(tx, u, l, c, contexto);
      if (cuentaCambia) {
        campos.push(...cuentaCambia);
        data.cbu = c.cbu !== undefined ? c.cbu : l.cbu;
        data.aliasCbu = c.alias !== undefined ? c.alias : l.aliasCbu;
      }

      if (!campos.length) return;
      await tx.legajo.update({
        where: { id: legajoId },
        data: { ...data, version: { increment: 1 } },
      });
      await this.auditoria.registrar(
        {
          accion: 'LEGAJO_EDITADO',
          usuarioId: u.id,
          contexto,
          entidad: 'legajo',
          entidadId: legajoId,
          detalle: { campos },
        },
        tx,
      );
    });
    return this.completo(legajoId);
  }

  /**
   * H10: Administración cambia CBU o alias y queda un cambio CONFIRMADO, con
   * la auditoría enmascarada. Devuelve los campos que cambiaron, o null.
   */
  private async cambiarCuenta(
    tx: Tx,
    u: UsuarioActual,
    l: { id: string; cbu: string | null; aliasCbu: string | null },
    c: EdicionLegajo,
    contexto?: ContextoPeticion,
  ): Promise<string[] | null> {
    const cbu = c.cbu !== undefined ? c.cbu : l.cbu;
    const alias = c.alias !== undefined ? c.alias : l.aliasCbu;
    if (cbu === l.cbu && alias === l.aliasCbu) return null;
    if (cbu === null && alias === null)
      errorDeValidacion([
        { campo: 'cbu', mensaje: 'hace falta el CBU o el alias' },
      ]);
    const pendiente = await tx.cambioCbu.count({
      where: { legajoId: l.id, estado: 'PENDIENTE' },
    });
    if (pendiente) throw new ErrorNegocio('CAMBIO_CBU_PENDIENTE');
    const cambio = await tx.cambioCbu.create({
      data: {
        legajoId: l.id,
        cbuAnterior: l.cbu,
        aliasAnterior: l.aliasCbu,
        cbuNuevo: cbu,
        aliasNuevo: alias,
        estado: 'CONFIRMADO',
        solicitadoPor: u.id,
        resueltoPor: u.id,
        resueltoEn: new Date(),
      },
    });
    await this.auditoria.registrar(
      {
        accion: 'CBU_EDITADO',
        usuarioId: u.id,
        contexto,
        entidad: 'legajo',
        entidadId: l.id,
        detalle: {
          cambioId: cambio.id,
          cbuAnterior: enmascararCbu(l.cbu),
          cbuNuevo: enmascararCbu(cbu),
          aliasAnterior: enmascararCbu(l.aliasCbu),
          aliasNuevo: enmascararCbu(alias),
        },
      },
      tx,
    );
    const campos: string[] = [];
    if (cbu !== l.cbu) campos.push('cbu');
    if (alias !== l.aliasCbu) campos.push('alias');
    return campos;
  }

  /**
   * CA-1.2: el documento pasa a ser el actual de esa persona y ese tipo; el
   * anterior queda con `actual = false` (Constitución IV). Idempotente por id.
   */
  async cargarDocumento(
    u: UsuarioActual,
    legajoId: string,
    d: NuevoDocumento,
    contexto?: ContextoPeticion,
  ) {
    const legajo = await this.acceso.deAdministracion(u, legajoId);
    if (legajo.usuario.perfil === 'DISENADOR')
      errorDeValidacion([
        {
          campo: 'tipo',
          mensaje: 'el legajo de un diseñador no lleva documentos',
        },
      ]);
    if (d.ayudanteId && d.tipo !== 'ART')
      errorDeValidacion([
        { campo: 'tipo', mensaje: 'del ayudante solo se carga la ART' },
      ]);
    return altaIdempotente({
      id: d.id,
      buscar: (id) => this.prisma.documentoLegajo.findUnique({ where: { id } }),
      igual: (r) =>
        r.legajoId === legajoId &&
        r.tipo === d.tipo &&
        r.archivoId === d.archivoId &&
        diaDe(r.vencimiento) === d.vencimiento &&
        r.ayudanteId === (d.ayudanteId ?? null),
      publicar: () => this.completo(legajoId),
      crear: async () => {
        await this.prisma.$transaction(async (tx) => {
          await bloquearLegajo(tx, legajoId);
          if (d.ayudanteId) {
            const a = await bloquearAyudante(tx, legajoId, d.ayudanteId);
            exigir(
              transicionAyudante('EDITAR', estadoAyudante(a.bajaEn), 'ADM'),
              'cargar la ART de un ayudante dado de baja',
            );
          }
          const archivo = await tx.archivo.findUnique({
            where: { id: d.archivoId },
            include: { documentoLegajo: { select: { id: true } } },
          });
          if (
            !archivo ||
            archivo.entidad !== ENTIDAD_DOCUMENTO_LEGAJO ||
            archivo.entidadId !== legajoId ||
            archivo.documentoLegajo
          )
            throw new ErrorNegocio('COMPROBANTE_INVALIDO');
          const ayudanteId = d.ayudanteId ?? null;
          await tx.documentoLegajo.updateMany({
            where: { legajoId, ayudanteId, tipo: d.tipo, actual: true },
            data: { actual: false },
          });
          await tx.documentoLegajo.create({
            data: {
              id: d.id,
              legajoId,
              ayudanteId,
              tipo: d.tipo,
              archivoId: d.archivoId,
              vencimiento: aFecha(d.vencimiento)!,
              cargadoPor: u.id,
            },
          });
          await this.auditoria.registrar(
            {
              accion: 'LEGAJO_DOCUMENTO_CARGADO',
              usuarioId: u.id,
              contexto,
              entidad: 'legajo',
              entidadId: legajoId,
              detalle: {
                documentoId: d.id,
                tipo: d.tipo,
                vencimiento: d.vencimiento,
                ayudanteId,
              },
            },
            tx,
          );
        });
        return this.completo(legajoId);
      },
    });
  }

  /** Foto del legajo: Administración, Arquitecta y titular. */
  async foto(u: UsuarioActual, legajoId: string) {
    const { legajo } = await this.acceso.legajo(u, legajoId);
    if (!legajo.fotoArchivoId) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(legajo.fotoArchivoId);
  }

  /**
   * Archivo de un documento (actual o anterior): Administración y titular.
   * La Arquitecta ve tipo y vencimiento, no el archivo (H11).
   */
  async archivoDocumento(u: UsuarioActual, legajoId: string, docId: string) {
    const { mirada } = await this.acceso.legajo(u, legajoId);
    if (mirada === 'ARQ') throw new ErrorNegocio('SIN_PERMISO');
    const d = await this.prisma.documentoLegajo.findUnique({
      where: { id: docId },
    });
    if (!d || d.legajoId !== legajoId) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(d.archivoId);
  }
}
