import { Inject, Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoObras } from '../../obras/acceso.js';
import { aDia, aDiaONull, aFecha } from '../dias.js';
import { MOTIVO_CLIENTE_LINEA } from '../linea-base/linea-base.service.js';
import { type Dia, sumarDias } from '../motor/calendario.js';
import {
  EJECUCION_TAREAS,
  ENTREGAS_ENCARGO,
  ENTREGAS_TAREA,
  type EjecucionTareasPort,
  type EntregasEncargoPort,
  type EntregasTareaPort,
} from '../puertos/puertos.js';

const orden = (x: string, y: string) => x.localeCompare(y);

/**
 * Lo que cada perfil ve del cronograma fuera del Gantt (RF-6 CA-6.5, RF-8
 * CA-8.3, RF-10): la línea de tiempo, la semana de la Arquitecta y la agenda
 * del contratista.
 */
@Injectable()
export class VistasPorPerfil {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoObras,
    @Inject(EJECUCION_TAREAS) private readonly ejecucion: EjecucionTareasPort,
    @Inject(ENTREGAS_TAREA) private readonly entregas: EntregasTareaPort,
    @Inject(ENTREGAS_ENCARGO) private readonly encargos: EntregasEncargoPort,
  ) {}

  /**
   * CA-8.3: etapas con % de avance, hitos y fin estimado, sin tareas ni
   * costos; los cambios de fin con el texto por tipo (plan S4). El
   * diseñador no ve los hitos (ligados a cobros).
   */
  async lineaDeTiempo(u: UsuarioActual, obraId: string) {
    const obra = await this.acceso.obra(u, obraId);
    if (u.perfil === 'CONTRATISTA') throw new ErrorNegocio('SIN_PERMISO');
    const cron = await this.prisma.cronograma.findUnique({ where: { obraId } });
    if (!cron)
      throw new ErrorNegocio(
        'NO_ENCONTRADO',
        'La obra todavía no tiene cronograma',
      );
    const conHitos = u.perfil !== 'DISENADOR';
    const etapas = await this.prisma.etapa.findMany({
      where: { obraId },
      orderBy: [{ orden: 'asc' }, { id: 'asc' }],
      include: {
        tareas: { select: { id: true, inicio: true, fin: true, hito: true } },
        hito: true,
      },
    });
    const lineas = await this.prisma.lineaBase.findMany({
      where: { obraId, numero: { gt: 1 } },
      orderBy: { numero: 'asc' },
    });
    const vistaHito = (
      h: { id: string; nombre: string; aprobadoEn: Date | null },
      fecha: Dia | null,
    ) => ({
      id: h.id,
      nombre: h.nombre,
      fecha,
      aprobado: Boolean(h.aprobadoEn),
    });
    const vistaEtapas = [];
    for (const e of etapas) {
      const inicios = e.tareas
        .map((t) => aDiaONull(t.inicio))
        .filter((d): d is Dia => d !== null);
      const fines = e.tareas
        .map((t) => aDiaONull(t.fin))
        .filter((d): d is Dia => d !== null);
      const fin = aDiaONull(e.finManual) ?? fines.sort(orden).at(-1) ?? null;
      const hitos = conHitos
        ? [
            ...(e.hito ? [vistaHito(e.hito, fin)] : []),
            ...e.tareas
              .filter((t) => t.hito)
              .map((t) => vistaHito(t.hito!, aDiaONull(t.fin))),
          ]
        : undefined;
      vistaEtapas.push({
        id: e.id,
        nombre: e.nombre,
        orden: e.orden,
        inicio: aDiaONull(e.inicioManual) ?? inicios.sort(orden)[0] ?? null,
        fin,
        avance: e.tareas.length
          ? await this.ejecucion.avance(e.tareas.map((t) => t.id))
          : null,
        ...(hitos && { hitos }),
      });
    }
    // 014 CA-2.2: la entrega de cada encargo, sin proveedor; el diseñador no la ve (como los hitos).
    const entregasEncargo = conHitos
      ? (await this.encargos.hitos(obraId)).map((h) => ({
          titulo: h.titulo,
          fecha: h.fecha,
          entregado: h.entregado,
        }))
      : undefined;
    return {
      obraId,
      nombre: obra.nombre,
      estado: obra.estado,
      fin: aDiaONull(obra.fechaFinEstimada),
      etapas: vistaEtapas,
      cambios: lineas.map((l) => ({
        fecha: l.fecha.toISOString(),
        finEstimado: aDiaONull(l.finEstimado),
        motivo: MOTIVO_CLIENTE_LINEA[l.tipo],
      })),
      ...(entregasEncargo && { entregasEncargo }),
    };
  }

  /** CA-6.5: los turnos de todas las obras y las entregas de la semana (las citas, en /agenda). */
  async semana(u: UsuarioActual, desde: Dia) {
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    const hasta = sumarDias(desde, 6);
    const filas = await this.prisma.ocupacionTarea.findMany({
      where: { fecha: { gte: aFecha(desde), lte: aFecha(hasta) } },
      orderBy: [{ fecha: 'asc' }, { turno: 'asc' }],
      include: {
        tarea: {
          select: {
            titulo: true,
            obra: { select: { id: true, nombre: true, estado: true } },
            contratistaPrevisto: {
              select: { id: true, nombre: true, apellido: true },
            },
          },
        },
      },
    });
    const abiertas = filas.filter(
      (f) => !['CANCELADA', 'CERRADA'].includes(f.tarea.obra.estado),
    );
    const nombres = new Map(
      abiertas.map((f) => [f.tarea.obra.id, f.tarea.obra.nombre]),
    );
    const [entregas, entregasEncargo] = await Promise.all([
      this.entregas.entregasEntre(desde, hasta),
      this.encargos.entregasEntre(desde, hasta),
    ]);
    return {
      desde,
      hasta,
      turnos: abiertas.map((f) => ({
        fecha: aDia(f.fecha),
        turno: f.turno,
        horas: f.horas.toNumber(),
        obraId: f.tarea.obra.id,
        obra: f.tarea.obra.nombre,
        tareaId: f.tareaId,
        tarea: f.tarea.titulo,
        contratista: f.tarea.contratistaPrevisto
          ? {
              id: f.tarea.contratistaPrevisto.id,
              nombre:
                `${f.tarea.contratistaPrevisto.nombre} ${f.tarea.contratistaPrevisto.apellido}`.trim(),
            }
          : null,
      })),
      entregas: entregas.map((e) => ({
        ...e,
        obra: e.obra ?? nombres.get(e.obraId) ?? null,
      })),
      entregasEncargo,
    };
  }

  /**
   * CA-10.1: sus turnos por día. Con la tarea aceptada (007) ve turno,
   * dirección y horarios; antes, solo la fecha y el nombre de la obra (S3).
   */
  async miAgenda(u: UsuarioActual, desde: Dia, hasta: Dia) {
    if (u.perfil !== 'CONTRATISTA') throw new ErrorNegocio('SIN_PERMISO');
    if (hasta < desde || hasta > sumarDias(desde, 62))
      throw new ErrorNegocio('VALIDACION', 'El rango es de hasta dos meses');
    const filas = await this.prisma.ocupacionTarea.findMany({
      where: {
        contratistaId: u.id,
        fecha: { gte: aFecha(desde), lte: aFecha(hasta) },
      },
      orderBy: [{ fecha: 'asc' }, { turno: 'asc' }],
      include: {
        tarea: {
          select: {
            titulo: true,
            obra: {
              select: {
                id: true,
                nombre: true,
                estado: true,
                ficha: {
                  select: { direccion: true, horariosPermitidos: true },
                },
              },
            },
          },
        },
      },
    });
    const abiertas = filas.filter(
      (f) => !['CANCELADA', 'CERRADA'].includes(f.tarea.obra.estado),
    );
    const aceptadas = await this.ejecucion.aceptadas([
      ...new Set(abiertas.map((f) => f.tareaId)),
    ]);
    const dias = new Map<Dia, unknown[]>();
    const vistos = new Set<string>();
    for (const f of abiertas) {
      const fecha = aDia(f.fecha);
      const lista = dias.get(fecha) ?? [];
      if (aceptadas.has(f.tareaId))
        lista.push({
          confirmada: true,
          obraId: f.tarea.obra.id,
          obra: f.tarea.obra.nombre,
          tareaId: f.tareaId,
          tarea: f.tarea.titulo,
          turno: f.turno,
          direccion: f.tarea.obra.ficha?.direccion ?? null,
          horariosPermitidos: f.tarea.obra.ficha?.horariosPermitidos ?? [],
        });
      else {
        // Prevista: una entrada por obra y día, sin detalle.
        const k = `${fecha}|${f.tarea.obra.id}`;
        if (vistos.has(k)) continue;
        vistos.add(k);
        lista.push({ confirmada: false, obra: f.tarea.obra.nombre });
      }
      dias.set(fecha, lista);
    }
    return {
      desde,
      hasta,
      dias: [...dias].map(([fecha, items]) => ({ fecha, items })),
    };
  }
}
