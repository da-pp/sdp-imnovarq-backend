import { describe, expect, it } from 'vitest';
import {
  CABECERA_CSV,
  celda,
  type MovimientoCsv,
  numeroAr,
  rendicionCsv,
} from './csv.js';
import { resumen } from './saldo.js';

const filas = (csv: string) => csv.slice(1).split('\r\n').slice(0, -1);

const movimientos: MovimientoCsv[] = [
  {
    tipo: 'GASTO',
    fecha: '2031-03-05',
    orden: '2031-03-05T15:00:00.000Z',
    concepto: 'Tornillos; tarugos',
    proveedor: 'Ferretería "El Clavo"',
    estado: 'APROBADO',
    motivo: null,
    monto: '1500.50',
    cargadoPor: 'Dana Díaz',
    reintegro: null,
  },
  {
    tipo: 'ASIGNACION',
    fecha: '2031-03-01',
    orden: '2031-03-01T12:00:00.000Z',
    concepto: null,
    proveedor: null,
    estado: null,
    motivo: null,
    monto: '10000',
    cargadoPor: 'Ana Adm',
    reintegro: null,
  },
  {
    tipo: 'GASTO',
    fecha: '2031-03-05',
    orden: '2031-03-05T16:00:00.000Z',
    concepto: '=SUMA(A1:A9)',
    proveedor: '-cmd',
    estado: 'RECHAZADO',
    motivo: 'Sin\nticket',
    monto: '200',
    cargadoPor: 'Dana Díaz',
    reintegro: null,
  },
  {
    tipo: 'AMPLIACION',
    fecha: '2031-03-02',
    orden: '2031-03-02T12:00:00.000Z',
    concepto: 'Refuerzo',
    proveedor: null,
    estado: null,
    motivo: null,
    monto: '2000',
    cargadoPor: 'Ana Adm',
    reintegro: null,
  },
];

const r = resumen({
  inicial: '10000',
  ampliaciones: ['2000'],
  reintegros: [],
  gastos: [
    { monto: '1500.50', estado: 'APROBADO' },
    { monto: '200', estado: 'RECHAZADO' },
  ],
});

describe('CSV de la rendición (CA-5.1, H16)', () => {
  const csv = rendicionCsv(movimientos, r);

  it('empieza con BOM, separa con ; y termina las filas con CRLF', () => {
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(filas(csv)[0]).toBe(CABECERA_CSV.join(';'));
    expect(CABECERA_CSV.join(';')).toBe(
      'Fecha;Movimiento;Concepto;Proveedor;Estado;Motivo;Monto;Efecto en el saldo;Saldo acumulado;Cargado por;Reintegro',
    );
  });

  it('ordena por fecha y creación, con efecto y saldo acumulado en coma decimal', () => {
    const [, asig, ampl, g1, g2] = filas(csv);
    expect(asig).toBe(
      '01/03/2031;Asignación;;;;;10000,00;10000,00;10000,00;Ana Adm;',
    );
    expect(ampl).toBe(
      '02/03/2031;Ampliación;Refuerzo;;;;2000,00;2000,00;12000,00;Ana Adm;',
    );
    expect(g1).toBe(
      '05/03/2031;Gasto;"Tornillos; tarugos";"Ferretería ""El Clavo""";Aprobado;;1500,50;-1500,50;10499,50;Dana Díaz;',
    );
    expect(g2).toBe(
      `05/03/2031;Gasto;'=SUMA(A1:A9);'-cmd;Rechazado;"Sin\nticket";200,00;-200,00;10299,50;Dana Díaz;`,
    );
  });

  it('cierra con los totales y una última fila Saldo igual al resumen', () => {
    const f = filas(csv);
    expect(f.slice(5)).toEqual([
      ';Asignado;;;;;12000,00;;;;',
      ';Total gastado;;;Cargado;;0,00;;;;',
      ';Total gastado;;;Aprobado;;1500,50;;;;',
      ';Total gastado;;;Rechazado;;200,00;;;;',
      ';Total gastado;;;Reintegrado;;0,00;;;;',
      ';Total reintegrado;;;;;0,00;;;;',
      ';Saldo;;;;;10299,50;;10299,50;;',
    ]);
    expect(r.saldo).toBe('10299.50');
  });

  it('el reintegro suma y lleva su id', () => {
    const csv2 = rendicionCsv(
      [
        {
          tipo: 'REINTEGRO',
          fecha: '2031-03-09',
          orden: '2031-03-09T12:00:00.000Z',
          concepto: 'Gastos: Tornillos',
          proveedor: null,
          estado: null,
          motivo: null,
          monto: '1500.5',
          cargadoPor: 'Ana Adm',
          reintegro: 'r-1',
        },
      ],
      r,
    );
    expect(filas(csv2)[1]).toBe(
      '09/03/2031;Reintegro;Gastos: Tornillos;;;;1500,50;1500,50;1500,50;Ana Adm;r-1',
    );
  });
});

describe('celdas', () => {
  it.each([
    ['simple', 'simple'],
    ['', ''],
    [null, ''],
    ['con;punto y coma', '"con;punto y coma"'],
    ['con "comillas"', '"con ""comillas"""'],
    ['línea\r\notra', '"línea\r\notra"'],
    ['=1+1', "'=1+1"],
    ['+54 11', "'+54 11"],
    ['-2', "'-2"],
    ['@SUMA', "'@SUMA"],
    ['\tTab', "'\tTab"],
    ['\rRetorno', `"'\rRetorno"`],
  ])('%j → %j', (v, esperado) => {
    expect(celda(v)).toBe(esperado);
  });

  it.each([
    ['1234.5', '1234,50'],
    ['-0.1', '-0,10'],
    ['1000000', '1000000,00'],
  ])('número %s → %s (coma decimal, sin separador de miles)', (v, esperado) => {
    expect(numeroAr(v)).toBe(esperado);
  });
});
