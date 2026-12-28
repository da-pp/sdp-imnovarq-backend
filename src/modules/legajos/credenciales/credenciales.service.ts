import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { tipar } from '../../../config/configuracion.module.js';
import type { Credencial } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { Cifrador } from '../../auth/cifrado.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { aDia, aFecha } from '../../cronograma/dias.js';
import { hashDeToken } from '../../presupuestos/envio/enlace.js';
import { ABIERTAS } from '../../tareas/dominio/estados.js';
import { AccesoLegajos, esUuid, exigirAdministracion } from '../acceso.js';
import {
  ayudanteHabilitadoHoy,
  habilitadoHoy,
} from '../dominio/habilitacion.js';
import { transicionCredencial } from '../dominio/estados.js';
import { bloquearAyudante, exigir, type Tx } from '../transiciones.js';
import {
  hoyDe,
  INCLUDE_LEGAJO,
  type LegajoConRelaciones,
  plano,
} from '../vistas.js';
import type { EmisionCredencial, RevocacionCredencial } from './esquemas.js';
import {
  dePersona,
  FORMATO_TOKEN,
  type Persona,
  revocarCredenciales,
} from './revocacion.js';

/** Quién mira la credencial: la Arquitecta no ve DNI ni URL (plan §6.5). */
type Mirada = 'COMPLETA' | 'ARQ';

/** Datos de hoy de un contratista y sus ayudantes para armar credenciales. */
type Contexto = {
  legajo: LegajoConRelaciones;
  gremios: string[];
  obrasHoy: { id: string; nombre: string }[];
  contratistaHoy: boolean;
  hoy: string;
};

/**
 * Credenciales QR (RF-6, RF-7, plan §4): token de 128 bits guardado como hash
 * sha256 (para buscar) y cifrado (para volver a mostrar el QR al titular,
 * H12). Una activa por persona; se emite al primer uso (H13). El token no va a
 * la auditoría ni a los logs.
 */
@Injectable()
export class CredencialesService {
  private readonly cifrador: Cifrador;
  private readonly web: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoLegajos,
    private readonly archivos: ArchivosService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    config: ConfigService,
  ) {
    const c = tipar(config);
    this.cifrador = new Cifrador(
      c.get('CIFRADO_CLAVE', { infer: true }) ??
        c.get('JWT_ACCESS_SECRET', { infer: true }),
    );
    this.web = c.get('WEB_URL', { infer: true });
  }

  // ---------- emisión y revocación ----------

  private async emitirEn(
    tx: Tx,
    persona: Persona,
    autorId: string,
    contexto?: ContextoPeticion,
  ) {
    const token = randomBytes(16).toString('base64url');
    const c = await tx.credencial.create({
      data: {
        ...(persona.tipo === 'CONTRATISTA'
          ? { usuarioId: persona.usuarioId }
          : { ayudanteId: persona.ayudanteId }),
        tokenHash: hashDeToken(token),
        tokenCifrado: this.cifrador.cifrar(token),
        emitidaPor: autorId,
      },
    });
    await this.auditoria.registrar(
      {
        accion: 'CREDENCIAL_EMITIDA',
        usuarioId: autorId,
        contexto,
        entidad: 'credencial',
        entidadId: c.id,
        detalle: dePersona(persona) as Record<string, string>,
      },
      tx,
    );
    return c;
  }

  /** Bloquea a la persona: ordena las emisiones (una activa por persona). */
  private async bloquearPersona(tx: Tx, persona: Persona) {
    if (persona.tipo === 'CONTRATISTA')
      await tx.$executeRaw`SELECT 1 FROM usuarios WHERE id = ${persona.usuarioId}::uuid FOR UPDATE`;
    else
      await tx.$executeRaw`SELECT 1 FROM ayudantes WHERE id = ${persona.ayudanteId}::uuid FOR UPDATE`;
  }

  /**
   * H13: la emite si la persona todavía no tuvo ninguna. Una revocada por
   * Administración no se reemplaza sola: la reemite Administración (H14).
   */
  async asegurar(persona: Persona, autorId: string) {
    const ultima = () =>
      this.prisma.credencial.findFirst({
        where: dePersona(persona),
        orderBy: { createdAt: 'desc' },
      });
    const previa = await ultima();
    if (previa) return previa;
    return this.prisma.$transaction(async (tx) => {
      await this.bloquearPersona(tx, persona);
      const otra = await tx.credencial.findFirst({
        where: dePersona(persona),
        orderBy: { createdAt: 'desc' },
      });
      return otra ?? this.emitirEn(tx, persona, autorId);
    });
  }

  /** Legajo de contratista que Administración alcanza (diseñador: 404, CA-1.4). */
  private async legajoDeContratista(u: UsuarioActual, legajoId: string) {
    const { legajo, mirada } = await this.acceso.legajo(u, legajoId);
    if (legajo.usuario.perfil !== 'CONTRATISTA')
      throw new ErrorNegocio('NO_ENCONTRADO');
    return { legajo, mirada };
  }

  /** H14: emite una nueva y revoca la activa con motivo "Reemitida". */
  async emitir(
    u: UsuarioActual,
    legajoId: string,
    e: EmisionCredencial,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    const { legajo } = await this.legajoDeContratista(u, legajoId);
    const persona: Persona = e.ayudanteId
      ? { tipo: 'AYUDANTE', ayudanteId: e.ayudanteId }
      : { tipo: 'CONTRATISTA', usuarioId: legajo.usuarioId };
    const c = await this.prisma.$transaction(async (tx) => {
      if (persona.tipo === 'AYUDANTE') {
        const a = await bloquearAyudante(tx, legajoId, persona.ayudanteId);
        if (a.bajaEn)
          throw new ErrorNegocio(
            'TRANSICION_INVALIDA',
            'El ayudante está dado de baja',
          );
      } else {
        await this.bloquearPersona(tx, persona);
        const cuenta = await tx.usuario.findUniqueOrThrow({
          where: { id: persona.usuarioId },
          select: { estado: true },
        });
        if (cuenta.estado === 'BAJA')
          throw new ErrorNegocio(
            'TRANSICION_INVALIDA',
            'El contratista está dado de baja',
          );
      }
      await revocarCredenciales(tx, this.auditoria, dePersona(persona), {
        motivo: 'Reemitida',
        autorId: u.id,
        ahora: this.reloj.ahora(),
        contexto,
      });
      return this.emitirEn(tx, persona, u.id, contexto);
    });
    return this.vistaDe(c, 'COMPLETA');
  }

  /** CA-7.2: ACTIVA → REVOCADA, con motivo (Administración). */
  async revocar(
    u: UsuarioActual,
    id: string,
    r: RevocacionCredencial,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    const previa = esUuid(id)
      ? await this.prisma.credencial.findUnique({ where: { id } })
      : null;
    if (!previa) throw new ErrorNegocio('NO_ENCONTRADO');
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM credenciales WHERE id = ${id}::uuid FOR UPDATE`;
      const c = await tx.credencial.findUniqueOrThrow({ where: { id } });
      exigir(
        transicionCredencial('REVOCAR', c.estado, 'ADM'),
        'revocar la credencial',
      );
      await revocarCredenciales(
        tx,
        this.auditoria,
        { id },
        {
          motivo: r.motivo,
          autorId: u.id,
          ahora: this.reloj.ahora(),
          contexto,
        },
      );
    });
    return this.vistaDe(
      await this.prisma.credencial.findUniqueOrThrow({ where: { id } }),
      'COMPLETA',
    );
  }

  // ---------- vistas ----------

  /** Gremios, obras con turno hoy y "habilitado hoy" del contratista (CA-7.1b, H8). */
  private async contexto(legajoId: string): Promise<Contexto> {
    const hoy = hoyDe(this.reloj);
    const legajo = await this.prisma.legajo.findUniqueOrThrow({
      where: { id: legajoId },
      include: INCLUDE_LEGAJO,
    });
    const turnos = await this.prisma.ocupacionTarea.findMany({
      where: { contratistaId: legajo.usuarioId, fecha: aFecha(hoy) },
      select: {
        tarea: {
          select: {
            estado: true,
            contratistaPrevistoId: true,
            obra: { select: { id: true, nombre: true, estado: true } },
          },
        },
      },
    });
    const propios = turnos
      .map((t) => t.tarea)
      .filter(
        (t) =>
          t.contratistaPrevistoId === legajo.usuarioId &&
          !['CANCELADA', 'CERRADA'].includes(t.obra.estado),
      );
    const obrasHoy = [
      ...new Map(
        propios
          .filter((t) => ABIERTAS.includes(t.estado))
          .map((t) => [t.obra.id, { id: t.obra.id, nombre: t.obra.nombre }]),
      ).values(),
    ];
    const contratistaHoy = habilitadoHoy(
      plano(legajo),
      legajo.documentos.map((d) => ({
        tipo: d.tipo,
        vencimiento: aDia(d.vencimiento),
      })),
      hoy,
      {
        cuentaActiva: legajo.usuario.estado === 'ACTIVA',
        estadosConTurnoHoy: propios.map((t) => t.estado),
      },
    );
    return {
      legajo,
      gremios: legajo.gremios.map((g) => g.rubro.nombre),
      obrasHoy,
      contratistaHoy,
      hoy,
    };
  }

  private armar(c: Credencial, ctx: Contexto, mirada: Mirada) {
    const l = ctx.legajo;
    const a = c.ayudanteId
      ? l.ayudantes.find((x) => x.id === c.ayudanteId)!
      : null;
    const art = a
      ? a.documentos[0]
      : l.documentos.find((d) => d.tipo === 'ART');
    const artVence = art ? aDia(art.vencimiento) : null;
    const habilitado = a
      ? ayudanteHabilitadoHoy({
          activo: a.bajaEn === null,
          artVencimiento: artVence,
          hoy: ctx.hoy,
          contratistaHabilitadoHoy: ctx.contratistaHoy,
        })
      : ctx.contratistaHoy;
    const completa = mirada === 'COMPLETA';
    return {
      id: c.id,
      persona: a ? ('AYUDANTE' as const) : ('CONTRATISTA' as const),
      nombre: a ? a.nombre : `${l.usuario.nombre} ${l.usuario.apellido}`.trim(),
      ...(completa && { dni: a ? a.dni : l.dni }),
      gremios: ctx.gremios,
      obrasHoy: ctx.obrasHoy,
      artVence,
      habilitadoHoy: habilitado,
      estado: c.estado,
      ...(completa &&
        c.estado === 'ACTIVA' && {
          url: `${this.web}/c/${this.cifrador.descifrar(c.tokenCifrado)}`,
        }),
      emitidaEn: c.createdAt.toISOString(),
      revocadaEn: c.revocadaEn?.toISOString() ?? null,
      motivoRevocacion: c.motivoRevocacion,
    };
  }

  private async legajoIdDe(c: Credencial): Promise<string> {
    if (c.usuarioId)
      return (
        await this.prisma.legajo.findUniqueOrThrow({
          where: { usuarioId: c.usuarioId },
          select: { id: true },
        })
      ).id;
    return (
      await this.prisma.ayudante.findUniqueOrThrow({
        where: { id: c.ayudanteId! },
        select: { contratistaLegajoId: true },
      })
    ).contratistaLegajoId;
  }

  private async vistaDe(c: Credencial, mirada: Mirada) {
    return this.armar(c, await this.contexto(await this.legajoIdDe(c)), mirada);
  }

  /** CA-6.1, CA-6.2: la del titular y las de sus ayudantes activos. */
  async miCredencial(u: UsuarioActual) {
    if (u.perfil !== 'CONTRATISTA') throw new ErrorNegocio('SIN_PERMISO');
    const legajo = await this.acceso.propio(u);
    const titular = await this.asegurar(
      { tipo: 'CONTRATISTA', usuarioId: u.id },
      u.id,
    );
    const activos = await this.prisma.ayudante.findMany({
      where: { contratistaLegajoId: legajo.id, bajaEn: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    const deAyudantes = [];
    for (const a of activos)
      deAyudantes.push(
        await this.asegurar({ tipo: 'AYUDANTE', ayudanteId: a.id }, u.id),
      );
    const ctx = await this.contexto(legajo.id);
    return {
      titular: this.armar(titular, ctx, 'COMPLETA'),
      ayudantes: deAyudantes.map((c) => this.armar(c, ctx, 'COMPLETA')),
    };
  }

  /** Todas las del legajo (titular y ayudantes), de la más nueva a la más vieja. */
  async deLegajo(u: UsuarioActual, legajoId: string) {
    const { legajo, mirada } = await this.legajoDeContratista(u, legajoId);
    const cs = await this.prisma.credencial.findMany({
      where: {
        OR: [
          { usuarioId: legajo.usuarioId },
          { ayudante: { contratistaLegajoId: legajoId } },
        ],
      },
      orderBy: { createdAt: 'desc' },
    });
    const ctx = await this.contexto(legajoId);
    return cs.map((c) =>
      this.armar(c, ctx, mirada === 'ARQ' ? 'ARQ' : 'COMPLETA'),
    );
  }

  // ---------- público ----------

  /** Formato inválido, desconocido o revocado: el mismo 404 (H12). */
  private async activaPorToken(token: string) {
    const c = FORMATO_TOKEN.test(token)
      ? await this.prisma.credencial.findUnique({
          where: { tokenHash: hashDeToken(token) },
        })
      : null;
    if (!c || c.estado !== 'ACTIVA') throw new ErrorNegocio('NO_ENCONTRADO');
    return c;
  }

  /** CA-7.1: foto, nombre, gremio y habilitado hoy, y nada más. */
  async publica(token: string) {
    const c = await this.activaPorToken(token);
    const ctx = await this.contexto(await this.legajoIdDe(c));
    const v = this.armar(c, ctx, 'ARQ');
    const a = c.ayudanteId
      ? ctx.legajo.ayudantes.find((x) => x.id === c.ayudanteId)!
      : null;
    return {
      nombre: v.nombre,
      gremios: v.gremios,
      habilitadoHoy: v.habilitadoHoy,
      tieneFoto: (a ? a.fotoArchivoId : ctx.legajo.fotoArchivoId) !== null,
    };
  }

  /** Miniatura de la foto (o la original si todavía no está). */
  async fotoPublica(token: string) {
    const c = await this.activaPorToken(token);
    const fotoId = c.ayudanteId
      ? (
          await this.prisma.ayudante.findUniqueOrThrow({
            where: { id: c.ayudanteId },
            select: { fotoArchivoId: true },
          })
        ).fotoArchivoId
      : (
          await this.prisma.legajo.findUniqueOrThrow({
            where: { usuarioId: c.usuarioId! },
            select: { fotoArchivoId: true },
          })
        ).fotoArchivoId;
    if (!fotoId) throw new ErrorNegocio('NO_ENCONTRADO');
    const archivo = await this.prisma.archivo.findUniqueOrThrow({
      where: { id: fotoId },
      select: { miniaturaKey: true },
    });
    return this.archivos.contenido(fotoId, archivo.miniaturaKey !== null);
  }
}
