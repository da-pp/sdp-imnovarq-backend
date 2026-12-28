import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { VisitaCompras } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoTerminaciones, exigirArquitecta, type Tx } from '../acceso.js';
import { transicionVisita } from '../dominio/estados.js';
import type {
  ConMotivo,
  EdicionVisita,
  NuevaVisita,
  RangoVisitas,
} from '../esquemas.js';
import {
  claveObraTerminaciones,
  EVENTOS_TERMINACIONES,
  type EventoVisita,
} from '../eventos.js';
import {
  bloquearObraCompartida,
  bloquearVisita,
  exigir,
  exigirObraConMovimiento,
} from '../transiciones.js';
import { finDe, visitaVista } from '../vistas.js';

const ENTIDAD = 'visita-compras';
const DURACION_POR_DEFECTO = 120;

/** Lo que se compara en la idempotencia del alta. */
const datosDe = (v: VisitaCompras) => ({
  obraId: v.obraId,
  inicio: v.inicio.toISOString(),
  duracionMin: v.duracionMin,
  lugar: v.lugar,
  lista: v.lista,
});

/**
 * Visitas de compras (RF-5, H13, N-062): la Arquitecta agenda, modifica y
 * cancela; el titular recibe los emails y Google Calendar publica el evento,
 * los dos por el outbox. Las pasadas se muestran como realizadas; el
 * recordatorio de 24 h lo manda el barrido horario.
 */
@Injectable()
export class VisitasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoTerminaciones,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  private publicar(v: VisitaCompras) {
    return visitaVista(v, this.reloj.ahora());
  }

  private exigirFuturo(inicio: Date) {
    if (inicio.getTime() <= this.reloj.ahora().getTime())
      throw new ErrorNegocio('VALIDACION', 'inicio: tiene que ser futuro');
  }

  /** CA-5.1: AGENDADA, idempotente; avisa al titular y publica en Google. */
  async agendar(
    u: UsuarioActual,
    obraId: string,
    p: NuevaVisita,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    await this.acceso.obra(u, obraId);
    const pedido = {
      obraId,
      inicio: p.inicio.toISOString(),
      duracionMin: p.duracionMin ?? DURACION_POR_DEFECTO,
      lugar: p.lugar,
      lista: p.lista,
    };
    const r = await altaIdempotente({
      id: p.id,
      buscar: (id) => this.prisma.visitaCompras.findUnique({ where: { id } }),
      igual: (x: VisitaCompras) => mismoCuerpo(pedido, datosDe(x)),
      publicar: (x) => this.publicar(x),
      crear: () => {
        this.exigirFuturo(p.inicio);
        return this.prisma.$transaction(async (tx) => {
          exigirObraConMovimiento(await bloquearObraCompartida(tx, obraId));
          const v = await tx.visitaCompras.create({
            data: {
              id: p.id,
              obraId,
              inicio: p.inicio,
              duracionMin: pedido.duracionMin,
              lugar: p.lugar,
              lista: p.lista,
              programadaEn: this.reloj.ahora(),
              creadaPor: u.id,
            },
          });
          await this.auditoria.registrar(
            {
              accion: 'TERMINACIONES_VISITA_AGENDADA',
              usuarioId: u.id,
              contexto,
              entidad: ENTIDAD,
              entidadId: v.id,
              obraId,
              detalle: pedido,
            },
            tx,
          );
          await this.outbox.add(tx, {
            topic: EVENTOS_TERMINACIONES.visitaAgendada,
            key: claveObraTerminaciones(obraId),
            payload: { visitaId: v.id } satisfies EventoVisita,
          });
          return this.publicar(v);
        });
      },
    });
    if (!r.existente) this.outbox.notify();
    return r;
  }

  /** H13: solo AGENDADA; renueva la programación y rearma el recordatorio. */
  async modificar(
    u: UsuarioActual,
    id: string,
    p: EdicionVisita,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const obra = await this.acceso.visita(u, id);
    if (p.inicio) this.exigirFuturo(p.inicio);
    const { version, ...cambios } = p;
    const r = await this.prisma.$transaction(async (tx) => {
      const v = await bloquearVisita(tx, id, version);
      exigir(transicionVisita(v.estado, 'MODIFICAR', 'ARQ'), 'modificar');
      const nueva = await tx.visitaCompras.update({
        where: { id },
        data: {
          ...cambios,
          programadaEn: this.reloj.ahora(),
          recordatorioEnviadoEn: null,
          version: { increment: 1 },
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'TERMINACIONES_VISITA_MODIFICADA',
          usuarioId: u.id,
          contexto,
          entidad: ENTIDAD,
          entidadId: id,
          obraId: obra.id,
          detalle: { antes: datosDe(v), despues: datosDe(nueva) },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_TERMINACIONES.visitaModificada,
        key: claveObraTerminaciones(obra.id),
        payload: { visitaId: id } satisfies EventoVisita,
      });
      return this.publicar(nueva);
    });
    this.outbox.notify();
    return r;
  }

  /** H13: AGENDADA → CANCELADA con motivo; avisa y cancela el evento. */
  async cancelar(
    u: UsuarioActual,
    id: string,
    p: ConMotivo,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const obra = await this.acceso.visita(u, id);
    const r = await this.prisma.$transaction(async (tx) => {
      const v = await bloquearVisita(tx, id, p.version);
      const a = exigir(
        transicionVisita(v.estado, 'CANCELAR', 'ARQ'),
        'cancelar la visita',
      );
      const nueva = await tx.visitaCompras.update({
        where: { id },
        data: {
          estado: a,
          canceladaPor: u.id,
          canceladaEn: this.reloj.ahora(),
          motivoCancelacion: p.motivo,
          version: { increment: 1 },
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'TERMINACIONES_VISITA_CANCELADA',
          usuarioId: u.id,
          contexto,
          entidad: ENTIDAD,
          entidadId: id,
          obraId: obra.id,
          detalle: { de: v.estado, a, motivo: p.motivo },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_TERMINACIONES.visitaCancelada,
        key: claveObraTerminaciones(obra.id),
        payload: { visitaId: id } satisfies EventoVisita,
      });
      return this.publicar(nueva);
    });
    this.outbox.notify();
    return r;
  }

  /** N-062: agenda de la Arquitecta, sin canceladas, con el rango de `/agenda`. */
  async agenda(u: UsuarioActual, q: RangoVisitas) {
    exigirArquitecta(u);
    const vs = await this.prisma.visitaCompras.findMany({
      where: { estado: 'AGENDADA', inicio: { gte: q.desde, lt: q.hasta } },
      include: { obra: { select: { id: true, nombre: true } } },
      orderBy: [{ inicio: 'asc' }, { id: 'asc' }],
    });
    return vs.map((v) => ({
      id: v.id,
      obra: { id: v.obra.id, nombre: v.obra.nombre },
      inicio: v.inicio.toISOString(),
      fin: finDe(v).toISOString(),
      lugar: v.lugar,
      lista: v.lista,
      estado: v.estado,
    }));
  }
}
