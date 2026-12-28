// Spec 013 (plan §6.7): proyecciones de terminaciones por rol. Copian los
// campos: nunca se devuelven modelos de Prisma ni Decimal (D-015).
// - ARQ: todo, con el producto (costo y margen) de las opciones del catálogo;
// - CLI: sin producto, costo, margen ni ids internos (regla 1);
// - DIS: sin link, ningún precio, venta, vía, comentarios ni visitas (H14).
import type { Prisma } from '../../generated/prisma/client.js';
import type { EstadoObra } from '../../generated/prisma/enums.js';
import { margen, totalLinea } from '../catalogo-estudio/dominio/margen.js';
import type {
  ProductoCatalogo,
  ResumenVentaCatalogo,
} from '../catalogo-estudio/puertos/ventas-catalogo.js';
import { aDia } from '../cronograma/dias.js';
import { dec, texto } from '../presupuestos/dominio/decimal.js';
import type { RolTerminaciones } from './dominio/estados.js';
import { admiteCompra, admiteMovimiento } from './dominio/obra.js';
import { estaVencida } from './dominio/recordatorio.js';

/** Decimal de Prisma (o texto) con dos decimales, sin pasar por float. */
export const monto = (v: { toString(): string }) => texto(dec(v.toString()));
const montoONull = (v: { toString(): string } | null) =>
  v === null ? null : monto(v);

export const INCLUDE_SELECCION = {
  opciones: {
    orderBy: { orden: 'asc' },
    include: {
      foto: { select: { id: true, miniaturaKey: true } },
    },
  },
  comentarios: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: {
      autor: { select: { nombre: true, apellido: true, perfil: true } },
    },
  },
} satisfies Prisma.SeleccionInclude;

export type SeleccionConDetalle = Prisma.SeleccionGetPayload<{
  include: typeof INCLUDE_SELECCION;
}>;

type OpcionConDetalle = SeleccionConDetalle['opciones'][number];
type ComentarioConAutor = SeleccionConDetalle['comentarios'][number];

/** Lo que hace falta para proyectar: rol, si decide, la obra, hoy y las ventas. */
export type ContextoVista = {
  rol: RolTerminaciones;
  /** Titular o contacto Completo (solo CLI). */
  decide: boolean;
  /** Si la matriz le da `catalogo-estudio-ventas/APROBAR` (elegir y comentar, N-060). */
  aprueba: boolean;
  estadoObra: EstadoObra;
  hoy: string;
  ventas: Map<string, ResumenVentaCatalogo>;
  /** Los productos de las opciones del catálogo (por VENTAS_CATALOGO, regla 2). */
  productos: Map<string, ProductoCatalogo>;
};

const fotosDe = (o: OpcionConDetalle, producto: ProductoCatalogo | null) =>
  producto
    ? producto.fotos
    : o.foto
      ? [{ archivoId: o.foto.id, miniatura: Boolean(o.foto.miniaturaKey) }]
      : [];

/** Opción (plan §6.7) con las claves del rol. */
export function opcionVista(
  o: OpcionConDetalle,
  rol: RolTerminaciones,
  productos: Map<string, ProductoCatalogo>,
) {
  const delCatalogo = o.productoId !== null;
  const producto = o.productoId ? (productos.get(o.productoId) ?? null) : null;
  const base = {
    id: o.id,
    orden: o.orden,
    titulo: o.titulo,
    medidas: o.medidas,
    notas: o.notas,
    recomendada: o.recomendada,
    fotos: fotosDe(o, producto),
    delCatalogo,
    cantidad: montoONull(o.cantidad),
  };
  if (rol === 'DIS') return base;
  const precios = {
    ...base,
    link: o.link,
    precioOrientativo: montoONull(o.precioOrientativo),
    precioVenta: montoONull(o.precioVenta),
    total:
      o.cantidad !== null && o.precioVenta !== null
        ? totalLinea(o.cantidad, o.precioVenta)
        : null,
  };
  if (rol === 'CLI') return precios;
  return {
    ...precios,
    producto: producto
      ? {
          id: producto.id,
          nombre: producto.nombre,
          costo: producto.costo,
          margen: margen(o.precioVenta ?? '0', producto.costo),
          estado: producto.estado,
        }
      : null,
  };
}

/** Comentario (H16): autor con nombre y perfil, sin su id (Const. II). */
export const comentarioVista = (c: ComentarioConAutor) => ({
  id: c.id,
  autor: {
    nombre: `${c.autor.nombre} ${c.autor.apellido}`.trim(),
    rol: c.autor.perfil,
  },
  texto: c.texto,
  creadoEn: c.createdAt.toISOString(),
});

/** Selección (plan §6.7) con `puedo` calculado en el backend. */
export function seleccionVista(s: SeleccionConDetalle, c: ContextoVista) {
  const arq = c.rol === 'ARQ';
  const cli = c.rol === 'CLI' && c.decide;
  const abierta = s.estado === 'ABIERTA';
  const elegida = s.estado === 'ELEGIDA';
  const venta = s.ventaId ? (c.ventas.get(s.ventaId) ?? null) : null;
  const puedo = {
    elegir: cli && c.aprueba && abierta && admiteMovimiento(c.estadoObra),
    comentar: (arq || (cli && c.aprueba)) && (abierta || elegida),
    pagar:
      cli &&
      venta !== null &&
      venta.estado === 'POR_COBRAR' &&
      venta.pagoVivo === null &&
      admiteMovimiento(c.estadoObra),
    prorrogar: arq && abierta,
    cancelar: arq && abierta,
    reabrir:
      arq &&
      elegida &&
      s.estadoCompra === 'POR_COMPRAR' &&
      (venta === null || venta.pagoVivo === null) &&
      admiteMovimiento(c.estadoObra),
    marcarCompra:
      arq &&
      elegida &&
      s.estadoCompra !== 'ENTREGADO' &&
      admiteCompra(c.estadoObra),
  };
  const fechaLimite = aDia(s.fechaLimite);
  const base = {
    id: s.id,
    ubicacion: s.ubicacion,
    titulo: s.titulo,
    descripcion: s.descripcion,
    fechaLimite,
    vencida: abierta && estaVencida(fechaLimite, c.hoy),
    estado: s.estado,
    opciones: s.opciones.map((o) => opcionVista(o, c.rol, c.productos)),
    opcionElegidaId: s.opcionElegidaId,
    elegidaEn: s.elegidaEn?.toISOString() ?? null,
    estadoCompra: s.estadoCompra,
    motivoCancelacion: s.motivoCancelacion,
    puedo,
    version: s.version,
  };
  if (c.rol === 'DIS') return base;
  return {
    ...base,
    via: s.viaCompra,
    venta:
      venta && s.ventaId
        ? {
            id: s.ventaId,
            total: venta.total,
            estado: venta.estado,
            pago: venta.pago,
          }
        : null,
    comentarios: s.comentarios.map(comentarioVista),
  };
}

// ── Visita de compras (plan §6.7, H13) ───────────────────────────────────────

const MIN = 60_000;

type VisitaBase = Prisma.VisitaComprasGetPayload<object>;

export const finDe = (v: { inicio: Date; duracionMin: number }) =>
  new Date(v.inicio.getTime() + v.duracionMin * MIN);

/** Visita (H13): las pasadas se muestran como realizadas. */
export const visitaVista = (v: VisitaBase, ahora: Date) => ({
  id: v.id,
  inicio: v.inicio.toISOString(),
  fin: finDe(v).toISOString(),
  lugar: v.lugar,
  lista: v.lista,
  estado: v.estado,
  pasada: v.inicio.getTime() < ahora.getTime(),
  motivo: v.motivoCancelacion,
  version: v.version,
});
