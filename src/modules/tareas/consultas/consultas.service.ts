import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { aDiaONull } from '../../cronograma/dias.js';
import { AccesoTareas } from '../acceso.js';
import type { EstadoTarea } from '../dominio/estados.js';

const nombre = (u: { nombre: string; apellido: string } | null) =>
  u ? { nombre: u.nombre, apellido: u.apellido } : null;
const monto = (d: Prisma.Decimal | null) => d?.toFixed(2) ?? null;

/** Arriba, lo que espera una acción del contratista (plan §6, /mis-tareas). */
const PRIORIDAD: Record<EstadoTarea, number> = {
  ASIGNADA: 0,
  CON_CORRECCIONES: 1,
  EN_CURSO: 2,
  BLOQUEADA: 3,
  ACEPTADA: 4,
  EN_REVISION: 5,
  RECHAZADA: 6,
  APROBADA: 7,
  PAGADA: 8,
  PLANIFICADA: 9,
  CANCELADA: 10,
};

/**
 * Lecturas de tareas proyectadas por perfil (Constitución II). El contratista
 * nunca ve precios del presupuesto (CA-3.1) ni el historial de otros
 * contratistas (CA-9.2); Administración solo lo que necesita para pagar.
 */
@Injectable()
export class ConsultasTareas {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoTareas,
  ) {}

  async detalle(u: UsuarioActual, tareaId: string) {
    await this.acceso.tarea(u, tareaId);
    const t = await this.prisma.tarea.findUniqueOrThrow({
      where: { id: tareaId },
      include: {
        obra: { include: { ficha: true } },
        etapa: { select: { nombre: true } },
        contratistaPrevisto: {
          select: { id: true, nombre: true, apellido: true },
        },
        asignacionVigente: {
          include: { pedidos: { orderBy: { createdAt: 'asc' } } },
        },
        items: {
          include: { item: { select: { descripcion: true, unidad: true } } },
        },
        bloqueos: {
          where: { desbloqueadaEn: null },
          take: 1,
          include: {
            incidencia: { select: { abiertaPor: true, responsableId: true } },
          },
        },
      },
    });
    const b = t.bloqueos[0];
    const base = {
      id: t.id,
      titulo: t.titulo,
      estado: t.estado,
      version: t.version,
      obra: { id: t.obra.id, nombre: t.obra.nombre },
      contratista: t.contratistaPrevisto
        ? { id: t.contratistaPrevisto.id, ...nombre(t.contratistaPrevisto)! }
        : null,
      montoContratista: monto(t.montoContratista),
      aprobadaEn: t.aprobadaEn?.toISOString() ?? null,
      pagadaEn: t.pagadaEn?.toISOString() ?? null,
    };
    if (u.perfil === 'ADMINISTRACION') return base;

    const plan = {
      etapa: t.etapa?.nombre ?? null,
      inicio: aDiaONull(t.inicio),
      fin: aDiaONull(t.fin),
      modalidad: t.modalidad,
      duracionHoras: t.duracionHoras?.toString() ?? null,
      inicioReal: t.inicioReal?.toISOString() ?? null,
      // Alcance sin precios del presupuesto (CA-3.1).
      alcance: t.items.map((i) => ({
        itemId: i.itemPresupuestoId,
        descripcion: i.item.descripcion,
        unidad: i.item.unidad,
        cantidad: i.cantidad.toString(),
      })),
      direccion: t.obra.ficha?.direccion ?? null,
      horariosPermitidos: t.obra.ficha?.horariosPermitidos ?? [],
      bloqueo: b
        ? {
            motivo: b.motivo,
            desde: b.bloqueadaEn.toISOString(),
            incidenciaId: b.incidenciaId,
            // 015 RF-6 (T016 R6): la Arquitecta ve todas; el contratista, si
            // la abrió o la tiene asignada (si no, la incidencia le da 404).
            incidenciaVisible:
              !!b.incidencia &&
              (u.perfil === 'ARQUITECTA' ||
                (u.perfil === 'CONTRATISTA' &&
                  (b.incidencia.responsableId === u.id ||
                    b.incidencia.abiertaPor === u.id))),
          }
        : null,
    };
    const a = t.asignacionVigente;
    const asignacion = a
      ? {
          enviadaEn: a.enviadaEn.toISOString(),
          respuesta: a.respuesta,
          respondidaEn: a.respondidaEn?.toISOString() ?? null,
          motivoRechazo: a.motivoRechazo,
          sinMateriales: a.sinMateriales,
          pedidos: a.pedidos.map((p) => ({
            id: p.id,
            material: p.material,
            cantidad: p.cantidad.toString(),
            unidad: p.unidad,
            fechaNecesaria: aDiaONull(p.fechaNecesaria)!,
          })),
        }
      : null;
    if (u.perfil === 'CONTRATISTA') return { ...base, ...plan, asignacion };

    // Arquitecta: además, el historial de asignaciones y de estados (CA-9.2).
    const [asignaciones, cambios] = await Promise.all([
      this.prisma.asignacionTarea.findMany({
        where: { tareaId },
        include: { contratista: { select: { nombre: true, apellido: true } } },
        orderBy: { enviadaEn: 'asc' },
      }),
      this.prisma.cambioEstadoTarea.findMany({
        where: { tareaId },
        orderBy: { fecha: 'asc' },
      }),
    ]);
    return {
      ...base,
      ...plan,
      asignacion,
      montoEditado: t.montoEditado,
      historialAsignaciones: asignaciones.map((x) => ({
        id: x.id,
        contratistaId: x.contratistaId,
        contratista: nombre(x.contratista)!,
        enviadaEn: x.enviadaEn.toISOString(),
        respuesta: x.respuesta,
        motivoRechazo: x.motivoRechazo,
        cerradaEn: x.cerradaEn?.toISOString() ?? null,
        motivoCierre: x.motivoCierre,
      })),
      historialEstados: cambios.map((c) => ({
        de: c.de,
        a: c.a,
        motivo: c.motivo,
        fecha: c.fecha.toISOString(),
      })),
    };
  }

  /** Las tareas enviadas al contratista, arriba las que esperan algo de él. */
  async mias(u: UsuarioActual, estado?: EstadoTarea) {
    const ts = await this.prisma.tarea.findMany({
      where: {
        contratistaPrevistoId: u.id,
        estado: estado ?? { notIn: ['PLANIFICADA', 'CANCELADA'] },
        asignacionVigente: { contratistaId: u.id },
      },
      include: {
        obra: {
          select: {
            id: true,
            nombre: true,
            ficha: { select: { direccion: true } },
          },
        },
        asignacionVigente: { select: { enviadaEn: true } },
      },
    });
    return ts
      .filter((t) => t.estado !== 'PLANIFICADA' && t.estado !== 'CANCELADA')
      .sort(
        (a, b) =>
          PRIORIDAD[a.estado] - PRIORIDAD[b.estado] ||
          (a.inicio?.getTime() ?? Infinity) - (b.inicio?.getTime() ?? Infinity),
      )
      .map((t) => ({
        id: t.id,
        titulo: t.titulo,
        estado: t.estado,
        version: t.version,
        obra: { id: t.obra.id, nombre: t.obra.nombre },
        direccion: t.obra.ficha?.direccion ?? null,
        inicio: aDiaONull(t.inicio),
        fin: aDiaONull(t.fin),
        montoContratista: monto(t.montoContratista),
        enviadaEn: t.asignacionVigente?.enviadaEn.toISOString() ?? null,
      }));
  }
}
