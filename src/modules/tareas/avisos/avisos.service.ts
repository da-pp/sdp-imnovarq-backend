import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import {
  type Mensaje,
  NOTIFICADOR,
  type NotificadorPort,
} from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { aDiaONull } from '../../cronograma/dias.js';
import {
  type AsignacionesEnviadas,
  EVENTOS_TAREAS,
  type EventoTarea,
  type TareaAprobada,
  type TareaReasignada,
} from '../eventos.js';

const nombreDe = (u: { nombre: string; apellido?: string | null }) =>
  [u.nombre, u.apellido].filter(Boolean).join(' ');

/**
 * Avisos de la 007 (plan §6): consumidor `tareas-avisos` de cada tópico
 * `tareas.*`. Solo email hasta la 018 (S10). Ningún aviso al cliente lleva la
 * tarea ni montos (regla 9, CA-1.3).
 */
@Injectable()
export class AvisosTareas {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  private async tarea(id: string) {
    return this.prisma.tarea.findUnique({
      where: { id },
      select: {
        id: true,
        titulo: true,
        montoContratista: true,
        obra: { select: { id: true, nombre: true } },
        contratistaPrevisto: {
          select: {
            id: true,
            email: true,
            nombre: true,
            apellido: true,
            estado: true,
          },
        },
      },
    });
  }

  private async usuario(id: string | null) {
    if (!id) return null;
    return this.prisma.usuario.findFirst({
      where: { id, estado: 'ACTIVA' },
      select: { id: true, email: true, nombre: true, apellido: true },
    });
  }

  private arquitecta() {
    return this.prisma.usuario.findFirst({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      select: { email: true, nombre: true },
    });
  }

  private async aLaArquitecta(m: Omit<Mensaje, 'para'>) {
    const a = await this.arquitecta();
    if (a) await this.notificador.enviar({ ...m, para: a.email });
  }

  /** CA-2.3: un email por contratista con todas sus tareas del envío. */
  @OnOutboxMessage(EVENTOS_TAREAS.asignacionesEnviadas, {
    consumer: 'tareas-avisos',
  })
  async alEnviar(e: AsignacionesEnviadas): Promise<void> {
    const obra = await this.prisma.obra.findUnique({
      where: { id: e.obraId },
      select: { nombre: true },
    });
    if (!obra) return;
    const tareas = await this.prisma.tarea.findMany({
      where: { id: { in: e.items.map((i) => i.tareaId) } },
      select: { id: true, titulo: true, inicio: true, fin: true },
      orderBy: { orden: 'asc' },
    });
    const porContratista = new Map<string, string[]>();
    for (const i of e.items)
      porContratista.set(i.contratistaId, [
        ...(porContratista.get(i.contratistaId) ?? []),
        i.tareaId,
      ]);
    for (const [contratistaId, ids] of porContratista) {
      const c = await this.usuario(contratistaId);
      if (!c) continue;
      await this.notificador.enviar({
        tipo: 'TAREA_ASIGNADA',
        para: c.email,
        datos: {
          obra: obra.nombre,
          obraId: e.obraId,
          destinatario: nombreDe(c),
          tareas: tareas
            .filter((t) => ids.includes(t.id))
            .map((t) => ({
              tareaId: t.id,
              titulo: t.titulo,
              inicio: aDiaONull(t.inicio),
              fin: aDiaONull(t.fin),
            })),
        },
      });
    }
  }

  /** CA-3.2: la Arquitecta sabe que la aceptó. */
  @OnOutboxMessage(EVENTOS_TAREAS.aceptada, { consumer: 'tareas-avisos' })
  async alAceptar(e: EventoTarea): Promise<void> {
    await this.deContratistaALaArquitecta('TAREA_ACEPTADA', e);
  }

  /** CA-3.3: rechazo con motivo; la Arquitecta reasigna. */
  @OnOutboxMessage(EVENTOS_TAREAS.rechazada, { consumer: 'tareas-avisos' })
  async alRechazar(e: EventoTarea): Promise<void> {
    await this.deContratistaALaArquitecta('TAREA_RECHAZADA', e);
  }

  /** CA-5.2 y CA-7.1: entrega o corrección para revisar. */
  @OnOutboxMessage(EVENTOS_TAREAS.entregada, { consumer: 'tareas-avisos' })
  async alEntregar(e: EventoTarea): Promise<void> {
    await this.deContratistaALaArquitecta('TAREA_EN_REVISION', e);
  }

  /**
   * CA-8.3: si bloqueó el contratista, la Arquitecta se entera. Un bloqueo
   * por incidencia (015) ya tiene su aviso: este no sale (H12).
   */
  @OnOutboxMessage(EVENTOS_TAREAS.bloqueada, { consumer: 'tareas-avisos' })
  async alBloquear(e: EventoTarea): Promise<void> {
    if (e.incidenciaId) return;
    const t = await this.tarea(e.tareaId);
    if (!t || e.usuarioId !== t.contratistaPrevisto?.id) return;
    await this.aLaArquitecta({
      tipo: 'TAREA_BLOQUEADA',
      datos: {
        tareaId: t.id,
        tarea: t.titulo,
        obra: t.obra.nombre,
        obraId: t.obra.id,
        motivo: e.motivo ?? '',
      },
    });
  }

  /**
   * CA-8.3: el contratista puede seguir. Si él mismo resolvió la incidencia
   * que bloqueaba su tarea, no recibe su propio aviso (015 H12, T016 R2).
   */
  @OnOutboxMessage(EVENTOS_TAREAS.desbloqueada, { consumer: 'tareas-avisos' })
  async alDesbloquear(e: EventoTarea): Promise<void> {
    if (e.incidenciaId && e.usuarioId && e.usuarioId === e.contratistaId)
      return;
    await this.alContratista('TAREA_DESBLOQUEADA', e);
  }

  /** CA-6.4: comentario de la Arquitecta al contratista. */
  @OnOutboxMessage(EVENTOS_TAREAS.conCorrecciones, {
    consumer: 'tareas-avisos',
  })
  async alPedirCorrecciones(e: EventoTarea): Promise<void> {
    await this.alContratista('TAREA_CON_CORRECCIONES', e, {
      comentario: e.motivo ?? '',
    });
  }

  /**
   * CA-6.2: al cliente (avance y fotos nuevas, sin tarea ni monto), a
   * Administración ("a pagar", con monto) y al contratista.
   */
  @OnOutboxMessage(EVENTOS_TAREAS.aprobada, { consumer: 'tareas-avisos' })
  async alAprobar(e: TareaAprobada): Promise<void> {
    const t = await this.tarea(e.tareaId);
    if (!t) return;
    await this.alContratista('TAREA_APROBADA', e);
    const contratista = await this.usuario(e.contratistaId);
    const admins = await this.prisma.usuario.findMany({
      where: { perfil: 'ADMINISTRACION', estado: 'ACTIVA' },
      select: { email: true },
    });
    for (const a of admins)
      await this.notificador.enviar({
        tipo: 'TAREA_A_PAGAR',
        para: a.email,
        datos: {
          tareaId: t.id,
          tarea: t.titulo,
          obra: t.obra.nombre,
          contratista: contratista ? nombreDe(contratista) : '',
          monto: t.montoContratista?.toFixed(2) ?? '0.00',
        },
      });
    const obra = await this.prisma.obra.findUnique({
      where: { id: e.obraId },
      select: {
        nombre: true,
        cliente: {
          select: {
            nombre: true,
            email: true,
            usuario: {
              select: {
                id: true,
                email: true,
                preferencias: {
                  where: { tipo: 'AVANCES_OBRA' },
                  select: { email: true },
                },
              },
            },
          },
        },
      },
    });
    const para = obra?.cliente.usuario?.email ?? obra?.cliente.email;
    // El cliente puede apagar los avisos de avance (no es obligatorio, 001 CA-7.4).
    if (
      !obra ||
      !para ||
      obra.cliente.usuario?.preferencias[0]?.email === false
    )
      return;
    await this.notificador.enviar({
      tipo: 'AVANCE_OBRA',
      para,
      datos: {
        obraId: e.obraId,
        obra: obra.nombre,
        destinatario: obra.cliente.nombre,
        avance: e.avance ?? null,
        fotos: e.fotosPublicadas,
      },
    });
  }

  /** CA-9.1: al nuevo, la tarea; al anterior, que se le retiró. */
  @OnOutboxMessage(EVENTOS_TAREAS.reasignada, { consumer: 'tareas-avisos' })
  async alReasignar(e: TareaReasignada): Promise<void> {
    const t = await this.tarea(e.tareaId);
    if (!t) return;
    const nuevo = await this.usuario(e.contratistaId);
    if (nuevo)
      await this.notificador.enviar({
        tipo: 'TAREA_REASIGNADA',
        para: nuevo.email,
        datos: {
          tareaId: t.id,
          tarea: t.titulo,
          obra: t.obra.nombre,
          destinatario: nombreDe(nuevo),
        },
      });
    const anterior = await this.usuario(e.anteriorId);
    if (anterior)
      await this.notificador.enviar({
        tipo: 'TAREA_RETIRADA',
        para: anterior.email,
        datos: {
          tarea: t.titulo,
          obra: t.obra.nombre,
          destinatario: nombreDe(anterior),
          motivo: e.motivo,
        },
      });
  }

  private async deContratistaALaArquitecta(
    tipo: 'TAREA_ACEPTADA' | 'TAREA_RECHAZADA' | 'TAREA_EN_REVISION',
    e: EventoTarea,
  ) {
    const t = await this.tarea(e.tareaId);
    if (!t) return;
    const c = await this.prisma.usuario.findUnique({
      where: { id: e.contratistaId ?? '' },
      select: { nombre: true, apellido: true },
    });
    await this.aLaArquitecta({
      tipo,
      datos: {
        tareaId: t.id,
        tarea: t.titulo,
        obra: t.obra.nombre,
        obraId: t.obra.id,
        contratista: c ? nombreDe(c) : '',
        motivo: e.motivo ?? '',
      },
    });
  }

  private async alContratista(
    tipo: 'TAREA_APROBADA' | 'TAREA_DESBLOQUEADA' | 'TAREA_CON_CORRECCIONES',
    e: EventoTarea,
    extra: Record<string, unknown> = {},
  ) {
    const t = await this.tarea(e.tareaId);
    const c = await this.usuario(e.contratistaId);
    if (!t || !c) return;
    await this.notificador.enviar({
      tipo,
      para: c.email,
      datos: {
        tareaId: t.id,
        tarea: t.titulo,
        obra: t.obra.nombre,
        destinatario: nombreDe(c),
        ...extra,
      },
    });
  }
}
