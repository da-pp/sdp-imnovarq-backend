import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { EstadoTarea } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  AccesoMateriales,
  ESTADOS_CON_ESCRITURA,
  exigirObraAbierta,
} from '../acceso.js';
import { transicionPedido } from '../dominio/estados.js';
import type {
  AprobacionPedido,
  EdicionPedido,
  NuevosPedidos,
  PedidoMaterialEntrada,
  RechazoPedido,
} from '../esquemas.js';
import {
  claveObraMateriales,
  EVENTOS_MATERIALES,
  type EventoPedidoRechazado,
  type EventoPedidosCargados,
} from '../eventos.js';
import {
  bloquearPedido,
  cambiarPedido,
  exigir,
  type Tx,
} from '../transiciones.js';
import {
  compraVista,
  entregaVista,
  INCLUDE_COMPRA,
  INCLUDE_ENTREGA,
  pedidoVista,
} from '../vistas.js';

/** H16: después de aceptar, se piden más materiales mientras la tarea no se apruebe. */
const TAREA_ADMITE_PEDIDOS: readonly EstadoTarea[] = [
  'ACEPTADA',
  'EN_CURSO',
  'BLOQUEADA',
  'EN_REVISION',
  'CON_CORRECCIONES',
];

/** Datos de un pedido nuevo, al aceptar (007) o después (009). */
export function datosPedido(
  p: PedidoMaterialEntrada & { id?: string },
  base: {
    asignacionId: string;
    tareaId: string;
    obraId: string;
    usuarioId: string;
  },
) {
  return {
    ...(p.id && { id: p.id }),
    asignacionId: base.asignacionId,
    tareaId: base.tareaId,
    obraId: base.obraId,
    cargadoPor: base.usuarioId,
    material: p.material,
    cantidad: p.cantidad,
    unidad: p.unidad ?? null,
    nota: p.nota ?? null,
    fechaNecesaria: new Date(`${p.fechaNecesaria}T00:00:00Z`),
  };
}

/** Evento de pedidos nuevos (CA-1.2); lo usa también la aceptación de la 007. */
export async function eventoPedidosCargados(
  outbox: Outbox<Tx>,
  tx: Tx,
  e: EventoPedidosCargados,
): Promise<void> {
  await outbox.add(tx, {
    topic: EVENTOS_MATERIALES.pedidosCargados,
    key: claveObraMateriales(e.obraId),
    payload: e,
  });
}

/** Pedidos del contratista (RF-1) y revisión de la Arquitecta (RF-2). */
@Injectable()
export class PedidosMaterial {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoMateriales,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** CA-1.1: pedidos posteriores a la aceptación, idempotentes por id. */
  async cargar(u: UsuarioActual, tareaId: string, cuerpo: NuevosPedidos) {
    const t = await this.acceso.tareaDelContratista(u, tareaId);
    const ids = cuerpo.pedidos.map((p) => p.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM tareas WHERE id = ${tareaId}::uuid FOR UPDATE`;
      const tarea = await tx.tarea.findUniqueOrThrow({
        where: { id: tareaId },
        include: { asignacionVigente: true, obra: true },
      });
      const a = tarea.asignacionVigente;
      if (!a || a.contratistaId !== u.id || a.cerradaEn)
        throw new ErrorNegocio('NO_ENCONTRADO');
      if (!TAREA_ADMITE_PEDIDOS.includes(tarea.estado))
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Los materiales se piden después de aceptar la tarea',
        );
      exigirObraAbierta(tarea.obra);
      const existentes = new Set(
        (
          await tx.pedidoMaterialTarea.findMany({
            where: { id: { in: ids } },
            select: { id: true, tareaId: true },
          })
        ).map((p) => {
          if (p.tareaId !== tareaId) throw new ErrorNegocio('CONFLICTO');
          return p.id;
        }),
      );
      const nuevos = cuerpo.pedidos.filter((p) => !existentes.has(p.id));
      if (nuevos.length === 0) return;
      await tx.pedidoMaterialTarea.createMany({
        data: nuevos.map((p) =>
          datosPedido(p, {
            asignacionId: a.id,
            tareaId,
            obraId: t.obraId,
            usuarioId: u.id,
          }),
        ),
      });
      await eventoPedidosCargados(this.outbox, tx, {
        obraId: t.obraId,
        tareaId,
        pedidoIds: nuevos.map((p) => p.id),
        usuarioId: u.id,
      });
    });
    this.outbox.notify();
    const pedidos = await this.prisma.pedidoMaterialTarea.findMany({
      where: { id: { in: ids }, tareaId },
      orderBy: { createdAt: 'asc' },
    });
    return { pedidos: pedidos.map(pedidoVista) };
  }

  /** CA-1.3: los pedidos de su tarea, con su estado y el motivo del rechazo. */
  async mios(u: UsuarioActual, tareaId: string) {
    await this.acceso.tareaDelContratista(u, tareaId);
    const ps = await this.prisma.pedidoMaterialTarea.findMany({
      where: { tareaId },
      orderBy: { createdAt: 'asc' },
    });
    return ps.map(pedidoVista);
  }

  /** CA-1.1: los ítems de la tarea como sugerencia de material (sin precios). */
  async sugerencias(u: UsuarioActual, tareaId: string) {
    await this.acceso.tarea(u, tareaId);
    // T028: en un encargo, lo que incluye la partida (o sus viñetas, o su título).
    const t = await this.prisma.tarea.findUniqueOrThrow({
      where: { id: tareaId },
      select: {
        partida: { select: { titulo: true, incluye: true, vinietas: true } },
      },
    });
    const dePartida = t.partida
      ? (t.partida.incluye.length
          ? t.partida.incluye
          : t.partida.vinietas.length
            ? t.partida.vinietas
            : [t.partida.titulo]
        ).map((material) => ({ material, unidad: '' }))
      : [];
    const items = await this.prisma.tareaItem.findMany({
      where: { tareaId },
      select: {
        item: { select: { descripcion: true, unidad: true, orden: true } },
      },
      orderBy: { item: { orden: 'asc' } },
    });
    const vistos = new Set<string>();
    return items
      .map((i) => ({ material: i.item.descripcion, unidad: i.item.unidad }))
      .concat(dePartida)
      .filter((s) => {
        const k = `${s.material}|${s.unidad}`;
        if (vistos.has(k)) return false;
        vistos.add(k);
        return true;
      });
  }

  /** CA-2.1: lo que espera a la Arquitecta, agrupado por obra (Constitución X). */
  async pendientes(u: UsuarioActual) {
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    const abiertas = {
      estado: { in: [...ESTADOS_CON_ESCRITURA] },
    };
    const [ps, entregas] = await Promise.all([
      this.prisma.pedidoMaterialTarea.findMany({
        where: { estado: { in: ['PEDIDO', 'APROBADO'] }, obra: abiertas },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.entregaMaterial.findMany({
        where: {
          obra: abiertas,
          OR: [
            { tipo: 'REPOSICION', estado: 'EN_TRANSITO', fecha: null },
            { estado: 'CON_FALTANTES' },
          ],
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const obraIds = [
      ...new Set([
        ...ps.map((p) => p.obraId),
        ...entregas.map((e) => e.obraId),
      ]),
    ];
    const obras = await this.prisma.obra.findMany({
      where: { id: { in: obraIds } },
      select: { id: true, nombre: true },
      orderBy: { nombre: 'asc' },
    });
    return obras.map((o) => ({
      obraId: o.id,
      obra: o.nombre,
      pedidos: ps
        .filter((p) => p.obraId === o.id && p.estado === 'PEDIDO')
        .map(pedidoVista),
      listaCompras: ps
        .filter((p) => p.obraId === o.id && p.estado === 'APROBADO')
        .map(pedidoVista),
      reposiciones: entregas
        .filter(
          (e) =>
            e.obraId === o.id &&
            e.tipo === 'REPOSICION' &&
            e.estado === 'EN_TRANSITO',
        )
        .map((e) => ({ id: e.id, origenEntregaId: e.origenEntregaId })),
      conFaltantes: entregas
        .filter((e) => e.obraId === o.id && e.estado === 'CON_FALTANTES')
        .map((e) => ({
          id: e.id,
          recibidaEn: e.recibidaEn?.toISOString() ?? null,
        })),
    }));
  }

  /**
   * Pestaña Materiales: Arquitecta todo; Administración, compras y entregas
   * (CA-3.5); el contratista, lo de sus tareas sin dinero (regla 1).
   */
  async vistaDeObra(u: UsuarioActual, obraId: string) {
    if (u.perfil === 'CONTRATISTA') return this.vistaDelContratista(u, obraId);
    if (u.perfil !== 'ARQUITECTA' && u.perfil !== 'ADMINISTRACION')
      throw new ErrorNegocio('NO_ENCONTRADO');
    await this.acceso.obra(u, obraId);
    const arq = u.perfil === 'ARQUITECTA';
    const [pedidos, compras, entregas] = await Promise.all([
      arq ? this.deObra(obraId) : { pedidos: [], listaCompras: [] },
      this.prisma.compraMaterial.findMany({
        where: { obraId },
        include: INCLUDE_COMPRA,
        orderBy: { registradaEn: 'asc' },
      }),
      this.prisma.entregaMaterial.findMany({
        where: { obraId },
        include: INCLUDE_ENTREGA,
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return {
      ...pedidos,
      compras: compras.map(compraVista),
      entregas: entregas.map((e) => entregaVista(e, arq ? 'ARQ' : 'ADM')),
    };
  }

  private async vistaDelContratista(u: UsuarioActual, obraId: string) {
    const suyas = { contratistaId: u.id, cerradaEn: null };
    const tareas = await this.prisma.tarea.findMany({
      where: { obraId, asignacionVigente: suyas },
      select: { id: true },
    });
    if (tareas.length === 0) throw new ErrorNegocio('NO_ENCONTRADO');
    const ids = tareas.map((t) => t.id);
    const [pedidos, entregas] = await Promise.all([
      this.prisma.pedidoMaterialTarea.findMany({
        where: { tareaId: { in: ids } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.entregaMaterial.findMany({
        where: {
          obraId,
          estado: { not: 'CANCELADA' },
          OR: [
            { receptorUsuarioId: u.id },
            { pedidos: { some: { pedido: { tareaId: { in: ids } } } } },
          ],
        },
        include: INCLUDE_ENTREGA,
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return {
      pedidos: pedidos.map(pedidoVista),
      listaCompras: [],
      compras: [],
      entregas: entregas.map((e) => entregaVista(e, 'CONT')),
    };
  }

  /** Pedidos de la obra para la pestaña Materiales (Arquitecta). */
  async deObra(obraId: string) {
    const ps = await this.prisma.pedidoMaterialTarea.findMany({
      where: { obraId },
      orderBy: { createdAt: 'asc' },
    });
    return {
      pedidos: ps.map(pedidoVista),
      listaCompras: ps.filter((p) => p.estado === 'APROBADO').map(pedidoVista),
    };
  }

  private async pedidoDeArquitecta(u: UsuarioActual, id: string) {
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    const p = await this.prisma.pedidoMaterialTarea.findUnique({
      where: { id },
      include: { obra: true },
    });
    if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
    exigirObraAbierta(p.obra);
    return p;
  }

  /** CA-2.1: la Arquitecta ajusta la cantidad; queda la original y se audita. */
  async editar(
    u: UsuarioActual,
    id: string,
    cuerpo: EdicionPedido,
    contexto?: ContextoPeticion,
  ) {
    await this.pedidoDeArquitecta(u, id);
    const r = await this.prisma.$transaction(async (tx) => {
      const p = await bloquearPedido(tx, id, cuerpo.version);
      if (p.estado !== 'PEDIDO')
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Solo se edita un pedido sin revisar',
        );
      const editado = await tx.pedidoMaterialTarea.update({
        where: { id },
        data: {
          cantidad: cuerpo.cantidad,
          cantidadOriginal: p.cantidadOriginal ?? p.cantidad,
          version: { increment: 1 },
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'MATERIALES_CANTIDAD_EDITADA',
          usuarioId: u.id,
          contexto,
          entidad: 'pedido-material',
          entidadId: id,
          obraId: p.obraId,
          detalle: { antes: p.cantidad.toString(), despues: cuerpo.cantidad },
        },
        tx,
      );
      return editado;
    });
    return pedidoVista(r);
  }

  /** CA-2.2: aprueba (con ajuste de cantidad opcional) y pasa a la lista de compras. */
  async aprobar(
    u: UsuarioActual,
    id: string,
    cuerpo: AprobacionPedido,
    contexto?: ContextoPeticion,
  ) {
    await this.pedidoDeArquitecta(u, id);
    const r = await this.prisma.$transaction(async (tx) => {
      const p = await bloquearPedido(tx, id, cuerpo.version);
      const a = exigir(
        transicionPedido('APROBAR', p.estado, 'ARQ'),
        'aprobar el pedido',
      );
      const cambia =
        cuerpo.cantidad !== undefined &&
        cuerpo.cantidad !== p.cantidad.toString();
      const aprobado = await cambiarPedido(tx, p, a, {
        usuarioId: u.id,
        extra: {
          revisadoPor: u.id,
          revisadoEn: this.reloj.ahora(),
          ...(cambia && {
            cantidad: cuerpo.cantidad,
            cantidadOriginal: p.cantidadOriginal ?? p.cantidad,
          }),
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'MATERIALES_PEDIDO_APROBADO',
          usuarioId: u.id,
          contexto,
          entidad: 'pedido-material',
          entidadId: id,
          obraId: p.obraId,
          detalle: {
            material: p.material,
            cantidad: aprobado.cantidad.toString(),
          },
        },
        tx,
      );
      return aprobado;
    });
    return pedidoVista(r);
  }

  /** CA-2.2: rechaza con motivo; el contratista recibe un aviso (H13). */
  async rechazar(
    u: UsuarioActual,
    id: string,
    cuerpo: RechazoPedido,
    contexto?: ContextoPeticion,
  ) {
    await this.pedidoDeArquitecta(u, id);
    const r = await this.prisma.$transaction(async (tx) => {
      const p = await bloquearPedido(tx, id, cuerpo.version);
      const a = exigir(
        transicionPedido('RECHAZAR', p.estado, 'ARQ'),
        'rechazar el pedido',
      );
      const rechazado = await cambiarPedido(tx, p, a, {
        usuarioId: u.id,
        motivo: cuerpo.motivo,
        extra: {
          motivoRechazo: cuerpo.motivo,
          revisadoPor: u.id,
          revisadoEn: this.reloj.ahora(),
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'MATERIALES_PEDIDO_RECHAZADO',
          usuarioId: u.id,
          contexto,
          entidad: 'pedido-material',
          entidadId: id,
          obraId: p.obraId,
          detalle: { material: p.material, motivo: cuerpo.motivo },
        },
        tx,
      );
      const e: EventoPedidoRechazado = {
        obraId: p.obraId,
        tareaId: p.tareaId,
        pedidoId: p.id,
        motivo: cuerpo.motivo,
        usuarioId: u.id,
      };
      await this.outbox.add(tx, {
        topic: EVENTOS_MATERIALES.pedidoRechazado,
        key: claveObraMateriales(p.obraId),
        payload: e,
      });
      return rechazado;
    });
    this.outbox.notify();
    return pedidoVista(r);
  }
}
