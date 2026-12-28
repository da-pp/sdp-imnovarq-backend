import { describe, expect, it } from 'vitest';
import { aLiquidar, imputar, resumen } from './saldo.js';

type Entrada = Parameters<typeof resumen>[0];
type Mov = Entrada['movimientos'][number];
type Gasto = Entrada['gastos'][number];

const mov = (
  tipo: Mov['tipo'],
  estado: Mov['estado'],
  monto: string | null,
): Mov => ({ tipo, estado, monto });
const gasto = (monto: string, estado: Gasto['estado']): Gasto => ({
  monto,
  estado,
});
const vacio: Entrada = { movimientos: [], gastos: [], solicitudes: [] };

describe('resumen de la cuenta (H5: créditos validados − devoluciones − gastos computables)', () => {
  it.each([
    {
      caso: 'cuenta nueva: todo en cero',
      e: vacio,
      acreditado: '0.00',
      devuelto: '0.00',
      gastado: '0.00',
      saldo: '0.00',
      sentido: 'CERO',
    },
    {
      caso: 'solo cuentan los pagos y depósitos VALIDADOS (CA-4.3, CA-5.1)',
      e: {
        ...vacio,
        movimientos: [
          mov('PAGO_SALDO', 'VALIDADO', '1000'),
          mov('DEPOSITO', 'VALIDADO', '500.50'),
          mov('PAGO_SALDO', 'SUBIDO', null),
          mov('DEPOSITO', 'RECHAZADO', null),
        ],
      },
      acreditado: '1500.50',
      devuelto: '0.00',
      gastado: '0.00',
      saldo: '1500.50',
      sentido: 'A_FAVOR',
    },
    {
      caso: 'los gastos CARGADO, ACEPTADO y PAGADO descuentan; pendientes y rechazados no (CA-2.3, CA-2.5)',
      e: {
        ...vacio,
        gastos: [
          gasto('100', 'CARGADO'),
          gasto('200', 'ACEPTADO'),
          gasto('300', 'PAGADO'),
          gasto('5000', 'PENDIENTE_ACEPTACION'),
          gasto('7000', 'RECHAZADO'),
        ],
      },
      acreditado: '0.00',
      devuelto: '0.00',
      gastado: '600.00',
      saldo: '-600.00',
      sentido: 'EN_CONTRA',
    },
    {
      caso: 'la devolución resta del saldo a favor (H8)',
      e: {
        ...vacio,
        movimientos: [
          mov('DEPOSITO', 'VALIDADO', '1000'),
          mov('DEVOLUCION', 'VALIDADO', '400'),
        ],
        gastos: [gasto('600', 'PAGADO')],
      },
      acreditado: '1000.00',
      devuelto: '400.00',
      gastado: '600.00',
      saldo: '0.00',
      sentido: 'CERO',
    },
    {
      caso: 'decimal exacto: 0.10 + 0.20 = 0.30 (sin float)',
      e: {
        ...vacio,
        movimientos: [
          mov('PAGO_SALDO', 'VALIDADO', '0.10'),
          mov('PAGO_SALDO', 'VALIDADO', '0.20'),
        ],
        gastos: [gasto('0.30', 'CARGADO')],
      },
      acreditado: '0.30',
      devuelto: '0.00',
      gastado: '0.30',
      saldo: '0.00',
      sentido: 'CERO',
    },
  ])('$caso', (c) => {
    const r = resumen(c.e);
    expect(r.acreditado).toBe(c.acreditado);
    expect(r.devuelto).toBe(c.devuelto);
    expect(r.gastado).toBe(c.gastado);
    expect(r.saldo).toBe(c.saldo);
    expect(r.sentido).toBe(c.sentido);
  });

  it('acepta Decimal de Prisma (cualquier cosa con toString)', () => {
    const d = (v: string) => ({ toString: () => v });
    const r = resumen({
      movimientos: [{ tipo: 'DEPOSITO', estado: 'VALIDADO', monto: d('10') }],
      gastos: [{ estado: 'CARGADO', monto: d('2.5') }],
      solicitudes: [],
    });
    expect(r.saldo).toBe('7.50');
  });

  it('cuenta lo pendiente: gastos por aceptar, solicitudes por aprobar y comprobantes por validar', () => {
    const r = resumen({
      movimientos: [
        mov('PAGO_SALDO', 'SUBIDO', null),
        mov('DEPOSITO', 'SUBIDO', null),
        mov('PAGO_SALDO', 'VALIDADO', '10'),
      ],
      gastos: [
        gasto('1', 'PENDIENTE_ACEPTACION'),
        gasto('1', 'ACEPTADO'),
        gasto('1', 'RECHAZADO'),
      ],
      solicitudes: [
        { estado: 'POR_APROBAR' },
        { estado: 'POR_APROBAR' },
        { estado: 'POR_APROBAR' },
        { estado: 'APROBADA' },
        { estado: 'RECHAZADA' },
      ],
    });
    expect(r.porAceptar).toBe(1);
    expect(r.porAprobar).toBe(3);
    expect(r.porValidar).toBe(2);
  });

  it('regla 3: cada cuenta es de una moneda; el resumen no mezcla (una cuenta, un resumen)', () => {
    const ars = resumen({
      ...vacio,
      gastos: [gasto('1000', 'CARGADO')],
    });
    const usd = resumen({
      ...vacio,
      movimientos: [mov('PAGO_SALDO', 'VALIDADO', '50')],
    });
    expect(ars.saldo).toBe('-1000.00');
    expect(usd.saldo).toBe('50.00');
  });
});

describe('imputar (H4, H5: de más viejo a más nuevo, mientras alcancen los créditos)', () => {
  const g = (
    id: string,
    monto: string,
    estado:
      'CARGADO' | 'ACEPTADO' | 'PAGADO' | 'PENDIENTE_ACEPTACION' | 'RECHAZADO',
    minuto: number | null,
  ) => ({
    id,
    monto,
    estado,
    computableEn:
      minuto === null ? null : new Date(Date.UTC(2031, 2, 1, 12, minuto)),
  });

  const tres = [
    g('a', '100', 'CARGADO', 1),
    g('b', '200', 'ACEPTADO', 2),
    g('c', '300', 'CARGADO', 3),
  ];

  it.each([
    { caso: 'sin créditos no paga nada', creditos: '0', ids: [] },
    {
      caso: 'pago parcial: cubre el más viejo y deja el resto',
      creditos: '250',
      ids: ['a'],
    },
    {
      caso: 'pago exacto: cubre los dos primeros',
      creditos: '300',
      ids: ['a', 'b'],
    },
    { caso: 'pago exacto del total', creditos: '600', ids: ['a', 'b', 'c'] },
    {
      caso: 'pago de más: cubre todo y el excedente queda a favor',
      creditos: '1000',
      ids: ['a', 'b', 'c'],
    },
    {
      caso: 'un centavo menos que el total deja el último sin pagar',
      creditos: '599.99',
      ids: ['a', 'b'],
    },
  ])('$caso', ({ creditos, ids }) => {
    expect(imputar(creditos, tres)).toEqual(ids);
  });

  it('decimal exacto: créditos 0.30 cubren gastos de 0.10 y 0.20', () => {
    expect(
      imputar('0.30', [
        g('x', '0.10', 'CARGADO', 1),
        g('y', '0.20', 'CARGADO', 2),
      ]),
    ).toEqual(['x', 'y']);
  });

  it('no saltea: si el siguiente no entra, se corta aunque entre uno posterior', () => {
    const gastos = [
      g('a', '100', 'CARGADO', 1),
      g('b', '500', 'CARGADO', 2),
      g('c', '10', 'CARGADO', 3),
    ];
    expect(imputar('150', gastos)).toEqual(['a']);
  });

  it('ordena por computableEn y desempata por id, no por el orden de entrada', () => {
    const desordenados = [
      g('c', '300', 'CARGADO', 3),
      g('b2', '50', 'CARGADO', 2),
      g('a', '100', 'CARGADO', 1),
      g('b1', '50', 'ACEPTADO', 2),
    ];
    expect(imputar('200', desordenados)).toEqual(['a', 'b1', 'b2']);
  });

  it('los ya PAGADOS consumen créditos y no se devuelven', () => {
    const gastos = [
      g('a', '100', 'PAGADO', 1),
      g('b', '200', 'CARGADO', 2),
      g('c', '300', 'CARGADO', 3),
    ];
    expect(imputar('300', gastos)).toEqual(['b']);
    expect(imputar('100', gastos)).toEqual([]);
  });

  it('pendientes de aceptación y rechazados no se imputan (no suman al saldo)', () => {
    const gastos = [
      g('p', '10', 'PENDIENTE_ACEPTACION', null),
      g('r', '10', 'RECHAZADO', null),
      g('a', '100', 'CARGADO', 1),
    ];
    expect(imputar('1000', gastos)).toEqual(['a']);
  });

  it('créditos negativos (más devuelto que acreditado) no pagan nada', () => {
    expect(imputar('-50', tres)).toEqual([]);
  });

  it('monotonía: más créditos nunca pagan menos gastos (H5)', () => {
    const gastos = [
      g('a', '10.10', 'CARGADO', 1),
      g('b', '0.20', 'ACEPTADO', 2),
      g('c', '99.70', 'CARGADO', 3),
      g('d', '0.01', 'CARGADO', 4),
    ];
    let previos: string[] = [];
    for (let centavos = 0; centavos <= 12_000; centavos += 37) {
      const creditos = (centavos / 100).toFixed(2);
      const ids = imputar(creditos, gastos);
      expect(ids.slice(0, previos.length)).toEqual(previos);
      previos = ids;
    }
    expect(previos).toEqual(['a', 'b', 'c', 'd']);
  });

  it('imputar sobre lo ya imputado no agrega nada (idempotente)', () => {
    const pagados = imputar('300', tres);
    const despues = tres.map((x) =>
      pagados.includes(x.id) ? { ...x, estado: 'PAGADO' as const } : x,
    );
    expect(imputar('300', despues)).toEqual([]);
  });
});

describe('aLiquidar (CA-7.2: positivo, el cliente paga; negativo, el estudio devuelve)', () => {
  it.each([
    ['-1500.50', '1500.50'],
    ['2000', '-2000.00'],
    ['0', '0.00'],
    ['0.00', '0.00'],
    ['-0.01', '0.01'],
  ])('saldo %s → %s', (saldo, a) => {
    expect(aLiquidar(saldo)).toBe(a);
  });
});
