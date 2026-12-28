import { Inject, Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { EstadoObra, Obra } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import {
  CERO,
  dec,
  dividir,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';
import { avancePct } from '../../tareas/dominio/avance.js';
import { tareasParaAvance } from '../../tareas/dominio/lector-avance.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import { AccesoObras } from '../acceso.js';
import {
  COMPROMETIDO,
  type ComprometidoPort,
  INCIDENCIAS_OBRA,
  type IncidenciasObraPort,
} from '../puertos/puertos.js';
import { vistaObra } from '../vistas.js';
import { pestanasPara, VEN_CHECKLIST, VEN_PAGOS } from './pestanas.js';

const dia = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const monto = (d: { toFixed(n: number): string } | null | undefined) =>
  d ? d.toFixed(2) : '0.00';

const ESTADOS: EstadoObra[] = [
  'PENDIENTE_DE_INICIO',
  'EN_CURSO',
  'SUSPENDIDA',
  'FINALIZADA',
  'EN_GARANTIA',
  'CERRADA',
  'CANCELADA',
];

/** El diseñador y el contratista no ven de qué cliente ni presupuesto es. */
const vistaPara = (u: UsuarioActual, o: Obra) => {
  const v = vistaObra(o);
  if (u.perfil !== 'DISENADOR' && u.perfil !== 'CONTRATISTA') return v;
  const { clienteId: _c, presupuestoId: _p, ...resto } = v;
  return resto;
};

/** RF-8: lista, carpeta y dashboard, cada perfil con su alcance. */
@Injectable()
export class ConsultasObras {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoObras,
    @Inject(COMPROMETIDO) private readonly montos: ComprometidoPort,
    @Inject(INCIDENCIAS_OBRA) private readonly incidencias: IncidenciasObraPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** CA-8.3: filtro por estado, orden por fecha estimada de fin (sin fecha al final). */
  async lista(u: UsuarioActual, estado?: EstadoObra) {
    const obras = await this.prisma.obra.findMany({
      where: {
        ...(await this.acceso.filtro(u)),
        ...(estado ? { estado } : {}),
      },
      orderBy: [
        { fechaFinEstimada: { sort: 'asc', nulls: 'last' } },
        { createdAt: 'desc' },
      ],
      include: { cliente: { select: { nombre: true, apellido: true } } },
    });
    const conCliente = u.perfil !== 'CONTRATISTA';
    // 007 CA-11.1: % ponderado por el precio de presupuesto.
    const avances = await tareasParaAvance(
      this.prisma,
      obras.map((o) => o.id),
    );
    return obras.map((o) => ({
      id: o.id,
      nombre: o.nombre,
      estado: o.estado,
      ...(conCliente
        ? { cliente: `${o.cliente.nombre} ${o.cliente.apellido}`.trim() }
        : {}),
      fechaInicio: o.fechaInicio?.toISOString() ?? null,
      fechaFinEstimada: dia(o.fechaFinEstimada),
      avancePct: avancePct(avances.get(o.id) ?? []),
    }));
  }

  /** CA-8.1, CA-8.2: la carpeta con su resumen. */
  async carpeta(u: UsuarioActual, obraId: string) {
    const obra = await this.acceso.obra(u, obraId);
    const resumen: Record<string, unknown> = {
      estado: obra.estado,
      avancePct: avancePct(
        (await tareasParaAvance(this.prisma, [obraId])).get(obraId) ?? [],
      ),
      fechaFinEstimada: dia(obra.fechaFinEstimada),
      proximosHitos: [],
      pendientes: {
        checklist: VEN_CHECKLIST.includes(u.perfil)
          ? await this.prisma.itemChecklist.count({
              where: { obraId, estado: 'PENDIENTE' },
            })
          : null,
      },
    };
    if (VEN_PAGOS.includes(u.perfil)) {
      resumen.pagos = await this.pagos(obra);
      const cuotas = await this.prisma.cuota.findMany({
        where: { presupuestoId: obra.presupuestoId, estado: { not: 'PAGADA' } },
        orderBy: [
          { fechaPrevista: { sort: 'asc', nulls: 'last' } },
          { numero: 'asc' },
        ],
        take: 3,
      });
      resumen.proximosHitos = cuotas.map((c) => ({
        tipo: 'CUOTA' as const,
        concepto: c.concepto,
        fecha: dia(c.fechaPrevista),
        monto: monto(c.monto),
        moneda: c.moneda,
      }));
    }
    return {
      obra: vistaPara(u, obra),
      pestanas: pestanasPara(u.perfil, obra.tieneDiseno),
      resumen,
    };
  }

  /** Ejecutado contra pagado, por moneda (CA-8.2). */
  private async pagos(obra: Obra) {
    const pagos = await this.prisma.pago.groupBy({
      by: ['moneda'],
      where: { cuota: { presupuestoId: obra.presupuestoId } },
      _sum: { monto: true },
    });
    const cuotas = await this.prisma.cuota.groupBy({
      by: ['moneda'],
      where: { presupuestoId: obra.presupuestoId },
      _sum: { monto: true },
    });
    const monedas = [
      ...new Set([...cuotas, ...pagos].map((x) => x.moneda)),
    ].sort();
    return Promise.all(
      monedas.map(async (moneda) => ({
        moneda,
        total: monto(cuotas.find((c) => c.moneda === moneda)?._sum.monto),
        pagado: monto(pagos.find((p) => p.moneda === moneda)?._sum.monto),
        ejecutado: (await this.montos.montos(obra.id, moneda)).ejecutado,
      })),
    );
  }

  /**
   * Spec 005 §3 y permisos.md fila 21: Sis ve solo el total del presupuesto
   * de las obras iniciadas, por moneda (el plan de cuotas del presupuesto
   * aceptado; N-019). También lo ve la Arquitecta.
   */
  async totalesIniciadas(u: UsuarioActual) {
    if (u.perfil !== 'SISTEMA' && u.perfil !== 'ARQUITECTA')
      throw new ErrorNegocio('SIN_PERMISO');
    const obras = await this.prisma.obra.findMany({
      where: { fechaInicio: { not: null } },
      select: { presupuestoId: true },
    });
    const ids = obras.map((o) => o.presupuestoId);
    if (!ids.length) return [];
    const [cuotas, porMoneda] = await Promise.all([
      this.prisma.cuota.groupBy({
        by: ['moneda'],
        where: { presupuestoId: { in: ids } },
        _sum: { monto: true },
      }),
      this.prisma.cuota.groupBy({
        by: ['moneda', 'presupuestoId'],
        where: { presupuestoId: { in: ids } },
      }),
    ]);
    return cuotas
      .map((c) => ({
        moneda: c.moneda,
        obras: porMoneda.filter((p) => p.moneda === c.moneda).length,
        total: monto(c._sum.monto),
      }))
      .sort((a, b) => a.moneda.localeCompare(b.moneda));
  }

  /** CA-8.4 y 007 CA-11.1: promedio de las obras en curso con avance conocido. */
  private async avancePromedio(): Promise<string | null> {
    const ids = (
      await this.prisma.obra.findMany({
        where: { estado: 'EN_CURSO' },
        select: { id: true },
      })
    ).map((o) => o.id);
    const pcts = [...(await tareasParaAvance(this.prisma, ids)).values()]
      .map((ts) => avancePct(ts))
      .filter((p): p is string => p !== null);
    if (!pcts.length) return null;
    const suma = pcts.reduce((s, p) => sumar(s, dec(p)), CERO);
    return texto(dividir(suma, dec(String(pcts.length)), 2));
  }

  /** CA-8.4: el tablero global de la Arquitecta. */
  async dashboard() {
    const hoy = hoyEnArgentina(this.reloj.ahora());
    const [conteo, atrasadas, vencidas, incidencias] = await Promise.all([
      this.prisma.obra.groupBy({ by: ['estado'], _count: { _all: true } }),
      this.prisma.obra.findMany({
        where: { estado: 'EN_CURSO', fechaFinEstimada: { lt: hoy } },
        orderBy: { fechaFinEstimada: 'asc' },
        select: { id: true, nombre: true, fechaFinEstimada: true },
      }),
      this.prisma.cuota.groupBy({
        by: ['moneda'],
        where: { estado: 'VENCIDA' },
        _sum: { monto: true },
        _count: { _all: true },
      }),
      this.incidencias.abiertas(),
    ]);
    return {
      porEstado: Object.fromEntries(
        ESTADOS.map((e) => [
          e,
          conteo.find((c) => c.estado === e)?._count._all ?? 0,
        ]),
      ),
      avancePromedioPct: await this.avancePromedio(),
      atrasadas: atrasadas.map((o) => ({
        id: o.id,
        nombre: o.nombre,
        fechaFinEstimada: dia(o.fechaFinEstimada),
      })),
      // 015 CA-2.3 y H14: las no cerradas.
      incidenciasAbiertas: incidencias,
      cobrosVencidos: vencidas.map((v) => ({
        moneda: v.moneda,
        cantidad: v._count._all,
        monto: monto(v._sum.monto),
      })),
    };
  }
}
