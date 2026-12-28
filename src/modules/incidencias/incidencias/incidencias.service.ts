import { Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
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
  AccesoIncidencias,
  exigirArquitecta,
  exigirInterno,
  tareaDeLaObra,
  tareaDelContratista,
} from '../acceso.js';
import {
  criticidadInicial,
  obraAdmiteApertura,
  tiposPermitidos,
} from '../dominio/reglas.js';
import { type AlcanceLista, alcanceLista } from '../dominio/visibilidad.js';
import type {
  FiltroBandeja,
  FiltroLista,
  NuevaIncidencia,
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
import { candidatos } from '../responsables.js';
import { bloquearObraCompartida, registrarEvento } from '../transiciones.js';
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
export async function exigirContactos(tx: Tx, obra: Obra, ids: string[]) {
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

/**
 * RF-1 y RF-6: alta y lecturas de incidencias (estudio y contratista). El
 * alta es idempotente con el id del cliente y nace ABIERTA con el evento
 * ABRIR y las fotos de apertura (CA-1.4).
 */
@Injectable()
export class IncidenciasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoIncidencias,
    private readonly archivos: ArchivosService,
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
}
