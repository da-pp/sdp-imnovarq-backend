import { describe, expect, it } from 'vitest';
import {
  proponer,
  repartir,
  validar,
  type AnticipoParaDescuento,
  type TareaParaPago,
} from './descuentos.js';

const t = (
  id: string,
  obraId: string,
  monto: string,
  aprobadaEn = '2027-01-01',
): TareaParaPago => ({ id, obraId, monto, aprobadaEn });

const a = (
  id: string,
  obraId: string,
  tareaId: string | null,
  saldo: string,
  fecha = '2027-01-01',
): AnticipoParaDescuento => ({ id, obraId, tareaId, saldo, fecha });

describe('proponer descuentos (CA-9.2)', () => {
  it('sin anticipos: nada', () => {
    expect(proponer([], [t('t1', 'o1', '1000.00')])).toEqual([]);
  });

  it('primero los de las tareas elegidas, después los de sus obras, después el resto', () => {
    const tareas = [t('t1', 'o1', '1000.00')];
    const anticipos = [
      a('resto', 'o9', null, '100.00', '2026-01-01'),
      a('obra', 'o1', null, '100.00', '2026-06-01'),
      a('tarea', 'o1', 't1', '100.00', '2026-12-01'),
    ];
    expect(proponer(anticipos, tareas)).toEqual([
      { anticipoId: 'tarea', monto: '100.00' },
      { anticipoId: 'obra', monto: '100.00' },
      { anticipoId: 'resto', monto: '100.00' },
    ]);
  });

  it('dentro de cada grupo, del más viejo al más nuevo', () => {
    expect(
      proponer(
        [
          a('nuevo', 'o9', null, '10.00', '2026-12-01'),
          a('viejo', 'o9', null, '10.00', '2026-01-01'),
        ],
        [t('t1', 'o1', '100.00')],
      ).map((d) => d.anticipoId),
    ).toEqual(['viejo', 'nuevo']);
  });

  it('se corta en el total de las tareas (el último, parcial)', () => {
    expect(
      proponer(
        [
          a('a1', 'o1', 't1', '600.00', '2026-01-01'),
          a('a2', 'o1', null, '600.50', '2026-02-01'),
          a('a3', 'o9', null, '50.00', '2026-03-01'),
        ],
        [t('t1', 'o1', '700.25'), t('t2', 'o1', '300.00')],
      ),
    ).toEqual([
      { anticipoId: 'a1', monto: '600.00' },
      { anticipoId: 'a2', monto: '400.25' },
    ]);
  });

  it('ignora anticipos sin saldo', () => {
    expect(
      proponer([a('a1', 'o1', 't1', '0.00')], [t('t1', 'o1', '100.00')]),
    ).toEqual([]);
  });

  it('decimal exacto: 0.10 + 0.20 descuentan 0.30 justos', () => {
    expect(
      proponer(
        [
          a('a1', 'o1', null, '0.10', '2026-01-01'),
          a('a2', 'o1', null, '0.20', '2026-01-02'),
        ],
        [t('t1', 'o1', '0.30')],
      ),
    ).toEqual([
      { anticipoId: 'a1', monto: '0.10' },
      { anticipoId: 'a2', monto: '0.20' },
    ]);
  });
});

describe('validar descuentos (CA-9.2, CA-8.2)', () => {
  const anticipos = [
    a('a1', 'o1', null, '500.00'),
    a('a2', 'o1', null, '300.00'),
  ];

  it.each([
    ['sin descuentos', [], '1000.00', { ok: true }],
    [
      'dentro del saldo y del total',
      [
        { anticipoId: 'a1', monto: '500.00' },
        { anticipoId: 'a2', monto: '300.00' },
      ],
      '800.00',
      { ok: true },
    ],
    [
      'excede el saldo',
      [{ anticipoId: 'a2', monto: '300.01' }],
      '1000.00',
      { ok: false, anticipoId: 'a2', motivo: 'EXCEDE_SALDO' },
    ],
    [
      'repetido que suma más que el saldo',
      [
        { anticipoId: 'a2', monto: '200.00' },
        { anticipoId: 'a2', monto: '200.00' },
      ],
      '1000.00',
      { ok: false, anticipoId: 'a2', motivo: 'EXCEDE_SALDO' },
    ],
    [
      'la suma excede el total',
      [
        { anticipoId: 'a1', monto: '500.00' },
        { anticipoId: 'a2', monto: '100.00' },
      ],
      '599.99',
      { ok: false, anticipoId: 'a2', motivo: 'EXCEDE_TOTAL' },
    ],
    [
      'anticipo que no es del contratista',
      [{ anticipoId: 'otro', monto: '1.00' }],
      '1000.00',
      { ok: false, anticipoId: 'otro', motivo: 'DE_OTRO_CONTRATISTA' },
    ],
    [
      'monto cero',
      [{ anticipoId: 'a1', monto: '0.00' }],
      '1000.00',
      { ok: false, anticipoId: 'a1', motivo: 'MONTO_INVALIDO' },
    ],
    [
      'monto negativo',
      [{ anticipoId: 'a1', monto: '-1.00' }],
      '1000.00',
      { ok: false, anticipoId: 'a1', motivo: 'MONTO_INVALIDO' },
    ],
  ] as const)('%s', (_n, descuentos, total, esperado) => {
    expect(validar(descuentos, anticipos, total)).toEqual(esperado);
  });

  it('lo que propone siempre valida', () => {
    const tareas = [t('t1', 'o1', '650.00')];
    expect(validar(proponer(anticipos, tareas), anticipos, '650.00')).toEqual({
      ok: true,
    });
  });
});

describe('repartir el descuento por tarea (H18, CA-10.1)', () => {
  it('sin descuentos: nada', () => {
    expect(repartir([t('t1', 'o1', '100.00')], [], [])).toEqual([]);
  });

  it('primero a su tarea, después a su obra, después al resto, por orden de aprobación', () => {
    const tareas = [
      t('resto', 'o2', '100.00', '2027-01-01'),
      t('obra-nueva', 'o1', '100.00', '2027-01-03'),
      t('obra-vieja', 'o1', '100.00', '2027-01-02'),
      t('propia', 'o1', '100.00', '2027-01-05'),
    ];
    expect(
      repartir(
        tareas,
        [{ anticipoId: 'a1', monto: '350.00' }],
        [a('a1', 'o1', 'propia', '400.00')],
      ),
    ).toEqual([
      { anticipoId: 'a1', tareaId: 'propia', monto: '100.00' },
      { anticipoId: 'a1', tareaId: 'obra-vieja', monto: '100.00' },
      { anticipoId: 'a1', tareaId: 'obra-nueva', monto: '100.00' },
      { anticipoId: 'a1', tareaId: 'resto', monto: '50.00' },
    ]);
  });

  it('los anticipos de una tarea se aplican antes que los generales', () => {
    const tareas = [t('t1', 'o1', '100.00'), t('t2', 'o2', '100.00')];
    expect(
      repartir(
        tareas,
        [
          { anticipoId: 'general', monto: '100.00' },
          { anticipoId: 'de-t2', monto: '100.00' },
        ],
        [a('general', 'o9', null, '100.00'), a('de-t2', 'o2', 't2', '100.00')],
      ),
    ).toEqual([
      { anticipoId: 'de-t2', tareaId: 't2', monto: '100.00' },
      { anticipoId: 'general', tareaId: 't1', monto: '100.00' },
    ]);
  });

  it('la suma por tarea nunca supera su monto y la del anticipo es su descuento', () => {
    const tareas = [t('t1', 'o1', '33.33'), t('t2', 'o1', '66.67')];
    const r = repartir(
      tareas,
      [
        { anticipoId: 'a1', monto: '50.00' },
        { anticipoId: 'a2', monto: '50.00' },
      ],
      [a('a1', 'o1', 't1', '50.00'), a('a2', 'o1', null, '50.00')],
    );
    expect(r).toEqual([
      { anticipoId: 'a1', tareaId: 't1', monto: '33.33' },
      { anticipoId: 'a1', tareaId: 't2', monto: '16.67' },
      { anticipoId: 'a2', tareaId: 't2', monto: '50.00' },
    ]);
  });

  it('descuentos que superan el total: error (se valida antes)', () => {
    expect(() =>
      repartir(
        [t('t1', 'o1', '10.00')],
        [{ anticipoId: 'a1', monto: '10.01' }],
        [a('a1', 'o1', null, '20.00')],
      ),
    ).toThrow();
  });
});
