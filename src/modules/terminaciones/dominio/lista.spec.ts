import { describe, expect, it } from 'vitest';
import {
  type DirectaParaLista,
  type EleccionParaLista,
  type PedidoParaLista,
  consolidar,
} from './lista.js';

const pedido = (o: Partial<PedidoParaLista> = {}): PedidoParaLista => ({
  id: 'p-1',
  descripcion: 'Cemento',
  detalle: '10 bolsas',
  estado: 'APROBADO',
  fecha: '2031-01-10',
  ...o,
});
const eleccion = (o: Partial<EleccionParaLista> = {}): EleccionParaLista => ({
  seleccionId: 's-1',
  descripcion: 'Grifería baño',
  detalle: 'Monocomando FV',
  estadoCompra: 'POR_COMPRAR',
  via: null,
  fecha: '2031-01-11',
  venta: null,
  ...o,
});
const directa = (o: Partial<DirectaParaLista> = {}): DirectaParaLista => ({
  id: 'e-1',
  descripcion: 'Porcelanato',
  detalle: 'Corralón Sur',
  estado: 'EN_TRANSITO',
  fecha: '2031-01-12',
  ...o,
});

describe('lista de compras de la obra (013, CA-6.1, N-061)', () => {
  it.each([
    ['APROBADO', 'POR_COMPRAR'],
    ['COMPRADO', 'COMPRADO'],
    ['ENTREGADO', 'ENTREGADO'],
  ] as const)('pedido %s → %s', (estado, esperado) => {
    const { items } = consolidar({
      pedidos: [pedido({ estado })],
      elecciones: [],
      directas: [],
    });
    expect(items).toEqual([
      {
        origen: 'PEDIDO',
        id: 'p-1',
        descripcion: 'Cemento',
        detalle: '10 bolsas',
        estado: esperado,
        via: null,
        fecha: '2031-01-10',
        venta: null,
        enlace: { pedidoId: 'p-1' },
      },
    ]);
  });

  it.each(['PEDIDO', 'RECHAZADO'] as const)(
    'pedido %s queda fuera',
    (estado) => {
      expect(
        consolidar({
          pedidos: [pedido({ estado })],
          elecciones: [],
          directas: [],
        }).items,
      ).toEqual([]);
    },
  );

  it.each([
    ['EN_TRANSITO', 'COMPRADO'],
    ['CON_FALTANTES', 'COMPRADO'],
    ['RECIBIDO', 'ENTREGADO'],
  ] as const)('compra directa %s → %s', (estado, esperado) => {
    const { items } = consolidar({
      pedidos: [],
      elecciones: [],
      directas: [directa({ estado })],
    });
    expect(items).toEqual([
      {
        origen: 'COMPRA_DIRECTA',
        id: 'e-1',
        descripcion: 'Porcelanato',
        detalle: 'Corralón Sur',
        estado: esperado,
        via: null,
        fecha: '2031-01-12',
        venta: null,
        enlace: { entregaId: 'e-1' },
      },
    ]);
  });

  it('compra directa cancelada queda fuera', () => {
    expect(
      consolidar({
        pedidos: [],
        elecciones: [],
        directas: [directa({ estado: 'CANCELADA' })],
      }).items,
    ).toEqual([]);
  });

  it.each(['POR_COMPRAR', 'COMPRADO', 'ENTREGADO'] as const)(
    'elección con su estado de compra %s',
    (estadoCompra) => {
      const { items } = consolidar({
        pedidos: [],
        elecciones: [eleccion({ estadoCompra, via: 'ESTUDIO' })],
        directas: [],
      });
      expect(items).toEqual([
        {
          origen: 'ELECCION',
          id: 's-1',
          descripcion: 'Grifería baño',
          detalle: 'Monocomando FV',
          estado: estadoCompra,
          via: 'ESTUDIO',
          fecha: '2031-01-11',
          venta: null,
          enlace: { seleccionId: 's-1' },
        },
      ]);
    },
  );

  it('la venta del catálogo va dentro de su elección', () => {
    const venta = {
      id: 'v-1',
      total: '250000.00',
      estado: 'POR_COBRAR' as const,
    };
    const [item] = consolidar({
      pedidos: [],
      elecciones: [eleccion({ via: 'CATALOGO', venta })],
      directas: [],
    }).items;
    expect(item).toMatchObject({ origen: 'ELECCION', via: 'CATALOGO', venta });
  });

  it('ordena por estado (por comprar, comprado, entregado) y después por fecha, y resume', () => {
    const r = consolidar({
      pedidos: [
        pedido({ id: 'p-ent', estado: 'ENTREGADO', fecha: '2031-01-01' }),
        pedido({ id: 'p-apr', estado: 'APROBADO', fecha: '2031-01-20' }),
        pedido({ id: 'p-fuera', estado: 'RECHAZADO' }),
      ],
      elecciones: [
        eleccion({ seleccionId: 's-pc', fecha: '2031-01-05' }),
        eleccion({
          seleccionId: 's-com',
          estadoCompra: 'COMPRADO',
          via: 'CUENTA_CLIENTE',
          fecha: '2031-01-09',
        }),
      ],
      directas: [
        directa({ id: 'e-rec', estado: 'RECIBIDO', fecha: '2031-01-02' }),
        directa({ id: 'e-tr', estado: 'EN_TRANSITO', fecha: '2031-01-03' }),
        directa({ id: 'e-sin', estado: 'CON_FALTANTES', fecha: null }),
      ],
    });
    expect(r.items.map((i) => i.id)).toEqual([
      's-pc',
      'p-apr',
      'e-tr',
      's-com',
      'e-sin', // sin fecha, al final de su estado
      'p-ent',
      'e-rec',
    ]);
    expect(r.resumen).toEqual({ porComprar: 2, comprado: 3, entregado: 2 });
  });

  it('vacía', () => {
    expect(consolidar({ pedidos: [], elecciones: [], directas: [] })).toEqual({
      items: [],
      resumen: { porComprar: 0, comprado: 0, entregado: 0 },
    });
  });
});
