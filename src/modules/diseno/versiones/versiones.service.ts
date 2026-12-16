import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  CHECKLIST_COMPLETO,
  type ChecklistCompletoPort,
} from '../../obras/checklist/checklist.service.js';
import { AccesoDiseno } from '../acceso.js';
import { enVisor } from '../dominio/archivos.js';
import { transicionVersion } from '../dominio/estados.js';
import type {
  ConVersion,
  Devolucion,
  EdicionVersion,
  FiltroVersiones,
  NuevaVersion,
  Publicacion,
} from '../esquemas.js';
import {
  claveAmbiente,
  EVENTOS_DISENO,
  type EventoVersion,
} from '../eventos.js';
import {
  ambientesDelChecklist,
  bloquearAmbiente,
  bloquearVersion,
  cambiarObservacion,
  cambiarVersion,
  exigir,
  type Tx,
} from '../transiciones.js';
import { filtroPorRol, nombreDe, versionCorta } from '../vistas.js';

/**
 * Versiones del diseño (RF-1, RF-2, RF-4, RF-6): el Diseñador las arma y
 * publica, la Arquitecta libera o devuelve la primera de cada ambiente.
 */
@Injectable()
export class VersionesDiseno {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoDiseno,
    private readonly archivos: ArchivosService,
    @Inject(CHECKLIST_COMPLETO)
    private readonly checklist: ChecklistCompletoPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Resumen por ambiente: los del checklist y los que ya tienen fila. */
  async resumen(u: UsuarioActual, obraId: string) {
    const { obra, rol } = await this.acceso.obra(u, obraId);
    const [nombres, filas, versiones, abiertas] = await Promise.all([
      ambientesDelChecklist(this.prisma, obraId),
      this.prisma.ambienteDiseno.findMany({ where: { obraId } }),
      this.prisma.versionDiseno.findMany({
        where: { obraId, ...filtroPorRol(rol) },
        include: { ambiente: { select: { nombre: true } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.marcadorDiseno.groupBy({
        by: ['ambienteId'],
        where: {
          ambiente: { obraId },
          estado: { not: 'APROBADO' },
          ...(rol === 'CLI' ? { interno: false } : {}),
        },
        _count: true,
      }),
    ]);
    const porNombre = new Map(filas.map((f) => [f.nombre, f]));
    const todos = [...new Set([...nombres, ...filas.map((f) => f.nombre)])];
    const ambientes = todos.flatMap((nombre) => {
      const f = porNombre.get(nombre);
      const suyas = f ? versiones.filter((v) => v.ambienteId === f.id) : [];
      // El cliente no ve ambientes sin nada publicado ni las exclusiones.
      if (rol === 'CLI' && (!suyas.length || f?.estado === 'EXCLUIDO'))
        return [];
      const vigente =
        suyas.find(
          (v) => v.id === f?.versionAprobadaId && f.estado === 'APROBADO',
        ) ??
        suyas.find((v) => v.estado === 'PUBLICADA') ??
        null;
      const ultima = suyas.at(-1) ?? null;
      return [
        {
          id: f?.id ?? null,
          nombre,
          estado: f?.estado ?? ('ABIERTO' as const),
          version: f?.version ?? 0,
          ...(rol === 'CLI'
            ? {}
            : { motivoExclusion: f?.motivoExclusion ?? null }),
          vigente: vigente ? versionCorta(vigente) : null,
          ultima: ultima ? versionCorta(ultima) : null,
          observacionesAbiertas:
            abiertas.find((a) => a.ambienteId === f?.id)?._count ?? 0,
        },
      ];
    });
    return {
      cerrado: obra.disenoCerradoEn !== null,
      cerradoEn: obra.disenoCerradoEn?.toISOString() ?? null,
      puedeEscribir: await this.acceso.puedeEscribir(u, rol, obra),
      ambientes,
    };
  }

  async listar(u: UsuarioActual, obraId: string, f: FiltroVersiones) {
    const { rol } = await this.acceso.obra(u, obraId);
    const vs = await this.prisma.versionDiseno.findMany({
      where: {
        obraId,
        ...filtroPorRol(rol),
        ...(f.ambienteId ? { ambienteId: f.ambienteId } : {}),
        ...(f.estado ? { estado: f.estado } : {}),
      },
      include: { ambiente: { select: { nombre: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return vs.map(versionCorta);
  }

  async detalle(u: UsuarioActual, versionId: string) {
    const { rol } = await this.acceso.version(u, versionId);
    const v = await this.prisma.versionDiseno.findUniqueOrThrow({
      where: { id: versionId },
      include: {
        ambiente: { select: { nombre: true } },
        archivos: { include: { archivo: true }, orderBy: { orden: 'asc' } },
        aprobacion: true,
        cambios: {
          where: { a: 'BORRADOR', de: 'POR_LIBERAR' },
          orderBy: { fecha: 'desc' },
          take: 1,
        },
      },
    });
    const dev = v.cambios[0];
    let aprobacion = null;
    if (v.aprobacion) {
      const quien = await this.prisma.usuario.findUnique({
        where: { id: v.aprobacion.usuarioId },
        select: { nombre: true, apellido: true },
      });
      aprobacion = {
        fecha: v.aprobacion.createdAt.toISOString(),
        por: quien ? nombreDe(quien) : '',
        texto: v.aprobacion.texto,
      };
    }
    return {
      ...versionCorta(v),
      notas: v.notas,
      archivos: v.archivos.map((a) => ({
        id: a.archivoId,
        nombre: a.archivo.nombre,
        mime: a.archivo.mime,
        bytes: a.archivo.bytes,
        tipo: a.tipo,
        paginas: a.paginas,
        enVisor: enVisor(a.tipo),
        miniatura: a.archivo.miniaturaKey !== null,
      })),
      // El comentario de una devolución es entre Arq y Dis (CA-2.1).
      ...(rol === 'CLI'
        ? {}
        : {
            devolucion:
              dev && v.estado === 'BORRADOR'
                ? {
                    comentario: dev.motivo ?? '',
                    fecha: dev.fecha.toISOString(),
                  }
                : null,
          }),
      aprobacion,
    };
  }

  /** CA-1.1: el Diseñador abre el borrador de un ambiente del checklist. */
  async crear(u: UsuarioActual, obraId: string, d: NuevaVersion) {
    const { obra, rol } = await this.acceso.obra(u, obraId);
    this.acceso.exigirRol(rol, 'DIS');
    const previa = await this.prisma.versionDiseno.findUnique({
      where: { id: d.id },
    });
    if (previa) {
      // Reintento del mismo pedido (Const. VI).
      if (previa.obraId !== obraId || previa.creadaPor !== u.id)
        throw new ErrorNegocio('CONFLICTO', 'El id ya existe');
      return this.detalle(u, previa.id);
    }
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
    await this.prisma.$transaction(async (tx) => {
      const fila = await tx.ambienteDiseno.upsert({
        where: { obraId_nombre: { obraId, nombre: d.ambiente } },
        create: { obraId, nombre: d.ambiente },
        update: {},
      });
      const a = await bloquearAmbiente(tx, fila.id);
      if (a.estado === 'APROBADO') throw new ErrorNegocio('AMBIENTE_CERRADO');
      if (a.estado === 'EXCLUIDO')
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'El ambiente está marcado "Sin diseño"',
        );
      const enCurso = await tx.versionDiseno.count({
        where: {
          ambienteId: a.id,
          estado: { in: ['BORRADOR', 'POR_LIBERAR'] },
        },
      });
      if (enCurso) throw new ErrorNegocio('VERSION_EN_CURSO');
      await tx.versionDiseno.create({
        data: {
          id: d.id,
          obraId,
          ambienteId: a.id,
          titulo: d.titulo,
          notas: d.notas ?? null,
          creadaPor: u.id,
        },
      });
      await tx.cambioEstadoVersionDiseno.create({
        data: { versionId: d.id, de: null, a: 'BORRADOR', usuarioId: u.id },
      });
    });
    return this.detalle(u, d.id);
  }

  /** Para escribir sobre una versión: rol, obra activa y ambiente abierto. */
  private async paraEscribir(u: UsuarioActual, versionId: string) {
    const r = await this.acceso.version(u, versionId);
    this.acceso.exigirEscritura(r.obra);
    return r;
  }

  async editar(u: UsuarioActual, versionId: string, d: EdicionVersion) {
    const { rol } = await this.paraEscribir(u, versionId);
    this.acceso.exigirRol(rol, 'DIS');
    await this.prisma.$transaction(async (tx) => {
      const v = await bloquearVersion(tx, versionId, d.version);
      if (v.estado !== 'BORRADOR')
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Solo se edita un borrador',
        );
      await tx.versionDiseno.update({
        where: { id: v.id },
        data: {
          ...(d.titulo !== undefined ? { titulo: d.titulo } : {}),
          ...(d.notas !== undefined ? { notas: d.notas } : {}),
          version: { increment: 1 },
        },
      });
    });
    return this.detalle(u, versionId);
  }

  /** Solo un borrador que nunca se publicó (ni a la Arquitecta). */
  async descartar(u: UsuarioActual, versionId: string) {
    const { rol } = await this.paraEscribir(u, versionId);
    this.acceso.exigirRol(rol, 'DIS');
    const archivoIds = await this.prisma.$transaction(async (tx) => {
      const v = await bloquearVersion(tx, versionId);
      if (v.estado !== 'BORRADOR' || v.numero !== null)
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Solo se descarta un borrador que nunca se publicó',
        );
      const archivos = await tx.archivoVersionDiseno.findMany({
        where: { versionId },
        select: { archivoId: true },
      });
      await tx.archivoVersionDiseno.deleteMany({ where: { versionId } });
      await tx.cambioEstadoVersionDiseno.deleteMany({ where: { versionId } });
      await tx.versionDiseno.delete({ where: { id: versionId } });
      return archivos.map((a) => a.archivoId);
    });
    for (const id of archivoIds)
      await this.archivos.borrar(id).catch(() => undefined);
  }

  /** Solo en BORRADOR (el ambiente se bloquea para no cruzarse con publicar). */
  async quitarArchivo(u: UsuarioActual, versionId: string, archivoId: string) {
    const { rol } = await this.paraEscribir(u, versionId);
    this.acceso.exigirRol(rol, 'DIS');
    await this.prisma.$transaction(async (tx) => {
      const v = await bloquearVersion(tx, versionId);
      if (v.estado !== 'BORRADOR')
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Solo se quitan archivos de un borrador',
        );
      const r = await tx.archivoVersionDiseno.deleteMany({
        where: { versionId, archivoId },
      });
      if (!r.count) throw new ErrorNegocio('NO_ENCONTRADO');
    });
    await this.archivos.borrar(archivoId).catch(() => undefined);
  }

  /**
   * CA-1.3: numera y publica. La v1 de un ambiente espera a la Arquitecta; de
   * la v2 en adelante va directo al cliente y reemplaza a la publicada.
   * CA-4.1: las observaciones de `resuelve` pasan a Corregido.
   */
  async publicar(u: UsuarioActual, versionId: string, d: Publicacion) {
    const { version, rol } = await this.paraEscribir(u, versionId);
    this.acceso.exigirRol(rol, 'DIS');
    const ahora = this.reloj.ahora();
    await this.prisma.$transaction(async (tx) => {
      const a = await bloquearAmbiente(tx, version.ambienteId);
      if (a.estado !== 'ABIERTO') throw new ErrorNegocio('AMBIENTE_CERRADO');
      const v = await bloquearVersion(tx, versionId, d.version);
      if (!(await tx.archivoVersionDiseno.count({ where: { versionId } })))
        throw new ErrorNegocio('VERSION_SIN_ARCHIVOS');
      let numero = v.numero;
      if (numero === null) {
        const max = await tx.versionDiseno.aggregate({
          where: { ambienteId: a.id },
          _max: { numero: true },
        });
        numero = (max._max.numero ?? 0) + 1;
      }
      const primera = numero === 1;
      const destino = exigir(
        transicionVersion(primera ? 'PUBLICAR_V1' : 'PUBLICAR', v.estado, rol),
        'publicar la versión',
      );
      const resuelve = [...new Set(d.resuelve ?? [])];
      if (resuelve.length) {
        if (primera)
          throw new ErrorNegocio(
            'VALIDACION',
            'La primera versión no resuelve observaciones',
          );
        const ms = await tx.marcadorDiseno.findMany({
          where: {
            id: { in: resuelve },
            ambienteId: a.id,
            estado: { in: ['PENDIENTE', 'EN_REVISION'] },
          },
        });
        if (ms.length !== resuelve.length)
          throw new ErrorNegocio(
            'VALIDACION',
            'Alguna observación no es de este ambiente o ya no está abierta',
          );
        for (const m of ms) {
          await tx.$executeRaw`SELECT 1 FROM marcadores_diseno WHERE id = ${m.id}::uuid FOR UPDATE`;
          await cambiarObservacion(tx, m, 'CORREGIDO', {
            usuarioId: u.id,
            versionResolventeId: v.id,
          });
        }
      }
      if (!primera) {
        const anterior = await tx.versionDiseno.findFirst({
          where: { ambienteId: a.id, estado: 'PUBLICADA' },
        });
        if (anterior)
          await cambiarVersion(tx, anterior, 'REEMPLAZADA', {
            usuarioId: u.id,
          });
      }
      await cambiarVersion(tx, v, destino, {
        usuarioId: u.id,
        extra: { numero, ...(primera ? {} : { publicadaEn: ahora }) },
      });
      await this.evento(
        tx,
        primera ? EVENTOS_DISENO.porLiberar : EVENTOS_DISENO.publicada,
        { obraId: v.obraId, ambienteId: a.id, versionId, usuarioId: u.id },
      );
    });
    this.outbox.notify();
    return this.detalle(u, versionId);
  }

  /** CA-2.2, CA-2.3: la Arquitecta libera la v1 con el checklist del ambiente completo. */
  async liberar(
    u: UsuarioActual,
    versionId: string,
    d: ConVersion,
    contexto?: ContextoPeticion,
  ) {
    const { version, rol } = await this.paraEscribir(u, versionId);
    this.acceso.exigirRol(rol, 'ARQ');
    const ahora = this.reloj.ahora();
    await this.prisma.$transaction(async (tx) => {
      const a = await bloquearAmbiente(tx, version.ambienteId);
      if (a.estado !== 'ABIERTO') throw new ErrorNegocio('AMBIENTE_CERRADO');
      const v = await bloquearVersion(tx, versionId, d.version);
      const destino = exigir(
        transicionVersion('LIBERAR', v.estado, rol),
        'liberar la versión',
      );
      // Con el ambiente y la versión bloqueados: lo último que se mira antes de publicar.
      const faltantes = await this.checklist.pendientes(
        version.obraId,
        version.ambiente.nombre,
      );
      if (faltantes.length)
        throw new ErrorNegocio('CHECKLIST_INCOMPLETO', undefined, {
          faltantes,
        });
      await cambiarVersion(tx, v, destino, {
        usuarioId: u.id,
        extra: { publicadaEn: ahora, liberadaPor: u.id, liberadaEn: ahora },
      });
      await this.auditoria.registrar(
        {
          accion: 'DISENO_V1_LIBERADA',
          usuarioId: u.id,
          contexto,
          entidad: 'version-diseno',
          entidadId: v.id,
          obraId: v.obraId,
          detalle: { ambiente: a.nombre },
        },
        tx,
      );
      await this.evento(tx, EVENTOS_DISENO.publicada, {
        obraId: v.obraId,
        ambienteId: a.id,
        versionId,
        usuarioId: u.id,
      });
    });
    this.outbox.notify();
    return this.detalle(u, versionId);
  }

  /** CA-2.1: vuelve al Diseñador con comentario; sigue siendo la v1. */
  async devolver(
    u: UsuarioActual,
    versionId: string,
    d: Devolucion,
    contexto?: ContextoPeticion,
  ) {
    const { rol } = await this.paraEscribir(u, versionId);
    this.acceso.exigirRol(rol, 'ARQ');
    await this.prisma.$transaction(async (tx) => {
      const v = await bloquearVersion(tx, versionId, d.version);
      const destino = exigir(
        transicionVersion('DEVOLVER', v.estado, rol),
        'devolver la versión',
      );
      await cambiarVersion(tx, v, destino, {
        usuarioId: u.id,
        motivo: d.comentario,
      });
      await this.auditoria.registrar(
        {
          accion: 'DISENO_V1_DEVUELTA',
          usuarioId: u.id,
          contexto,
          entidad: 'version-diseno',
          entidadId: v.id,
          obraId: v.obraId,
        },
        tx,
      );
      await this.evento(tx, EVENTOS_DISENO.devuelta, {
        obraId: v.obraId,
        ambienteId: v.ambienteId,
        versionId,
        usuarioId: u.id,
        comentario: d.comentario,
      });
    });
    this.outbox.notify();
    return this.detalle(u, versionId);
  }

  /** CA-6.1: el Diseñador marca la publicada como lista para aprobar. */
  async listaParaAprobar(u: UsuarioActual, versionId: string, d: ConVersion) {
    const { version, rol } = await this.paraEscribir(u, versionId);
    this.acceso.exigirRol(rol, 'DIS');
    await this.prisma.$transaction(async (tx) => {
      const a = await bloquearAmbiente(tx, version.ambienteId);
      if (a.estado !== 'ABIERTO') throw new ErrorNegocio('AMBIENTE_CERRADO');
      const v = await bloquearVersion(tx, versionId, d.version);
      if (v.estado !== 'PUBLICADA' || v.listaParaAprobarEn)
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Solo una versión publicada y no marcada todavía',
        );
      await tx.versionDiseno.update({
        where: { id: v.id },
        data: {
          listaParaAprobarEn: this.reloj.ahora(),
          version: { increment: 1 },
        },
      });
      await this.evento(tx, EVENTOS_DISENO.listaParaAprobar, {
        obraId: v.obraId,
        ambienteId: a.id,
        versionId,
        usuarioId: u.id,
      });
    });
    this.outbox.notify();
    return this.detalle(u, versionId);
  }

  private evento(tx: Tx, topico: string, e: EventoVersion) {
    return this.outbox.add(tx, {
      topic: topico,
      key: claveAmbiente(e.ambienteId),
      payload: e,
    });
  }
}
