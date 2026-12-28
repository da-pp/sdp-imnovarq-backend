// Spec 014 (plan §6.8, regla 3): proyecciones del encargo por rol. Nunca
// modelos de Prisma ni Decimal: montos en texto con dos decimales y fechas
// AAAA-MM-DD. El cliente no recibe costo, margen, proveedor, pagos al
// proveedor, historial ni ids internos; Administración no recibe costo ni
// margen; el Diseñador no recibe ningún monto ni cuota.
import type { Prisma } from '../../generated/prisma/client.js';
import type { EstadoObra, Moneda } from '../../generated/prisma/enums.js';
import {
  CERO,
  type Dec,
  dec,
  restar,
  sumar,
  texto,
} from '../presupuestos/dominio/decimal.js';
import type {
  MontoMoneda,
  ResumenCuotas,
} from '../cobros/puertos/cuotas-presupuesto.js';
import type { DatosProveedor } from '../proveedores/puertos/proveedores.js';
import type { RolEncargo } from './dominio/estados.js';
import { margenPresupuestado, margenReal, pagado } from './dominio/margen.js';
import {
  admiteDocumentos,
  admiteInstalacion,
  admiteRecibir,
  admiteReprogramar,
} from './dominio/obra.js';

export const INCLUDE_ENCARGO = {
  obra: { select: { id: true, nombre: true, estado: true } },
  presupuesto: {
    select: {
      id: true,
      numero: true,
      version: true,
      partidas: { where: { estado: 'ACEPTADA' }, orderBy: { numero: 'asc' } },
    },
  },
  documentos: {
    include: {
      archivo: { select: { id: true, nombre: true, mime: true } },
      sucesor: { select: { id: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  pagos: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
  cambios: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
  instalaciones: {
    include: {
      tarea: { select: { id: true, titulo: true, inicio: true, fin: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.EncargoInclude;

export type EncargoCompleto = Prisma.EncargoGetPayload<{
  include: typeof INCLUDE_ENCARGO;
}>;

export type Plano = { archivoId: string; nombre: string; mime: string };

/** Lo que no sale de la fila del encargo (puertos y tablas ajenas). */
export type Extras = {
  resumen: ResumenCuotas;
  proveedor: DatosProveedor | null;
  /** Archivos de los planos de partida por `storage_key`. */
  planos: Map<string, Plano>;
  /** Tareas generadas por las partidas del presupuesto (H5). */
  tareasPartida: {
    id: string;
    titulo: string;
    inicio: Date | null;
    fin: Date | null;
  }[];
  permisos: { editar: boolean; marcarHito: boolean };
};

export const dia = (d: Date | null | undefined) =>
  d ? d.toISOString().slice(0, 10) : null;

const monto = (v: { toString(): string }) => texto(dec(v.toString()));

const MONEDAS: readonly Moneda[] = ['ARS', 'USD'];

/** total − cobrado por moneda (CA-2.3). */
function saldo(total: MontoMoneda[], cobrado: MontoMoneda[]): MontoMoneda[] {
  const m = new Map<Moneda, Dec>();
  for (const t of total) m.set(t.moneda, dec(t.monto));
  for (const c of cobrado)
    m.set(c.moneda, restar(m.get(c.moneda) ?? CERO, dec(c.monto)));
  return MONEDAS.filter((x) => m.has(x)).map((moneda) => ({
    moneda,
    monto: texto(m.get(moneda)!),
  }));
}

const planoDe = (q: { planoKey: string | null }, x: Extras) =>
  (q.planoKey && x.planos.get(q.planoKey)) || null;

const documentoVista = (d: EncargoCompleto['documentos'][number]) => ({
  id: d.id,
  tipo: d.tipo,
  titulo: d.titulo,
  archivo: { id: d.archivo.id, nombre: d.archivo.nombre, mime: d.archivo.mime },
  subidoEn: d.createdAt,
  reemplazado: d.sucesor !== null,
  reemplazaId: d.reemplazaId,
});

const pagoVista = (p: EncargoCompleto['pagos'][number]) => ({
  id: p.id,
  monto: monto(p.monto),
  moneda: p.moneda,
  fecha: dia(p.fecha)!,
  medio: p.medio,
  notas: p.notas,
  estado: p.estado,
  motivoAnulacion: p.motivoAnulacion,
  anuladoEn: p.anuladoEn,
  version: p.version,
});

const precioTotal = (e: EncargoCompleto) =>
  texto(
    e.presupuesto.partidas.reduce(
      (s, q) => sumar(s, dec(q.precio.toString())),
      CERO,
    ),
  );

const entregaBase = (e: EncargoCompleto) => ({
  fecha: dia(e.fechaEntrega),
  entregado: e.estado === 'ENTREGADO',
});

/** Acciones según el rol, la matriz y los estados (Const. II, H6, H7, H9). */
export function puedo(e: EncargoCompleto, r: RolEncargo, x: Extras) {
  const operador = (r === 'ARQ' || r === 'ADM') && x.permisos.editar;
  const fabricando = e.estado === 'EN_FABRICACION';
  const obra = e.obra.estado as EstadoObra;
  return {
    reprogramar: operador && fabricando && admiteReprogramar(obra),
    recibir: operador && fabricando && admiteRecibir(obra),
    cambiarProveedor: r === 'ARQ' && operador,
    vincularInstalacion: r === 'ARQ' && operador && admiteInstalacion(obra),
    subirDocumento: r === 'ARQ' && operador && admiteDocumentos(obra),
    registrarPago: r === 'ADM' && operador && e.proveedorId !== null,
    anularPago: r === 'ADM' && operador,
    marcarHito: r === 'ADM' && x.permisos.marcarHito,
  };
}

/** Arquitecta (con costo y margen) o Administración (sin ellos). */
export function vistaEstudio(e: EncargoCompleto, r: 'ARQ' | 'ADM', x: Extras) {
  const arq = r === 'ARQ';
  const acciones = puedo(e, r, x);
  const pagos = e.pagos.map((p) => ({
    moneda: p.moneda,
    monto: p.monto,
    estado: p.estado,
  }));
  const manuales = new Set(e.instalaciones.map((i) => i.tareaId));
  const instalacion = (
    t: Extras['tareasPartida'][number],
    origen: 'PARTIDA' | 'MANUAL',
  ) => ({
    tareaId: t.id,
    titulo: t.titulo,
    inicio: dia(t.inicio),
    fin: dia(t.fin),
    origen,
  });
  return {
    id: e.id,
    titulo: e.titulo,
    esAdicional: e.esAdicional,
    presupuesto: {
      id: e.presupuesto.id,
      codigo: `${e.presupuesto.numero} v${e.presupuesto.version}`,
    },
    moneda: e.moneda,
    estado: e.estado,
    proveedor:
      e.proveedorId && x.proveedor
        ? {
            id: e.proveedorId,
            nombre: x.proveedor.nombre,
            cuit: x.proveedor.cuit,
            estado: x.proveedor.estado,
          }
        : null,
    plazo: { dias: e.plazoDias, fecha: dia(e.plazoFecha) },
    fechaAnticipo: dia(e.fechaAnticipo)!,
    fechaEstimada: dia(e.fechaEstimada),
    entrega: {
      ...entregaBase(e),
      desde: e.franjaDesde,
      hasta: e.franjaHasta,
      entregadoEn: e.entregadoEn,
      entregadoDia: dia(e.entregadoDia),
    },
    partidas: e.presupuesto.partidas.map((q) => ({
      id: q.id,
      numero: q.numero,
      titulo: q.titulo,
      vinietas: q.vinietas,
      incluye: q.incluye,
      noIncluye: q.noIncluye,
      precio: monto(q.precio),
      ...(arq && { costo: monto(q.costo) }),
      plano: planoDe(q, x),
    })),
    cuotas: x.resumen.cuotas.map((c) => ({
      ...c,
      puedoMarcarHito:
        acciones.marcarHito &&
        c.disparadorTipo === 'HITO_EVENTO' &&
        c.estado === 'PROGRAMADA',
    })),
    totales: {
      precio: precioTotal(e),
      cobrado: x.resumen.cobrado,
      saldo: saldo(x.resumen.total, x.resumen.cobrado),
    },
    pagosProveedor: e.pagos.map(pagoVista),
    pagado: pagado(pagos),
    ...(arq && {
      margen: {
        presupuestado: margenPresupuestado(e.moneda, e.presupuesto.partidas),
        real: margenReal(x.resumen.cobrado, pagos),
      },
    }),
    instalaciones: [
      ...x.tareasPartida
        .filter((t) => !manuales.has(t.id))
        .map((t) => instalacion(t, 'PARTIDA')),
      ...e.instalaciones.map((i) => instalacion(i.tarea, 'MANUAL')),
    ],
    documentos: e.documentos.map(documentoVista),
    historial: e.cambios.map((c) => ({
      de: c.de,
      a: c.a,
      fechaAnterior: dia(c.fechaAnterior),
      fechaNueva: dia(c.fechaNueva),
      motivo: c.motivo,
      usuarioId: c.usuarioId,
      en: c.createdAt,
    })),
    puedo: acciones,
    version: e.version,
  };
}

/** Titular o contacto (CA-2.3): partidas aceptadas, plan, pagado y saldo. */
export function vistaCliente(e: EncargoCompleto, x: Extras) {
  return {
    id: e.id,
    titulo: e.titulo,
    moneda: e.moneda,
    estado: e.estado,
    fechaEstimada: dia(e.fechaEstimada),
    entrega: entregaBase(e),
    partidas: e.presupuesto.partidas.map((q) => ({
      numero: q.numero,
      titulo: q.titulo,
      vinietas: q.vinietas,
      incluye: q.incluye,
      noIncluye: q.noIncluye,
      precio: monto(q.precio),
      plano: planoDe(q, x),
    })),
    cuotas: x.resumen.cuotas.map((c) => ({
      numero: c.numero,
      concepto: c.concepto,
      monto: c.monto,
      estado: c.estado,
      disparador: c.disparador,
      fechaPrevista: c.fechaPrevista,
    })),
    pagado: x.resumen.cobrado,
    saldo: saldo(x.resumen.total, x.resumen.cobrado),
    documentos: e.documentos.map(documentoVista),
  };
}

/** Diseñador de la obra (CA-4.2, H16): sin montos, cuotas ni proveedor. */
export function vistaDisenador(e: EncargoCompleto, x: Extras) {
  return {
    id: e.id,
    titulo: e.titulo,
    estado: e.estado,
    fechaEstimada: dia(e.fechaEstimada),
    entrega: { fecha: dia(e.fechaEntrega) },
    partidas: e.presupuesto.partidas.map((q) => ({
      numero: q.numero,
      titulo: q.titulo,
      vinietas: q.vinietas,
      incluye: q.incluye,
      noIncluye: q.noIncluye,
      plano: planoDe(q, x),
    })),
    documentos: e.documentos.map(documentoVista),
  };
}

export function vistaPorRol(
  e: EncargoCompleto,
  r: Exclude<RolEncargo, 'CONT'>,
  x: Extras,
) {
  if (r === 'ARQ' || r === 'ADM') return vistaEstudio(e, r, x);
  if (r === 'CLI') return vistaCliente(e, x);
  return vistaDisenador(e, x);
}
