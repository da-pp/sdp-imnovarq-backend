import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import {
  altaIdempotente,
  mismoCuerpo,
  type ResultadoAlta,
} from '../../../common/idempotencia.js';
import type { Obra, Prisma } from '../../../generated/prisma/client.js';
import type {
  CriticidadIncidencia,
  TipoIncidencia,
} from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  BLOQUEO_TAREAS,
  type BloqueoTareasPort,
} from '../../tareas/puertos/puertos.js';
import {
  AccesoIncidencias,
  exigirArquitecta,
  exigirInterno,
  tareaDeLaObra,
  tareaDelContratista,
} from '../acceso.js';
import {
  type AccionIncidencia,
  puedeEditar,
  type RolIncidencia,
  transicionIncidencia,
} from '../dominio/estados.js';
import {
  criticidadInicial,
  obraAdmiteApertura,
  tiposPermitidos,
} from '../dominio/reglas.js';
import {
  type AlcanceLista,
  alcanceLista,
  rolesEnIncidencia,
} from '../dominio/visibilidad.js';
import type {
  Asignacion,
  Cierre,
  Edicion,
  FiltroBandeja,
  FiltroLista,
  NuevaIncidencia,
  PedidoAdicional,
  Reapertura,
  Resolucion,
} from '../esquemas.js';
import {
  claveIncidencia,
  EVENTOS_INCIDENCIAS,
  type EventoIncidencia,
} from '../eventos.js';
import {
  ENTIDAD_FOTO,
  type EntidadFoto,
  exigirFotos,
  vincularFotos,
} from '../fotos.js';
import {
  ADICIONAL_INCIDENCIA,
  type AdicionalIncidenciaPort,
} from '../puertos/puertos.js';
import { candidatos, exigirCandidato } from '../responsables.js';
import {
  bloquearIncidencia,
  bloquearObraCompartida,
  exigirObraConGestion,
  exigirVersion,
  registrarEvento,
} from '../transiciones.js';
import {
  detalleSegunRol,
  INCLUDE_DETALLE,
  INCLUDE_RESUMEN,
  porCriticidad,
  resumenVista,
} from '../vistas.js';

type Tx = Prisma.TransactionClient;

/** Un contacto externo ajeno: el cuerpo está bien formado pero no se puede usar (422). */
export class ContactoAjeno422 extends ErrorNegocio {
  constructor() {
    super(
      'VALIDACION',
      'contactoExternoIds: cada contacto tiene que ser del cliente o de la obra',
    );
  }

  override getStatus(): number {
    return 422;
  }
}

/** Filtro de las listas por rol (plan §4 `filtroLista`). */
export function whereAlcance(a: AlcanceLista): Prisma.IncidenciaWhereInput {
  switch (a.tipo) {
    case 'TODAS':
      return {};
    case 'RESPONSABLE':
      return { responsableId: a.usuarioId };
    case 'AUTOR_O_RESPONSABLE':
      return {
        OR: [{ abiertaPor: a.usuarioId }, { responsableId: a.usuarioId }],
      };
    case 'CLIENTE':
      return { OR: [{ deCliente: true }, { visibleCliente: true }] };
  }
}

/** H16: los contactos externos tienen que ser del cliente o de la obra. */
export async function exigirContactos(
  tx: Tx,
  obra: { id: string; clienteId: string },
  ids: string[],
) {
  if (ids.length === 0) return;
  const n = await tx.contactoExterno.count({
    where: {
      id: { in: ids },
      OR: [{ clienteId: obra.clienteId }, { obraId: obra.id }],
    },
  });
  if (n !== ids.length) throw new ContactoAjeno422();
}

/** Lo que necesita el alta común (incidencia interna o reclamo del cliente). */
export type DatosAlta = {
  id: string;
  tipo: TipoIncidencia;
  criticidad: CriticidadIncidencia;
  descripcion: string;
  fotoIds: string[];
  tareaId?: string;
  contactoExternoIds?: string[];
  deCliente: boolean;
  entidad: EntidadFoto;
};

const LIMITE_BANDEJA = 200;

/** H15: "Adicional: <descripción>", recortado a 300 caracteres con "…". */
export function objetoAdicional(descripcion: string): string {
  const s = `Adicional: ${descripcion}`;
  return s.length > 300 ? `${s.slice(0, 299)}…` : s;
}

/**
 * RF-1, RF-3, RF-4 y RF-6: alta, gestión y lecturas de incidencias (estudio y
 * contratista). El alta es idempotente con el id del cliente y nace ABIERTA
 * con el evento ABRIR y las fotos de apertura (CA-1.4); un bloqueo deja la
 * tarea Bloqueada en la misma transacción (CA-4.1, H5). Las transiciones van
 * con FOR UPDATE + versión, el rol antes que la versión y el estado.
 */
@Injectable()
export class IncidenciasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoIncidencias,
    private readonly archivos: ArchivosService,
    @Inject(BLOQUEO_TAREAS) private readonly bloqueo: BloqueoTareasPort,
    @Inject(ADICIONAL_INCIDENCIA)
    private readonly adicionales: AdicionalIncidenciaPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  cargar(id: string) {
    return this.prisma.incidencia.findUniqueOrThrow({
      where: { id },
      include: INCLUDE_DETALLE,
    });
  }

  /** Detalle con el rol de `u` (la incidencia ya existe y `u` la ve). */
  async publicar(u: UsuarioActual, id: string) {
    const { roles } = await this.acceso.interna(u, id);
    return detalleSegunRol(await this.cargar(id), roles);
  }

  /** POST /obras/:obraId/incidencias (RF-1). */
  async abrir(
    u: UsuarioActual,
    obraId: string,
    d: NuevaIncidencia,
    contexto?: ContextoPeticion,
  ) {
    const tipos = tiposPermitidos(u.perfil);
    // H2: Administración, el Diseñador, Sis y el cliente no abren por acá.
    if (tipos.length === 0) throw new ErrorNegocio('SIN_PERMISO');
    const obra = await this.acceso.obra(u, obraId);
    if (!tipos.includes(d.tipo))
      throw new ErrorNegocio('TIPO_INCIDENCIA_NO_PERMITIDO');
    if (u.perfil === 'CONTRATISTA' && !d.tareaId)
      throw new ErrorNegocio(
        'VALIDACION',
        'tareaId: el contratista abre sobre su tarea',
      );
    if (u.perfil !== 'ARQUITECTA' && d.contactoExternoIds?.length)
      throw new ErrorNegocio(
        'SIN_PERMISO',
        'Solo la Arquitecta vincula contactos externos',
      );
    return this.alta(
      u,
      obra,
      {
        ...d,
        criticidad: criticidadInicial(u.perfil, d.criticidad),
        deCliente: false,
        entidad: ENTIDAD_FOTO,
      },
      (id) => this.publicar(u, id),
      contexto,
    );
  }

  /**
   * Alta común, idempotente (CA-1.4): obra con FOR SHARE en un estado de
   * apertura (regla 5), tarea (H4), fotos (regla 1), contactos (H16),
   * incidencia ABIERTA con su evento y sus fotos, auditoría y outbox. Los
   * permisos ya se validaron.
   */
  async alta<T>(
    u: UsuarioActual,
    obra: Obra,
    d: DatosAlta,
    publicar: (id: string) => Promise<T>,
    contexto?: ContextoPeticion,
  ): Promise<ResultadoAlta<T>> {
    const contactos = [...(d.contactoExternoIds ?? [])].sort();
    return altaIdempotente({
      id: d.id,
      buscar: (id) =>
        this.prisma.incidencia.findUnique({
          where: { id },
          include: {
            fotos: { where: { momento: 'APERTURA' } },
            contactosExternos: true,
          },
        }),
      igual: (g) =>
        mismoCuerpo(
          {
            obraId: obra.id,
            tipo: d.tipo,
            criticidad: d.criticidad,
            descripcion: d.descripcion,
            tareaId: d.tareaId,
            abiertaPor: u.id,
            fotoIds: [...d.fotoIds].sort(),
            contactos,
          },
          {
            obraId: g.obraId,
            tipo: g.tipo,
            criticidad: g.criticidad,
            descripcion: g.descripcion,
            tareaId: g.tareaId,
            abiertaPor: g.abiertaPor,
            fotoIds: g.fotos.map((f) => f.archivoId).sort(),
            contactos: g.contactosExternos
              .map((c) => c.contactoExternoId)
              .sort(),
          },
        ),
      publicar: (g) => publicar(g.id),
      crear: async () => {
        const id = await this.prisma.$transaction((tx) =>
          this.crearEn(tx, u, obra, d, contactos, contexto),
        );
        this.outbox.notify();
        return publicar(id);
      },
    });
  }

  private async crearEn(
    tx: Tx,
    u: UsuarioActual,
    obra: Obra,
    d: DatosAlta,
    contactos: string[],
    contexto?: ContextoPeticion,
  ) {
    if (!obraAdmiteApertura(await bloquearObraCompartida(tx, obra.id)))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'La obra no admite incidencias en su estado',
      );
    if (d.tareaId) {
      if (u.perfil === 'CONTRATISTA')
        await tareaDelContratista(tx, u, d.tareaId, obra.id);
      else await tareaDeLaObra(tx, d.tareaId, obra.id);
    }
    await exigirFotos(tx, {
      obraId: obra.id,
      ids: d.fotoIds,
      u,
      entidad: d.entidad,
    });
    await exigirContactos(tx, obra, contactos);
    const inc = await tx.incidencia.create({
      data: {
        id: d.id,
        obraId: obra.id,
        tipo: d.tipo,
        criticidad: d.criticidad,
        descripcion: d.descripcion,
        abiertaPor: u.id,
        deCliente: d.deCliente,
        tareaId: d.tareaId ?? null,
      },
    });
    const ev = await registrarEvento(tx, inc.id, {
      accion: 'ABRIR',
      de: null,
      a: 'ABIERTA',
      usuarioId: u.id,
    });
    await vincularFotos(tx, {
      incidenciaId: inc.id,
      eventoId: ev.id,
      momento: 'APERTURA',
      ids: d.fotoIds,
      usuarioId: u.id,
    });
    if (contactos.length)
      await tx.incidenciaContactoExterno.createMany({
        data: contactos.map((contactoExternoId) => ({
          incidenciaId: inc.id,
          contactoExternoId,
          vinculadoPor: u.id,
        })),
      });
    // CA-4.1 y H5: la tarea pasa a Bloqueada ya (tarea y obra en curso); si
    // no, 409 y no queda nada.
    if (inc.tipo === 'BLOQUEO_TAREA')
      await this.bloqueo.bloquear(tx, {
        tareaId: inc.tareaId!,
        incidenciaId: inc.id,
        motivo: inc.descripcion,
        usuarioId: u.id,
      });
    await this.auditoria.registrar(
      {
        accion: 'INCIDENCIA_ABIERTA',
        usuarioId: u.id,
        contexto,
        entidad: 'incidencia',
        entidadId: inc.id,
        obraId: obra.id,
        detalle: {
          tipo: inc.tipo,
          criticidad: inc.criticidad,
          tareaId: inc.tareaId,
          deCliente: inc.deCliente,
        },
      },
      tx,
    );
    await this.emitir(tx, 'abierta', {
      obraId: obra.id,
      incidenciaId: inc.id,
      tipo: inc.tipo,
      criticidad: inc.criticidad,
      usuarioId: u.id,
    });
    return inc.id;
  }

  /** Outbox `incidencias.*` (consumidor `incidencias-avisos`, N-031). */
  async emitir(
    tx: Tx,
    evento: keyof typeof EVENTOS_INCIDENCIAS,
    payload: EventoIncidencia,
  ): Promise<void> {
    await this.outbox.add(tx, {
      topic: EVENTOS_INCIDENCIAS[evento],
      key: claveIncidencia(payload.incidenciaId),
      payload,
    });
  }

  /** GET /obras/:obraId/incidencias: con el filtro del rol (CA-6.4). */
  async deObra(u: UsuarioActual, obraId: string, f: FiltroLista) {
    exigirInterno(u);
    const obra = await this.acceso.obra(u, obraId);
    const alcance = alcanceLista(u);
    if (!alcance) throw new ErrorNegocio('SIN_PERMISO');
    const filas = await this.prisma.incidencia.findMany({
      where: {
        obraId,
        ...(f.estado && { estado: f.estado }),
        ...(f.tipo && { tipo: f.tipo }),
        ...(f.criticidad && { criticidad: f.criticidad }),
        ...whereAlcance(alcance),
      },
      include: INCLUDE_RESUMEN,
    });
    const arq = u.perfil === 'ARQUITECTA';
    return {
      obra: { id: obra.id, nombre: obra.nombre, estado: obra.estado },
      incidencias: filas.sort(porCriticidad).map((i) => resumenVista(i, arq)),
    };
  }

  /**
   * GET /incidencias (H14). Con `pendientes`, la Arquitecta ve Abiertas y
   * Resueltas (lo que espera su acción) y aparte las En gestión; el
   * responsable, sus En gestión. Hasta 200.
   */
  async bandeja(u: UsuarioActual, f: FiltroBandeja) {
    exigirInterno(u);
    const alcance = alcanceLista(u);
    if (!alcance) throw new ErrorNegocio('SIN_PERMISO');
    const base: Prisma.IncidenciaWhereInput = {
      obra: await this.acceso.filtroObras(u),
      ...(f.obraId && { obraId: f.obraId }),
      ...(f.criticidad && { criticidad: f.criticidad }),
    };
    const arq = u.perfil === 'ARQUITECTA';
    const buscar = async (where: Prisma.IncidenciaWhereInput) =>
      (
        await this.prisma.incidencia.findMany({
          where: { ...base, ...where },
          include: INCLUDE_RESUMEN,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: LIMITE_BANDEJA,
        })
      )
        .sort(porCriticidad)
        .map((i) => resumenVista(i, arq));
    if (!f.pendientes)
      return {
        incidencias: await buscar({
          ...(f.estado && { estado: f.estado }),
          ...whereAlcance(alcance),
        }),
      };
    if (arq)
      return {
        incidencias: await buscar({ estado: { in: ['ABIERTA', 'RESUELTA'] } }),
        enGestion: await buscar({ estado: 'EN_GESTION' }),
      };
    return {
      incidencias: await buscar({ estado: 'EN_GESTION', responsableId: u.id }),
    };
  }

  /** GET /obras/:obraId/incidencias/responsables (CA-3.1): solo la Arquitecta. */
  async responsables(u: UsuarioActual, obraId: string) {
    exigirArquitecta(u);
    await this.acceso.obra(u, obraId);
    return candidatos(this.prisma, obraId);
  }

  /** GET /incidencias/:id: la proyección del rol (§6.6). */
  detalle(u: UsuarioActual, id: string) {
    return this.publicar(u, id);
  }

  /** GET /incidencias/:id/fotos/:fotoId: solo una foto de esa incidencia (H18). */
  async foto(u: UsuarioActual, id: string, fotoId: string, miniatura: boolean) {
    await this.acceso.interna(u, id);
    return this.abrirFoto(id, fotoId, miniatura);
  }

  async abrirFoto(id: string, fotoId: string, miniatura: boolean) {
    const f = await this.prisma.fotoIncidencia.findFirst({
      where: { incidenciaId: id, archivoId: fotoId },
      select: { id: true },
    });
    if (!f) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(fotoId, miniatura);
  }

  // ------------------------------------------------------------ gestión

  /**
   * Transición o edición en una transacción: la incidencia con FOR UPDATE y
   * los roles de `u` sobre la fila bloqueada; `hacer` valida y escribe.
   * Responde la proyección del rol (200).
   */
  private async gestionar(
    u: UsuarioActual,
    id: string,
    hacer: (
      tx: Tx,
      inc: Awaited<ReturnType<typeof bloquearIncidencia>>,
      roles: RolIncidencia[],
    ) => Promise<void>,
  ) {
    await this.acceso.interna(u, id);
    await this.prisma.$transaction(async (tx) => {
      const inc = await bloquearIncidencia(tx, id);
      await hacer(tx, inc, rolesEnIncidencia(u, inc));
    });
    this.outbox.notify();
    return this.publicar(u, id);
  }

  /**
   * El rol antes que la versión y el estado (403, luego 409); la obra admite
   * gestión salvo Cerrada (H9). Devuelve el estado destino.
   */
  private exigirTransicion(
    inc: Awaited<ReturnType<typeof bloquearIncidencia>>,
    accion: AccionIncidencia,
    roles: RolIncidencia[],
    version: number,
  ) {
    const r = transicionIncidencia(inc.estado, accion, roles);
    if (!r.ok && r.error === 'SIN_PERMISO')
      throw new ErrorNegocio('SIN_PERMISO');
    exigirVersion(inc.version, version);
    if (!r.ok)
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        `No se puede ${accion.toLowerCase()} una incidencia en estado ${inc.estado}`,
      );
    exigirObraConGestion(inc.obra.estado);
    return r.a;
  }

  private payload(
    inc: Awaited<ReturnType<typeof bloquearIncidencia>>,
    u: UsuarioActual,
    extra: Partial<EventoIncidencia> = {},
  ): EventoIncidencia {
    return {
      obraId: inc.obraId,
      incidenciaId: inc.id,
      tipo: inc.tipo,
      criticidad: inc.criticidad,
      usuarioId: u.id,
      ...extra,
    };
  }

  /** POST /incidencias/:id/asignar (CA-3.1): asignar o reasignar dentro de En gestión (H8). */
  asignar(
    u: UsuarioActual,
    id: string,
    d: Asignacion,
    contexto?: ContextoPeticion,
  ) {
    return this.gestionar(u, id, async (tx, inc, roles) => {
      const a = this.exigirTransicion(inc, 'ASIGNAR', roles, d.version);
      await exigirCandidato(tx, inc.obraId, d.responsableId);
      await tx.incidencia.update({
        where: { id },
        data: {
          estado: a,
          responsableId: d.responsableId,
          version: { increment: 1 },
        },
      });
      await registrarEvento(tx, id, {
        accion: 'ASIGNAR',
        de: inc.estado,
        a,
        usuarioId: u.id,
        comentario: d.comentario,
        responsableId: d.responsableId,
      });
      await this.auditoria.registrar(
        {
          accion: 'INCIDENCIA_ASIGNADA',
          usuarioId: u.id,
          contexto,
          entidad: 'incidencia',
          entidadId: id,
          obraId: inc.obraId,
          detalle: {
            responsableId: d.responsableId,
            anteriorId: inc.responsableId,
          },
        },
        tx,
      );
      await this.emitir(
        tx,
        'asignada',
        this.payload(inc, u, {
          responsableId: d.responsableId,
          anteriorId: inc.responsableId,
        }),
      );
    });
  }

  /**
   * POST /incidencias/:id/resolver (CA-3.2): solo el responsable, con fotos
   * de resolución y comentario interno. En un bloqueo, desbloquea la tarea si
   * su bloqueo sigue abierto (CA-4.2, H6).
   */
  resolver(
    u: UsuarioActual,
    id: string,
    d: Resolucion,
    contexto?: ContextoPeticion,
  ) {
    return this.gestionar(u, id, async (tx, inc, roles) => {
      const a = this.exigirTransicion(inc, 'RESOLVER', roles, d.version);
      await exigirFotos(tx, {
        obraId: inc.obraId,
        ids: d.fotoIds,
        u,
        entidad: ENTIDAD_FOTO,
      });
      await tx.incidencia.update({
        where: { id },
        data: {
          estado: a,
          resueltaEn: this.reloj.ahora(),
          version: { increment: 1 },
        },
      });
      const ev = await registrarEvento(tx, id, {
        accion: 'RESOLVER',
        de: inc.estado,
        a,
        usuarioId: u.id,
        comentario: d.comentario,
      });
      await vincularFotos(tx, {
        incidenciaId: id,
        eventoId: ev.id,
        momento: 'RESOLUCION',
        ids: d.fotoIds,
        usuarioId: u.id,
      });
      const desbloqueada =
        inc.tipo === 'BLOQUEO_TAREA' &&
        (await this.bloqueo.desbloquear(tx, {
          incidenciaId: id,
          usuarioId: u.id,
          comentario: d.comentario,
        }));
      await this.auditoria.registrar(
        {
          accion: 'INCIDENCIA_RESUELTA',
          usuarioId: u.id,
          contexto,
          entidad: 'incidencia',
          entidadId: id,
          obraId: inc.obraId,
          detalle: { fotoIds: d.fotoIds, desbloqueada },
        },
        tx,
      );
      await this.emitir(
        tx,
        'resuelta',
        this.payload(inc, u, { responsableId: inc.responsableId }),
      );
    });
  }

  /** POST /incidencias/:id/cerrar (CA-3.3): la Arquitecta, con comentario visible opcional (H11). */
  cerrar(u: UsuarioActual, id: string, d: Cierre, contexto?: ContextoPeticion) {
    return this.gestionar(u, id, async (tx, inc, roles) => {
      const a = this.exigirTransicion(inc, 'CERRAR', roles, d.version);
      await tx.incidencia.update({
        where: { id },
        data: {
          estado: a,
          cerradaEn: this.reloj.ahora(),
          version: { increment: 1 },
        },
      });
      await registrarEvento(tx, id, {
        accion: 'CERRAR',
        de: inc.estado,
        a,
        usuarioId: u.id,
        comentario: d.comentario,
        comentarioVisible: d.comentarioVisible ?? false,
      });
      await this.auditoria.registrar(
        {
          accion: 'INCIDENCIA_CERRADA',
          usuarioId: u.id,
          contexto,
          entidad: 'incidencia',
          entidadId: id,
          obraId: inc.obraId,
          detalle: { comentarioVisible: d.comentarioVisible ?? false },
        },
        tx,
      );
      await this.emitir(
        tx,
        'cerrada',
        this.payload(inc, u, { responsableId: inc.responsableId }),
      );
    });
  }

  /**
   * POST /incidencias/:id/reabrir (CA-3.3, CA-4.3): vuelve a En gestión con
   * el mismo responsable. Un bloqueo vuelve a bloquear la tarea, que tiene
   * que seguir en curso con la obra en curso (H7); si no, 409.
   */
  reabrir(
    u: UsuarioActual,
    id: string,
    d: Reapertura,
    contexto?: ContextoPeticion,
  ) {
    return this.gestionar(u, id, async (tx, inc, roles) => {
      const a = this.exigirTransicion(inc, 'REABRIR', roles, d.version);
      await tx.incidencia.update({
        where: { id },
        data: {
          estado: a,
          resueltaEn: null,
          cerradaEn: null,
          version: { increment: 1 },
        },
      });
      await registrarEvento(tx, id, {
        accion: 'REABRIR',
        de: inc.estado,
        a,
        usuarioId: u.id,
        comentario: d.motivo,
        comentarioVisible: d.comentarioVisible ?? false,
      });
      if (inc.tipo === 'BLOQUEO_TAREA')
        await this.bloqueo
          .bloquear(tx, {
            tareaId: inc.tareaId!,
            incidenciaId: id,
            motivo: d.motivo,
            usuarioId: u.id,
          })
          .catch((e: unknown) => {
            if (e instanceof ErrorNegocio && e.codigo === 'TRANSICION_INVALIDA')
              throw new ErrorNegocio(
                'TRANSICION_INVALIDA',
                'La tarea ya no está en curso: abrí una incidencia nueva',
              );
            throw e;
          });
      await this.auditoria.registrar(
        {
          accion: 'INCIDENCIA_REABIERTA',
          usuarioId: u.id,
          contexto,
          entidad: 'incidencia',
          entidadId: id,
          obraId: inc.obraId,
          detalle: { motivo: d.motivo, desde: inc.estado },
        },
        tx,
      );
      await this.emitir(
        tx,
        'reabierta',
        this.payload(inc, u, { responsableId: inc.responsableId }),
      );
    });
  }

  /**
   * PATCH /incidencias/:id (CA-1.5, CA-6.2, H16): criticidad, visibilidad y
   * contactos externos, solo la Arquitecta, sin cambiar el estado. Evento
   * EDITAR y auditoría con antes y después; sin aviso. Sin cambios reales no
   * escribe nada y responde la vista (T016 R7).
   */
  editar(
    u: UsuarioActual,
    id: string,
    d: Edicion,
    contexto?: ContextoPeticion,
  ) {
    return this.gestionar(u, id, async (tx, inc, roles) => {
      if (!puedeEditar(roles)) throw new ErrorNegocio('SIN_PERMISO');
      exigirVersion(inc.version, d.version);
      exigirObraConGestion(inc.obra.estado);
      const antes: Record<string, unknown> = {};
      const despues: Record<string, unknown> = {};
      if (d.criticidad !== undefined && d.criticidad !== inc.criticidad) {
        antes.criticidad = inc.criticidad;
        despues.criticidad = d.criticidad;
      }
      if (
        d.visibleCliente !== undefined &&
        d.visibleCliente !== inc.visibleCliente
      ) {
        antes.visibleCliente = inc.visibleCliente;
        despues.visibleCliente = d.visibleCliente;
      }
      if (d.contactoExternoIds !== undefined) {
        const actuales = (
          await tx.incidenciaContactoExterno.findMany({
            where: { incidenciaId: id },
            select: { contactoExternoId: true },
          })
        )
          .map((c) => c.contactoExternoId)
          .sort();
        const nuevos = [...d.contactoExternoIds].sort();
        if (actuales.join() !== nuevos.join()) {
          await exigirContactos(tx, inc.obra, nuevos);
          await tx.incidenciaContactoExterno.deleteMany({
            where: { incidenciaId: id },
          });
          if (nuevos.length)
            await tx.incidenciaContactoExterno.createMany({
              data: nuevos.map((contactoExternoId) => ({
                incidenciaId: id,
                contactoExternoId,
                vinculadoPor: u.id,
              })),
            });
          antes.contactoExternoIds = actuales;
          despues.contactoExternoIds = nuevos;
        }
      }
      // T016 R7: sin cambios reales no se escribe (ni versión ni evento).
      if (Object.keys(despues).length === 0) return;
      await tx.incidencia.update({
        where: { id },
        data: {
          ...(d.criticidad !== undefined && { criticidad: d.criticidad }),
          ...(d.visibleCliente !== undefined && {
            visibleCliente: d.visibleCliente,
          }),
          version: { increment: 1 },
        },
      });
      const detalle = { antes, despues } as Prisma.InputJsonValue;
      await registrarEvento(tx, id, {
        accion: 'EDITAR',
        de: inc.estado,
        a: inc.estado,
        usuarioId: u.id,
        detalle,
      });
      await this.auditoria.registrar(
        {
          accion: 'INCIDENCIA_EDITADA',
          usuarioId: u.id,
          contexto,
          entidad: 'incidencia',
          entidadId: id,
          obraId: inc.obraId,
          detalle,
        },
        tx,
      );
    });
  }

  // ------------------------------------------------------------ adicional

  /**
   * POST /incidencias/:id/adicional (CA-5.1, H15): solo la Arquitecta y en un
   * problema técnico, con la obra en un estado de apertura y en cualquier
   * estado de la incidencia. Uno solo por incidencia: con FOR UPDATE, si ya
   * tiene adicional devuelve ese (200); si no, ADICIONAL_INCIDENCIA crea el
   * presupuesto OBRA en Borrador con el objeto y la dirección (201).
   */
  async adicional(
    u: UsuarioActual,
    id: string,
    d: PedidoAdicional,
    contexto?: ContextoPeticion,
  ): Promise<ResultadoAlta<{ presupuesto: { id: string; numero: string } }>> {
    await this.acceso.interna(u, id);
    exigirArquitecta(u);
    return this.prisma.$transaction(async (tx) => {
      const inc = await bloquearIncidencia(tx, id);
      if (inc.tipo !== 'PROBLEMA_TECNICO')
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Solo un problema técnico genera un adicional',
        );
      if (!obraAdmiteApertura(inc.obra.estado))
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'La obra no admite adicionales en su estado',
        );
      if (inc.presupuestoAdicionalId) {
        const p = await tx.presupuesto.findUniqueOrThrow({
          where: { id: inc.presupuestoAdicionalId },
          select: { id: true, numero: true },
        });
        return { recurso: { presupuesto: p }, existente: true };
      }
      const obra = await tx.obra.findUniqueOrThrow({
        where: { id: inc.obraId },
        select: {
          clienteId: true,
          ficha: { select: { direccion: true } },
          presupuesto: { select: { direccion: true } },
        },
      });
      const p = await this.adicionales.crear(
        tx,
        {
          id: d.presupuestoId,
          clienteId: obra.clienteId,
          obraId: inc.obraId,
          objeto: objetoAdicional(inc.descripcion),
          direccion: obra.ficha?.direccion ?? obra.presupuesto.direccion,
        },
        u,
      );
      await tx.incidencia.update({
        where: { id },
        data: { presupuestoAdicionalId: p.id },
      });
      await this.auditoria.registrar(
        {
          accion: 'INCIDENCIA_ADICIONAL_GENERADO',
          usuarioId: u.id,
          contexto,
          entidad: 'incidencia',
          entidadId: id,
          obraId: inc.obraId,
          detalle: { presupuestoId: p.id, numero: p.numero },
        },
        tx,
      );
      return { recurso: { presupuesto: p }, existente: false };
    });
  }
}
