import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../common/contexto.js';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../common/puertos.js';
import { tipar } from '../../config/configuracion.module.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { fin } from '../agenda/citas.service.js';
import { hoyEnArgentina } from '../cobros/disparadores/fechas.js';
import {
  type Bloque,
  EVENTOS_CITA,
  type EventoCita,
  type EventoReprogramacion,
  type OcupadosPort,
} from '../agenda/eventos.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { Cifrador } from '../auth/cifrado.js';
import {
  CALENDARIO_GOOGLE,
  type CalendarioGooglePort,
} from './calendario-google.js';
import { EVENTOS_ENCARGOS, type EventoEncargo } from '../encargos/eventos.js';
import {
  EVENTOS_MATERIALES,
  type EventoEntrega,
} from '../materiales/eventos.js';
import {
  EVENTOS_TERMINACIONES,
  type EventoVisita,
} from '../terminaciones/eventos.js';

const MIN_MS = 60_000;

/** Fecha y franja "HH:MM" de la entrega, en hora argentina (UTC-3). */
const enArgentina = (dia: Date, hora: string) =>
  new Date(`${dia.toISOString().slice(0, 10)}T${hora}:00-03:00`);

type Tx = Prisma.TransactionClient;
const CONECTADO = 'google-calendar.conectado';
const REVOCAR = 'google-calendar.revocar';

/**
 * Google Calendar personal de la Arquitecta (CA-4.6 a CA-4.9). La agenda
 * propia nunca depende de Google: la publicación es asíncrona por outbox, con
 * reintentos, y una falla marca la conexión CON_ERROR y avisa para reconectar.
 */
@Injectable()
export class GoogleCalendarService implements OcupadosPort {
  private readonly logger = new Logger(GoogleCalendarService.name);
  private readonly cifrador: Cifrador;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly outbox: Outbox<Tx>,
    @Inject(CALENDARIO_GOOGLE) private readonly google: CalendarioGooglePort,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    config: ConfigService,
  ) {
    const c = tipar(config);
    // La misma clave que los secretos TOTP de la 001.
    this.cifrador = new Cifrador(
      c.get('CIFRADO_CLAVE', { infer: true }) ??
        c.get('JWT_ACCESS_SECRET', { infer: true }),
    );
  }

  async estado(usuarioId: string) {
    const c = await this.prisma.conexionGoogle.findUnique({
      where: { usuarioId },
    });
    return { conectada: Boolean(c), estado: c?.estado ?? null };
  }

  /** CA-4.6: conecta (o reconecta) con el código de autorización de la web. */
  async conectar(
    usuarioId: string,
    codigo: string,
    contexto?: ContextoPeticion,
  ) {
    let refreshToken: string;
    try {
      ({ refreshToken } = await this.google.conectar(codigo));
    } catch {
      throw new ErrorNegocio(
        'SOLICITUD_INVALIDA',
        'Google no aceptó la autorización: volvé a intentarlo',
      );
    }
    const cifrado = this.cifrador.cifrar(refreshToken);
    await this.prisma.$transaction(async (tx) => {
      await tx.conexionGoogle.upsert({
        where: { usuarioId },
        create: { usuarioId, refreshToken: cifrado },
        update: {
          refreshToken: cifrado,
          estado: 'CONECTADA',
          ultimoError: null,
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'GOOGLE_CALENDAR_CONECTADO',
          usuarioId,
          contexto,
          entidad: 'conexion-google',
          entidadId: usuarioId,
        },
        tx,
      );
      // CA-4.9: las citas futuras sin evento se publican en este calendario.
      await this.outbox.add(tx, {
        topic: CONECTADO,
        key: `google-${usuarioId}`,
        payload: { usuarioId },
      });
    });
    this.outbox.notify();
    return this.estado(usuarioId);
  }

  /**
   * Borra la conexión y revoca el acceso en Google, para que reconectar vuelva
   * a pedir el consentimiento (T032); si Google no revoca, se borra igual. Con
   * `tx`, dentro de otra operación: la transferencia del rol de Arquitecta
   * (CA-4.9), que además suelta los eventos de las citas futuras para que se
   * publiquen en el calendario de la nueva; ahí la revocación va por el
   * outbox, después de confirmar.
   */
  async desconectar(
    usuarioId: string,
    actorId: string,
    contexto?: ContextoPeticion,
    motivo: 'MANUAL' | 'TRANSFERENCIA' = 'MANUAL',
    tx?: Tx,
  ): Promise<void> {
    const trabajo = async (t: Tx) => {
      const conexion = await t.conexionGoogle.findUnique({
        where: { usuarioId },
      });
      const { count } = await t.conexionGoogle.deleteMany({
        where: { usuarioId },
      });
      if (motivo === 'TRANSFERENCIA')
        await t.cita.updateMany({
          where: {
            estado: 'AGENDADA',
            inicio: { gt: this.reloj.ahora() },
            googleEventId: { not: null },
          },
          data: { googleEventId: null },
        });
      if (motivo === 'TRANSFERENCIA')
        await t.entregaMaterial.updateMany({
          where: {
            estado: 'EN_TRANSITO',
            fecha: { gte: this.reloj.ahora() },
            googleEventId: { not: null },
          },
          data: { googleEventId: null },
        });
      if (count)
        await this.auditoria.registrar(
          {
            accion: 'GOOGLE_CALENDAR_DESCONECTADO',
            usuarioId: actorId,
            contexto,
            entidad: 'conexion-google',
            entidadId: usuarioId,
            detalle: { motivo },
          },
          t,
        );
      const token = count ? conexion?.refreshToken : undefined;
      if (token && tx)
        await this.outbox.add(t, {
          topic: REVOCAR,
          key: `google-${usuarioId}`,
          payload: { usuarioId, token },
        });
      return token;
    };
    if (tx) {
      await trabajo(tx);
      return;
    }
    const token = await this.prisma.$transaction(trabajo);
    if (token) await this.revocar(token);
  }

  /** Revoca en Google sin frenar la desconexión. Sin datos personales en el log. */
  private async revocar(cifrado: string): Promise<void> {
    try {
      await this.google.revocar(this.cifrador.descifrar(cifrado));
    } catch {
      this.logger.warn(
        'No se pudo revocar el acceso a Google Calendar; la conexión se borró igual',
      );
    }
  }

  @OnOutboxMessage(REVOCAR, { consumer: 'google-calendar' })
  async alRevocar({
    usuarioId,
    token,
  }: {
    usuarioId: string;
    token: string;
  }): Promise<void> {
    // Si ya reconectó, revocar cortaría también el acceso nuevo (es el mismo permiso).
    if (await this.prisma.conexionGoogle.findUnique({ where: { usuarioId } }))
      return;
    await this.revocar(token);
  }

  // ─── Lectura de ocupados (CA-4.7, CA-4.8) ─────────────────────────────────

  async de(usuarioId: string, desde: Date, hasta: Date): Promise<Bloque[]> {
    const c = await this.prisma.conexionGoogle.findUnique({
      where: { usuarioId },
    });
    // Con la conexión en error no se insiste en cada pedido: hasta reconectar.
    if (!c || c.estado !== 'CONECTADA') return [];
    try {
      return await this.google.ocupados(
        this.cifrador.descifrar(c.refreshToken),
        desde,
        hasta,
      );
    } catch (e) {
      await this.marcarError(usuarioId, e);
      return [];
    }
  }

  // ─── Publicación (CA-4.6) ─────────────────────────────────────────────────

  /** La conexión de la Arquitecta activa: las citas son de su agenda. */
  private async conexionActiva() {
    const c = await this.prisma.conexionGoogle.findFirst({
      where: { usuario: { perfil: 'ARQUITECTA', estado: 'ACTIVA' } },
    });
    return c
      ? {
          usuarioId: c.usuarioId,
          token: this.cifrador.descifrar(c.refreshToken),
        }
      : null;
  }

  /**
   * Corre una llamada a Google. Si falla, marca la conexión y relanza: el
   * outbox reintenta con backoff y, al reconectar, el reintento publica.
   */
  private async conGoogle<T>(
    conexion: { usuarioId: string },
    llamada: () => Promise<T>,
  ): Promise<T> {
    try {
      const r = await llamada();
      await this.prisma.conexionGoogle.updateMany({
        where: { usuarioId: conexion.usuarioId, estado: 'CON_ERROR' },
        data: { estado: 'CONECTADA', ultimoError: null },
      });
      return r;
    } catch (e) {
      await this.marcarError(conexion.usuarioId, e);
      throw e;
    }
  }

  /** Pasa a CON_ERROR y avisa una sola vez (CA-4.8). Sin datos personales en el log. */
  private async marcarError(usuarioId: string, e: unknown): Promise<void> {
    const mensaje = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    const { count } = await this.prisma.conexionGoogle.updateMany({
      where: { usuarioId, estado: 'CONECTADA' },
      data: { estado: 'CON_ERROR', ultimoError: mensaje },
    });
    if (!count) return;
    this.logger.warn('Google Calendar falló; la conexión queda con error');
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
    });
    if (usuario)
      await this.notificador.enviar({
        tipo: 'GOOGLE_CALENDAR_RECONECTAR',
        para: usuario.email,
        datos: {},
      });
  }

  private async publicar(citaId: string): Promise<void> {
    const conexion = await this.conexionActiva();
    if (!conexion) return;
    const cita = await this.prisma.cita.findUnique({
      where: { id: citaId },
      include: { cliente: { select: { nombre: true, apellido: true } } },
    });
    if (!cita || cita.estado !== 'AGENDADA' || cita.googleEventId) return;
    const { id } = await this.conGoogle(conexion, () =>
      this.google.crearEvento(conexion.token, {
        titulo: `Cita con ${cita.cliente.nombre} ${cita.cliente.apellido}`,
        inicio: cita.inicio,
        fin: fin(cita),
      }),
    );
    await this.prisma.cita.updateMany({
      where: { id: citaId, googleEventId: null },
      data: { googleEventId: id },
    });
  }

  @OnOutboxMessage(EVENTOS_CITA.agendada, { consumer: 'google-calendar' })
  async alAgendar({ citaId }: EventoCita): Promise<void> {
    await this.publicar(citaId);
  }

  /** Reprogramar mueve el mismo evento y lo pasa a la cita nueva. */
  @OnOutboxMessage(EVENTOS_CITA.reprogramada, { consumer: 'google-calendar' })
  async alReprogramar({
    citaId,
    nuevaCitaId,
  }: EventoReprogramacion): Promise<void> {
    const conexion = await this.conexionActiva();
    if (!conexion) return;
    const [original, nueva] = await Promise.all([
      this.prisma.cita.findUnique({ where: { id: citaId } }),
      this.prisma.cita.findUnique({ where: { id: nuevaCitaId } }),
    ]);
    if (!nueva) return;
    if (!original?.googleEventId) return this.publicar(nuevaCitaId);
    const eventoId = original.googleEventId;
    await this.conGoogle(conexion, () =>
      this.google.moverEvento(conexion.token, eventoId, {
        inicio: nueva.inicio,
        fin: fin(nueva),
      }),
    );
    await this.prisma.$transaction([
      this.prisma.cita.update({
        where: { id: citaId },
        data: { googleEventId: null },
      }),
      this.prisma.cita.update({
        where: { id: nuevaCitaId },
        data: { googleEventId: eventoId },
      }),
    ]);
  }

  @OnOutboxMessage(EVENTOS_CITA.cancelada, { consumer: 'google-calendar' })
  async alCancelar({ citaId }: EventoCita): Promise<void> {
    const conexion = await this.conexionActiva();
    if (!conexion) return;
    const cita = await this.prisma.cita.findUnique({ where: { id: citaId } });
    if (!cita?.googleEventId) return;
    const eventoId = cita.googleEventId;
    await this.conGoogle(conexion, () =>
      this.google.cancelarEvento(conexion.token, eventoId),
    );
  }

  /** CA-4.9: al conectar, las citas futuras que no tienen evento. */
  @OnOutboxMessage(CONECTADO, { consumer: 'google-calendar' })
  async alConectar(): Promise<void> {
    const pendientes = await this.prisma.cita.findMany({
      where: {
        estado: 'AGENDADA',
        googleEventId: null,
        inicio: { gt: this.reloj.ahora() },
      },
      select: { id: true },
      orderBy: { inicio: 'asc' },
    });
    for (const { id } of pendientes) await this.publicar(id);
    const entregas = await this.prisma.entregaMaterial.findMany({
      where: {
        estado: 'EN_TRANSITO',
        googleEventId: null,
        fecha: { gte: this.reloj.ahora() },
      },
      select: { id: true },
      orderBy: { fecha: 'asc' },
    });
    for (const { id } of entregas) await this.publicarEntrega(id);
    // 013 (CA-5.1, N-062): las visitas de compras futuras, salvo las de obras
    // canceladas (T019; las entregas no miran la obra: solo se excluye Cancelada).
    const visitas = await this.prisma.visitaCompras.findMany({
      where: {
        estado: 'AGENDADA',
        googleEventId: null,
        inicio: { gt: this.reloj.ahora() },
        obra: { estado: { not: 'CANCELADA' } },
      },
      select: { id: true },
      orderBy: { inicio: 'asc' },
    });
    for (const { id } of visitas) await this.publicarVisita(id);
    // 014 (CA-3.2): las entregas de encargo futuras, salvo las de obras canceladas.
    const encargos = await this.prisma.encargo.findMany({
      where: {
        estado: 'EN_FABRICACION',
        googleEventId: null,
        fechaEntrega: { gte: hoyEnArgentina(this.reloj.ahora()) },
        obra: { estado: { not: 'CANCELADA' } },
      },
      select: { id: true },
      orderBy: { fechaEntrega: 'asc' },
    });
    for (const { id } of encargos) await this.publicarEncargo(id);
  }

  // 009 H9 (D-007): las entregas de materiales, en el calendario de la Arquitecta.

  private async entrega(id: string) {
    return this.prisma.entregaMaterial.findUnique({
      where: { id },
      include: { obra: { select: { nombre: true } } },
    });
  }

  private async publicarEntrega(id: string): Promise<void> {
    const conexion = await this.conexionActiva();
    if (!conexion) return;
    const e = await this.entrega(id);
    if (!e || e.estado !== 'EN_TRANSITO' || !e.fecha || e.googleEventId) return;
    const { fecha, franjaDesde, franjaHasta } = e;
    const { id: eventoId } = await this.conGoogle(conexion, () =>
      this.google.crearEvento(conexion.token, {
        titulo: `Entrega de materiales: ${e.obra.nombre}`,
        inicio: enArgentina(fecha, franjaDesde!),
        fin: enArgentina(fecha, franjaHasta!),
      }),
    );
    await this.prisma.entregaMaterial.updateMany({
      where: { id, googleEventId: null },
      data: { googleEventId: eventoId },
    });
  }

  @OnOutboxMessage(
    [
      EVENTOS_MATERIALES.entregaProgramada,
      EVENTOS_MATERIALES.compraDirectaRegistrada,
    ],
    { consumer: 'google-calendar' },
  )
  async alProgramarEntrega({ entregaId }: EventoEntrega): Promise<void> {
    await this.publicarEntrega(entregaId);
  }

  @OnOutboxMessage(EVENTOS_MATERIALES.entregaReprogramada, {
    consumer: 'google-calendar',
  })
  async alReprogramarEntrega({ entregaId }: EventoEntrega): Promise<void> {
    const conexion = await this.conexionActiva();
    if (!conexion) return;
    const e = await this.entrega(entregaId);
    if (!e?.fecha) return;
    if (!e.googleEventId) return this.publicarEntrega(entregaId);
    const { fecha, franjaDesde, franjaHasta, googleEventId } = e;
    await this.conGoogle(conexion, () =>
      this.google.moverEvento(conexion.token, googleEventId, {
        inicio: enArgentina(fecha, franjaDesde!),
        fin: enArgentina(fecha, franjaHasta!),
      }),
    );
  }

  @OnOutboxMessage(EVENTOS_MATERIALES.entregaCancelada, {
    consumer: 'google-calendar',
  })
  async alCancelarEntrega({ entregaId }: EventoEntrega): Promise<void> {
    const conexion = await this.conexionActiva();
    if (!conexion) return;
    const e = await this.entrega(entregaId);
    if (!e?.googleEventId) return;
    const eventoId = e.googleEventId;
    await this.conGoogle(conexion, () =>
      this.google.cancelarEvento(conexion.token, eventoId),
    );
  }

  // 013 (CA-5.1, N-062): las visitas de compras, en el calendario de la
  // Arquitecta, con el mismo esquema que las entregas de la 009.

  private visita(id: string) {
    return this.prisma.visitaCompras.findUnique({
      where: { id },
      include: { obra: { select: { nombre: true } } },
    });
  }

  private static finVisita(v: { inicio: Date; duracionMin: number }) {
    return new Date(v.inicio.getTime() + v.duracionMin * MIN_MS);
  }

  private async publicarVisita(id: string): Promise<void> {
    const conexion = await this.conexionActiva();
    if (!conexion) return;
    const v = await this.visita(id);
    if (!v || v.estado !== 'AGENDADA' || v.googleEventId) return;
    const { id: eventoId } = await this.conGoogle(conexion, () =>
      this.google.crearEvento(conexion.token, {
        titulo: `Visita de compras: ${v.obra.nombre}`,
        inicio: v.inicio,
        fin: GoogleCalendarService.finVisita(v),
      }),
    );
    await this.prisma.visitaCompras.updateMany({
      where: { id, googleEventId: null },
      data: { googleEventId: eventoId },
    });
  }

  @OnOutboxMessage(EVENTOS_TERMINACIONES.visitaAgendada, {
    consumer: 'google-calendar',
  })
  async alAgendarVisita({ visitaId }: EventoVisita): Promise<void> {
    await this.publicarVisita(visitaId);
  }

  @OnOutboxMessage(EVENTOS_TERMINACIONES.visitaModificada, {
    consumer: 'google-calendar',
  })
  async alModificarVisita({ visitaId }: EventoVisita): Promise<void> {
    const conexion = await this.conexionActiva();
    if (!conexion) return;
    const v = await this.visita(visitaId);
    if (!v || v.estado !== 'AGENDADA') return;
    if (!v.googleEventId) return this.publicarVisita(visitaId);
    const eventoId = v.googleEventId;
    await this.conGoogle(conexion, () =>
      this.google.moverEvento(conexion.token, eventoId, {
        inicio: v.inicio,
        fin: GoogleCalendarService.finVisita(v),
      }),
    );
  }

  @OnOutboxMessage(EVENTOS_TERMINACIONES.visitaCancelada, {
    consumer: 'google-calendar',
  })
  async alCancelarVisita({ visitaId }: EventoVisita): Promise<void> {
    const conexion = await this.conexionActiva();
    if (!conexion) return;
    const v = await this.visita(visitaId);
    if (!v?.googleEventId) return;
    const eventoId = v.googleEventId;
    await this.conGoogle(conexion, () =>
      this.google.cancelarEvento(conexion.token, eventoId),
    );
  }

  // 014 (CA-3.2): la entrega de cada encargo a terceros, en el calendario de
  // la Arquitecta, con el mismo esquema que las entregas de la 009. Sin franja,
  // de 9 a 10. Al recibirla el evento queda (el puerto no renombra eventos).

  private encargo(id: string) {
    return this.prisma.encargo.findUnique({
      where: { id },
      include: { obra: { select: { nombre: true, estado: true } } },
    });
  }

  private static horarioEncargo(e: {
    fechaEntrega: Date;
    franjaDesde: string | null;
    franjaHasta: string | null;
  }) {
    return {
      inicio: enArgentina(e.fechaEntrega, e.franjaDesde ?? '09:00'),
      fin: enArgentina(e.fechaEntrega, e.franjaHasta ?? '10:00'),
    };
  }

  private async publicarEncargo(id: string): Promise<void> {
    const conexion = await this.conexionActiva();
    if (!conexion) return;
    const e = await this.encargo(id);
    if (
      !e ||
      e.estado !== 'EN_FABRICACION' ||
      !e.fechaEntrega ||
      e.googleEventId ||
      e.obra.estado === 'CANCELADA'
    )
      return;
    const { fechaEntrega, franjaDesde, franjaHasta } = e;
    const { id: eventoId } = await this.conGoogle(conexion, () =>
      this.google.crearEvento(conexion.token, {
        titulo: `Entrega de encargo: ${e.titulo} – ${e.obra.nombre}`,
        ...GoogleCalendarService.horarioEncargo({
          fechaEntrega,
          franjaDesde,
          franjaHasta,
        }),
      }),
    );
    await this.prisma.encargo.updateMany({
      where: { id, googleEventId: null },
      data: { googleEventId: eventoId },
    });
  }

  @OnOutboxMessage(EVENTOS_ENCARGOS.activado, { consumer: 'google-calendar' })
  async alActivarEncargo({ encargoId }: EventoEncargo): Promise<void> {
    await this.publicarEncargo(encargoId);
  }

  @OnOutboxMessage(EVENTOS_ENCARGOS.entregaReprogramada, {
    consumer: 'google-calendar',
  })
  async alReprogramarEncargo({ encargoId }: EventoEncargo): Promise<void> {
    const conexion = await this.conexionActiva();
    if (!conexion) return;
    const e = await this.encargo(encargoId);
    if (!e?.fechaEntrega || e.estado !== 'EN_FABRICACION') return;
    if (!e.googleEventId) return this.publicarEncargo(encargoId);
    const { fechaEntrega, franjaDesde, franjaHasta, googleEventId } = e;
    await this.conGoogle(conexion, () =>
      this.google.moverEvento(
        conexion.token,
        googleEventId,
        GoogleCalendarService.horarioEncargo({
          fechaEntrega,
          franjaDesde,
          franjaHasta,
        }),
      ),
    );
  }
}
