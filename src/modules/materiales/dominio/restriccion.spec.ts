import { describe, expect, it } from 'vitest';
import {
  fechaVigente,
  primerDiaDeTrabajo,
  type TareaConPedidos,
} from './restriccion.js';

const tarea = (
  pedidos: TareaConPedidos['pedidos'],
  estado: TareaConPedidos['estado'] = 'ACEPTADA',
): TareaConPedidos => ({ tareaId: 't1', estado, pedidos });

describe('fecha vigente de la entrega de un pedido', () => {
  it('sin entregas: ninguna', () => {
    expect(fechaVigente([])).toBeNull();
  });
  it('recibida: la fecha real de recepción', () => {
    expect(
      fechaVigente([
        {
          estado: 'RECIBIDO',
          fecha: '2031-03-10',
          recibidaDia: '2031-03-08',
          faltante: false,
        },
      ]),
    ).toBe('2031-03-08');
  });
  it('en tránsito: la programada; la reposición sin fecha no cuenta', () => {
    expect(
      fechaVigente([
        {
          estado: 'CON_FALTANTES',
          fecha: '2031-03-05',
          recibidaDia: '2031-03-05',
          faltante: true,
        },
        {
          estado: 'EN_TRANSITO',
          fecha: '2031-03-12',
          recibidaDia: null,
          faltante: false,
        },
      ]),
    ).toBe('2031-03-12');
    expect(
      fechaVigente([
        {
          estado: 'CON_FALTANTES',
          fecha: '2031-03-05',
          recibidaDia: '2031-03-05',
          faltante: true,
        },
        {
          estado: 'EN_TRANSITO',
          fecha: null,
          recibidaDia: null,
          faltante: false,
        },
      ]),
    ).toBeNull();
  });
  it('cancelada no cuenta', () => {
    expect(
      fechaVigente([
        {
          estado: 'CANCELADA',
          fecha: '2031-03-20',
          recibidaDia: null,
          faltante: false,
        },
      ]),
    ).toBeNull();
  });
});

describe('restricción "no antes de" por atraso de entrega (009 CA-5.1)', () => {
  const entregaEl = (fecha: string) => [
    {
      estado: 'EN_TRANSITO' as const,
      fecha,
      recibidaDia: null,
      faltante: false,
    },
  ];

  it('entrega igual o anterior a la necesidad: sin restricción', () => {
    const r = primerDiaDeTrabajo([
      tarea([
        {
          estado: 'COMPRADO',
          fechaNecesaria: '2031-03-10',
          entregas: entregaEl('2031-03-10'),
        },
        {
          estado: 'COMPRADO',
          fechaNecesaria: '2031-03-10',
          entregas: entregaEl('2031-03-08'),
        },
      ]),
    ]);
    expect(r.size).toBe(0);
  });

  it('posterior: desde el día siguiente a la entrega', () => {
    const r = primerDiaDeTrabajo([
      tarea([
        {
          estado: 'COMPRADO',
          fechaNecesaria: '2031-03-10',
          entregas: entregaEl('2031-03-14'),
        },
      ]),
    ]);
    expect(r.get('t1')).toBe('2031-03-15');
  });

  it('con varias, se queda con la mayor', () => {
    const r = primerDiaDeTrabajo([
      tarea([
        {
          estado: 'COMPRADO',
          fechaNecesaria: '2031-03-10',
          entregas: entregaEl('2031-03-12'),
        },
        {
          estado: 'COMPRADO',
          fechaNecesaria: '2031-03-10',
          entregas: entregaEl('2031-03-20'),
        },
      ]),
    ]);
    expect(r.get('t1')).toBe('2031-03-21');
  });

  it('rechazados no cuentan', () => {
    const r = primerDiaDeTrabajo([
      tarea([
        {
          estado: 'RECHAZADO',
          fechaNecesaria: '2031-03-10',
          entregas: entregaEl('2031-03-20'),
        },
      ]),
    ]);
    expect(r.size).toBe(0);
  });

  it.each(['EN_CURSO', 'EN_REVISION', 'APROBADA'] as const)(
    'tarea %s: no se mueve',
    (estado) => {
      const r = primerDiaDeTrabajo([
        tarea(
          [
            {
              estado: 'COMPRADO',
              fechaNecesaria: '2031-03-10',
              entregas: entregaEl('2031-03-20'),
            },
          ],
          estado,
        ),
      ]);
      expect(r.size).toBe(0);
    },
  );

  it('recibida antes de lo programado: usa la fecha real', () => {
    const r = primerDiaDeTrabajo([
      tarea([
        {
          estado: 'ENTREGADO',
          fechaNecesaria: '2031-03-10',
          entregas: [
            {
              estado: 'RECIBIDO',
              fecha: '2031-03-20',
              recibidaDia: '2031-03-11',
              faltante: false,
            },
          ],
        },
      ]),
    ]);
    expect(r.get('t1')).toBe('2031-03-12');
  });
});
