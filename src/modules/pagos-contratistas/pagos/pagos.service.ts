import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { aDia, aFecha } from '../../cronograma/dias.js';
import {
  CERO,
  type Dec,
  comparar,
  dec,
  restar,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';
import { PagosTareas } from '../../tareas/pagos/pagos.service.js';
import {
  esUuid,
  exigirAdministracion,
  exigirContratista,
  exigirFechaPasada,
  exigirVerComprobante,
  miradaDeLectura,
  type Tx,
} from '../acceso.js';
import { exigirComprobante } from '../archivos/registro.js';
import {
  type Descuento,
  proponer,
  repartir,
  type TareaParaPago,
  validar,
} from '../dominio/descuentos.js';
import type {
  FiltroAPagar,
  FiltroPagos,
  NuevoPago,
  PropuestaPago,
} from '../esquemas.js';
import {
  clavePagoContratista,
  EVENTOS_PAGOS_CONTRATISTAS,
  type EventoPagoRegistrado,
} from '../eventos.js';
import {
  anticipoPendienteVista,
  INCLUDE_ANTICIPO,
  INCLUDE_PAGO,
  obraRef,
  type PagoConDetalle,
  pagoVista,
  pesos,
  sumarPesos,
} from '../vistas.js';

type TareaElegida = {
  id: string;
  obraId: string;
  contratistaPrevistoId: string | null;
  montoContratista: { toString(): string } | null;
  aprobadaEn: Date | null;
};

const paraPago = (t: TareaElegida): TareaParaPago => {
  // T033: una tarea sin monto al contratista no se paga como $0.
  if (t.montoContratista == null || Number(t.montoContratista.toString()) <= 0)
    throw new ErrorNegocio(
      'VALIDACION',
      'La tarea no tiene monto para el contratista: cargalo en el cronograma',
      { errores: [{ campo: 'tareaIds', mensaje: `tarea ${t.id} sin monto` }] },
    );
  return {
    id: t.id,
    obraId: t.obraId,
    monto: pesos(t.montoContratista ?? '0'),
    aprobadaEn: t.aprobadaEn?.toISOString() ?? '',
  };
};

/** Suma los descuentos por anticipo, en el orden en que llegaron. */
function agrupar(descuentos: readonly Descuento[]): Descuento[] {
  const suma = new Map<string, Dec>();
  for (const d of descuentos)
    suma.set(d.anticipoId, sumar(suma.get(d.anticipoId) ?? CERO, dec(d.monto)));
  return [...suma].map(([anticipoId, m]) => ({
    anticipoId,
    monto: texto(m),
  }));
}

const porAnticipo = (ds: readonly Descuento[]) =>
  agrupar(ds).sort((x, y) => (x.anticipoId < y.anticipoId ? -1 : 1));

/**
 * Pagos de tareas aprobadas a contratistas (RF-8, plan §6.3): a pagar,
 * propuesta de descuentos, registro en una transacción, lectura y comprobante.
 */
@Injectable()
export class PagosContratistasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly pagosTareas: PagosTareas,
    private readonly archivos: ArchivosService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /**
   * CA-8.1: tareas Aprobada por contratista, también los dados de baja
   * (CA-8.5), con la cuenta confirmada del legajo (CA-4.2) y los anticipos
   * con saldo.
   */
  async aPagar(u: UsuarioActual, f: FiltroAPagar) {
    exigirAdministracion(u);
    const ts = await this.prisma.tarea.findMany({
      where: {
        estado: 'APROBADA',
        contratistaPrevistoId: f.contratistaId ?? { not: null },
      },
      include: { obra: { select: { id: true, nombre: true } } },
      orderBy: [{ aprobadaEn: 'asc' }, { id: 'asc' }],
    });
    const ids = [...new Set(ts.map((t) => t.contratistaPrevistoId!))];
    if (!ids.length) return [];
    const [contratistas, anticipos] = await Promise.all([
      this.prisma.usuario.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          nombre: true,
          apellido: true,
          estado: true,
          legajo: {
            select: {
              banco: true,
              cbu: true,
              aliasCbu: true,
              cambiosCbu: {
                where: { estado: 'PENDIENTE' },
                select: { id: true },
              },
            },
          },
        },
        orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.anticipo.findMany({
        where: { contratistaId: { in: ids }, saldo: { gt: 0 } },
        include: INCLUDE_ANTICIPO,
        orderBy: [{ fecha: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return contratistas.map(({ legajo, ...c }) => {
      const tareas = ts.filter((t) => t.contratistaPrevistoId === c.id);
      return {
        contratista: c,
        cuenta: legajo && {
          banco: legajo.banco,
          cbu: legajo.cbu,
          alias: legajo.aliasCbu,
          cambioPendiente: legajo.cambiosCbu.length > 0,
        },
        tareas: tareas.map((t) => ({
          tareaId: t.id,
          titulo: t.titulo,
          obra: obraRef(t.obra),
          monto: pesos(t.montoContratista ?? '0'),
          aprobadaEn: t.aprobadaEn?.toISOString() ?? null,
        })),
        total: sumarPesos(tareas.map((t) => t.montoContratista ?? '0')),
        anticipos: anticipos
          .filter((a) => a.contratistaId === c.id)
          .map(anticipoPendienteVista),
      };
    });
  }

  /** Las tareas existen; si alguna no, 404. */
  private async exigirTareas(tareaIds: readonly string[]) {
    const n = await this.prisma.tarea.count({
      where: { id: { in: [...tareaIds] } },
    });
    if (n !== tareaIds.length) throw new ErrorNegocio('NO_ENCONTRADO');
  }

  /** CA-9.2: descuentos sugeridos con `proponer`. */
  async propuesta(u: UsuarioActual, p: PropuestaPago) {
    exigirAdministracion(u);
    await exigirContratista(this.prisma, p.contratistaId);
    await this.exigirTareas(p.tareaIds);
    const ts = await this.prisma.tarea.findMany({
      where: { id: { in: p.tareaIds } },
    });
    if (ts.some((t) => t.estado !== 'APROBADA'))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'Solo se pagan tareas aprobadas',
      );
    if (ts.some((t) => t.contratistaPrevistoId !== p.contratistaId))
      throw new ErrorNegocio('TAREAS_DE_OTRO_CONTRATISTA');
    const anticipos = await this.prisma.anticipo.findMany({
      where: { contratistaId: p.contratistaId, saldo: { gt: 0 } },
    });
    const saldos = new Map(anticipos.map((a) => [a.id, pesos(a.saldo)]));
    const tareas = ts.map(paraPago);
    const descuentos = proponer(
      anticipos.map((a) => ({
        id: a.id,
        obraId: a.obraId,
        tareaId: a.tareaId,
        saldo: pesos(a.saldo),
        fecha: aDia(a.fecha),
      })),
      tareas,
    );
    const totalTareas = sumarPesos(tareas.map((t) => t.monto));
    const descontado = sumarPesos(descuentos.map((d) => d.monto));
    return {
      totalTareas,
      descuentos: descuentos.map((d) => ({
        ...d,
        saldo: saldos.get(d.anticipoId)!,
      })),
      monto: texto(restar(dec(totalTareas), dec(descontado))),
    };
  }

  private detalle(id: string) {
    return this.prisma.pagoContratista.findUniqueOrThrow({
      where: { id },
      include: INCLUDE_PAGO,
    });
  }

  /** Lo que se compara en un reintento con el mismo id (idempotencia). */
  private static huella(p: {
    contratistaId: string;
    tareaIds: readonly string[];
    descuentos: readonly Descuento[];
    medio: string;
    fecha: string;
    comprobanteId: string | null;
  }) {
    return {
      ...p,
      tareaIds: [...p.tareaIds].sort(),
      descuentos: porAnticipo(p.descuentos),
    };
  }

  /**
   * CA-8.2 a CA-8.5 (plan §6.3, paso a paso): una sola transacción con las
   * tareas y los anticipos bloqueados en orden; idempotente por `id`.
   */
  async registrar(u: UsuarioActual, p: NuevoPago, contexto?: ContextoPeticion) {
    exigirAdministracion(u);
    exigirFechaPasada(p.fecha, this.reloj);
    await exigirContratista(this.prisma, p.contratistaId);
    const pedido = PagosContratistasService.huella({
      contratistaId: p.contratistaId,
      tareaIds: p.tareaIds,
      descuentos: p.descuentos,
      medio: p.medio,
      fecha: p.fecha,
      comprobanteId: p.comprobanteId ?? null,
    });
    return altaIdempotente({
      id: p.id,
      buscar: (id) =>
        this.prisma.pagoContratista.findUnique({
          where: { id },
          include: INCLUDE_PAGO,
        }),
      igual: (r: PagoConDetalle) =>
        mismoCuerpo(
          pedido,
          PagosContratistasService.huella({
            contratistaId: r.contratistaId,
            tareaIds: r.tareas.map((t) => t.tareaId),
            descuentos: r.descuentos.map((d) => ({
              anticipoId: d.anticipoId,
              monto: pesos(d.monto),
            })),
            medio: r.medio,
            fecha: aDia(r.fecha),
            comprobanteId: r.comprobanteArchivoId,
          }),
        ),
      publicar: (r) => pagoVista(r, 'ADM'),
      crear: async () => {
        await this.exigirTareas(p.tareaIds);
        await this.prisma.$transaction((tx) => this.crear(tx, u, p, contexto));
        this.outbox.notify();
        return pagoVista(await this.detalle(p.id), 'ADM');
      },
    });
  }

  private async crear(
    tx: Tx,
    u: UsuarioActual,
    p: NuevoPago,
    contexto?: ContextoPeticion,
  ) {
    const ahora = this.reloj.ahora();
    // 1. Bloquea y valida cada tarea Aprobada (regla 2; H19: obra cancelada también).
    await this.pagosTareas.marcarPagadas(tx, p.tareaIds, u.id, ahora);
    const ts = await tx.tarea.findMany({
      where: { id: { in: p.tareaIds } },
      select: {
        id: true,
        obraId: true,
        contratistaPrevistoId: true,
        montoContratista: true,
        aprobadaEn: true,
      },
    });
    // 2. Todas del contratista del pago.
    if (ts.some((t) => t.contratistaPrevistoId !== p.contratistaId))
      throw new ErrorNegocio('TAREAS_DE_OTRO_CONTRATISTA');
    const tareas = ts.map(paraPago);
    const total = sumarPesos(tareas.map((t) => t.monto));

    // 3. Anticipos bloqueados en orden; cada descuento se valida contra su saldo.
    const anticipoIds = [...new Set(p.descuentos.map((d) => d.anticipoId))];
    for (const id of [...anticipoIds].sort())
      await tx.$executeRaw`SELECT 1 FROM anticipos WHERE id = ${id}::uuid FOR UPDATE`;
    const anticipos = await tx.anticipo.findMany({
      where: { id: { in: anticipoIds }, contratistaId: p.contratistaId },
    });
    const v = validar(
      p.descuentos,
      anticipos.map((a) => ({ id: a.id, saldo: pesos(a.saldo) })),
      total,
    );
    if (!v.ok)
      throw new ErrorNegocio('DESCUENTO_INVALIDO', undefined, {
        detalle: { anticipoId: v.anticipoId, motivo: v.motivo },
      });
    const descuentos = agrupar(p.descuentos);
    const descontado = sumarPesos(descuentos.map((d) => d.monto));

    // 4. Monto y comprobante (CA-8.2, H21).
    const monto = restar(dec(total), dec(descontado));
    if (comparar(monto, CERO) > 0 && !p.comprobanteId)
      throw new ErrorNegocio('COMPROBANTE_REQUERIDO');
    if (p.comprobanteId)
      await exigirComprobante(tx, p.contratistaId, p.comprobanteId);

    // 5. Copia de la cuenta confirmada (solo transferencia), reparto y saldos.
    const legajo =
      p.medio === 'TRANSFERENCIA'
        ? await tx.legajo.findUnique({
            where: { usuarioId: p.contratistaId },
            select: { cbu: true, aliasCbu: true },
          })
        : null;
    const reparto = repartir(
      tareas,
      descuentos,
      anticipos.map((a) => ({
        id: a.id,
        obraId: a.obraId,
        tareaId: a.tareaId,
      })),
    );
    await tx.pagoContratista.create({
      data: {
        id: p.id,
        contratistaId: p.contratistaId,
        totalTareas: total,
        totalDescontado: descontado,
        monto: texto(monto),
        medio: p.medio,
        fecha: aFecha(p.fecha),
        comprobanteArchivoId: p.comprobanteId ?? null,
        cbuDestino: legajo?.cbu ?? null,
        aliasDestino: legajo?.aliasCbu ?? null,
        registradoPor: u.id,
        tareas: {
          create: tareas.map((t) => ({ tareaId: t.id, monto: t.monto })),
        },
        descuentos: { create: reparto },
      },
    });
    for (const d of descuentos) {
      const a = anticipos.find((x) => x.id === d.anticipoId)!;
      await tx.anticipo.update({
        where: { id: a.id },
        data: {
          saldo: texto(restar(dec(pesos(a.saldo)), dec(d.monto))),
          version: { increment: 1 },
        },
      });
    }

    // 6. Auditoría (sin cuenta, regla 5) y evento.
    await this.auditoria.registrar(
      {
        accion: 'PAGO_CONTRATISTA_REGISTRADO',
        usuarioId: u.id,
        contexto,
        entidad: 'pago-contratista',
        entidadId: p.id,
        detalle: {
          contratistaId: p.contratistaId,
          tareaIds: [...p.tareaIds].sort(),
          totalTareas: total,
          totalDescontado: descontado,
          monto: texto(monto),
          medio: p.medio,
          fecha: p.fecha,
          descuentos,
        },
      },
      tx,
    );
    await this.outbox.add(tx, {
      topic: EVENTOS_PAGOS_CONTRATISTAS.pagoRegistrado,
      key: clavePagoContratista(p.id),
      payload: {
        pagoId: p.id,
        contratistaId: p.contratistaId,
      } satisfies EventoPagoRegistrado,
    });
  }

  /** Administración y la Arquitecta (sin la cuenta de destino). */
  async listar(u: UsuarioActual, f: FiltroPagos) {
    const mirada = miradaDeLectura(u);
    const ps = await this.prisma.pagoContratista.findMany({
      where: {
        ...(f.contratistaId && { contratistaId: f.contratistaId }),
        ...((f.desde || f.hasta) && {
          fecha: {
            ...(f.desde && { gte: aFecha(f.desde) }),
            ...(f.hasta && { lte: aFecha(f.hasta) }),
          },
        }),
      },
      include: INCLUDE_PAGO,
      orderBy: [{ fecha: 'desc' }, { createdAt: 'desc' }],
    });
    return ps.map((p) => pagoVista(p, mirada));
  }

  async ver(u: UsuarioActual, id: string) {
    const mirada = miradaDeLectura(u);
    const p = esUuid(id)
      ? await this.prisma.pagoContratista.findUnique({
          where: { id },
          include: INCLUDE_PAGO,
        })
      : null;
    if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
    return pagoVista(p, mirada);
  }

  /** Administración, la Arquitecta y el titular (CA-8.3, CA-10.1). */
  async comprobante(u: UsuarioActual, id: string) {
    const p = await this.prisma.pagoContratista.findUnique({ where: { id } });
    if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
    exigirVerComprobante(u, p.contratistaId);
    if (!p.comprobanteArchivoId) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(p.comprobanteArchivoId);
  }
}
