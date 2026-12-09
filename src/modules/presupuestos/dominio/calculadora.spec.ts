import { calcular, margenDe, type EntradaCalculo } from './calculadora.js';

// T004 (spec 003): CalculadoraPresupuesto, pura y con decimal exacto.
// RF-6 (subtotales, materiales a cargo del cliente), RF-8 (imprevistos, IVA
// solo con el parámetro, sin honorarios) y RF-9 (costo y margen).
// Convenciones (plan §4): cada renglón se redondea al centavo (mitad hacia
// arriba); el margen es precio − costo y su % es sobre el precio; los
// imprevistos son precio (no costo) y el IVA no es margen.

const item = (
  rubroId: string,
  cantidad: string,
  mo: [string, string],
  mat: [string, string],
  matACargoCliente = false,
) => ({
  rubroId,
  cantidad,
  costoMo: mo[0],
  precioMo: mo[1],
  costoMat: mat[0],
  precioMat: mat[1],
  matACargoCliente,
});

const obra = (
  ambientes: EntradaCalculo['ambientes'],
  extra: Partial<EntradaCalculo> = {},
): EntradaCalculo => ({
  tipo: 'OBRA',
  pctImprevistos: '0',
  iva: null,
  ambientes,
  partidas: [],
  ...extra,
});

describe('CalculadoraPresupuesto', () => {
  describe('ítems de obra (RF-6)', () => {
    it.each([
      // cantidad, MO (costo, precio), materiales (costo, precio), precio, costo
      ['1', ['100', '150'], ['50', '80'], '230.00', '150.00'],
      ['12.5', ['1000', '1500'], ['0', '0'], '18750.00', '12500.00'],
      ['0.333', ['10', '10'], ['0', '0'], '3.33', '3.33'],
      ['0.005', ['1', '1'], ['0', '0'], '0.01', '0.01'], // 0,005 → mitad hacia arriba
      ['3', ['0.10', '0.20'], ['0.10', '0.10'], '0.90', '0.60'], // sin errores de float
    ] as const)(
      'cantidad %s × (MO %j + mat %j) → precio %s, costo %s',
      (cantidad, mo, mat, precio, costo) => {
        const r = calcular(
          obra([{ id: 'a', items: [item('r1', cantidad, [...mo], [...mat])] }]),
        );
        expect(r.items[0]).toMatchObject({ precio, costo });
        expect(r.subtotal).toBe(precio);
        expect(r.costo).toBe(costo);
      },
    );

    it('materiales a cargo del cliente: costo y precio de materiales en cero (CA-6.3)', () => {
      const r = calcular(
        obra([
          {
            id: 'a',
            items: [item('r1', '2', ['100', '150'], ['50', '80'], true)],
          },
        ]),
      );
      expect(r.items[0]).toMatchObject({ precio: '300.00', costo: '200.00' });
    });

    it('subtotales por ambiente y por rubro (CA-6.4)', () => {
      const r = calcular(
        obra([
          {
            id: 'bano',
            items: [
              item('pintura', '10', ['10', '20'], ['0', '0']),
              item('electricidad', '2', ['50', '100'], ['0', '0']),
            ],
          },
          {
            id: 'cocina',
            items: [item('pintura', '5', ['10', '20'], ['0', '0'])],
          },
        ]),
      );
      expect(r.porAmbiente).toEqual([
        {
          id: 'bano',
          precio: '400.00',
          costo: '200.00',
          margen: '200.00',
          margenPct: '50.00',
        },
        {
          id: 'cocina',
          precio: '100.00',
          costo: '50.00',
          margen: '50.00',
          margenPct: '50.00',
        },
      ]);
      expect(r.porRubro).toEqual([
        {
          rubroId: 'pintura',
          precio: '300.00',
          costo: '150.00',
          margen: '150.00',
          margenPct: '50.00',
        },
        {
          rubroId: 'electricidad',
          precio: '200.00',
          costo: '100.00',
          margen: '100.00',
          margenPct: '50.00',
        },
      ]);
      expect(r.subtotal).toBe('500.00');
    });

    it('un presupuesto sin ítems da todo en cero', () => {
      const r = calcular(obra([]));
      expect(r).toMatchObject({
        subtotal: '0.00',
        imprevistos: '0.00',
        iva: null,
        total: '0.00',
        costo: '0.00',
        margen: '0.00',
        margenPct: '0.00',
      });
    });
  });

  describe('renglones de cierre (RF-8)', () => {
    const base = [
      { id: 'a', items: [item('r1', '1', ['600', '1000'], ['0', '0'])] },
    ];

    it.each([
      // % imprevistos, IVA, subtotal, imprevistos, iva, total
      ['0', null, '1000.00', '0.00', null, '1000.00'],
      ['10', null, '1000.00', '100.00', null, '1100.00'],
      ['7.5', null, '1000.00', '75.00', null, '1075.00'],
      ['10', '21', '1000.00', '100.00', '231.00', '1331.00'],
      ['0', '10.5', '1000.00', '0.00', '105.00', '1105.00'],
    ] as const)(
      'imprevistos %s %% e IVA %s → total %s',
      (pct, iva, subtotal, imprevistos, ivaMonto, total) => {
        const r = calcular(
          obra(base, {
            pctImprevistos: pct,
            iva: iva ? { porcentaje: iva } : null,
          }),
        );
        expect(r).toMatchObject({
          subtotal,
          imprevistos,
          iva: ivaMonto,
          total,
        });
      },
    );

    it('sin el parámetro de IVA no hay renglón de IVA (D-004, CA-8.3)', () => {
      expect(calcular(obra(base)).iva).toBeNull();
    });

    it('imprevistos con redondeo al centavo', () => {
      const r = calcular(
        obra(
          [{ id: 'a', items: [item('r1', '1', ['0', '333.33'], ['0', '0'])] }],
          {
            pctImprevistos: '7',
          },
        ),
      );
      // 333.33 × 7 % = 23.3331 → 23.33
      expect(r).toMatchObject({ imprevistos: '23.33', total: '356.66' });
    });

    it('redondea una sola vez: 989,90 × 0,05 % = 0,49495 → 0,49 (no 0,50)', () => {
      const r = calcular(
        obra(
          [
            {
              id: 'a',
              items: [item('r1', '1', ['0', '989.90'], ['0', '0'])],
            },
          ],
          { pctImprevistos: '0.05' },
        ),
      );
      expect(r.imprevistos).toBe('0.49');
    });

    it('no hay renglón de honorarios (CA-8.4)', () => {
      expect(Object.keys(calcular(obra(base)))).not.toContain('honorarios');
    });
  });

  describe('costo y margen (RF-9)', () => {
    it('margen = precio sin IVA − costo; % sobre el precio; imprevistos son precio', () => {
      const r = calcular(
        obra(
          [{ id: 'a', items: [item('r1', '1', ['600', '1000'], ['0', '0'])] }],
          {
            pctImprevistos: '10',
            iva: { porcentaje: '21' },
          },
        ),
      );
      // precio sin IVA 1100, costo 600 → margen 500 (45,45 %)
      expect(r).toMatchObject({
        costo: '600.00',
        margen: '500.00',
        margenPct: '45.45',
        total: '1331.00',
      });
    });

    it.each([
      ['100', '150', '50.00', '33.33'],
      ['100', '100', '0.00', '0.00'],
      ['120', '100', '-20.00', '-20.00'], // margen negativo: se muestra, no se oculta
      ['0', '0', '0.00', '0.00'],
    ])(
      'margen de un ítem del catálogo: costo %s, precio %s → %s (%s %%) (CA-1.3)',
      (costo, precio, margen, pct) => {
        expect(margenDe(costo, precio)).toEqual({ margen, margenPct: pct });
      },
    );
  });

  describe('encargos (RF-7, RF-15)', () => {
    // Ejemplo real del MVP §16.2: se aceptaron Cocina + Traslado e instalación
    // por $5.743.000 y los placares quedaron pendientes. El reparto entre las
    // dos partidas aceptadas es supuesto: el MVP solo da el total.
    const partidas = [
      { id: 'cocina', costo: '3900000', precio: '5243000' },
      { id: 'placares', costo: '2300000', precio: '3100000' },
      { id: 'instalacion', costo: '350000', precio: '500000' },
    ];
    const encargo = (aceptadas?: string[]): EntradaCalculo => ({
      tipo: 'ENCARGO',
      pctImprevistos: '0',
      iva: null,
      ambientes: [],
      partidas,
      partidasIncluidas: aceptadas,
    });

    it('sin selección, el total suma todas las partidas', () => {
      expect(calcular(encargo())).toMatchObject({
        subtotal: '8843000.00',
        total: '8843000.00',
      });
    });

    it('ejemplo real: Cocina + Traslado e instalación = $5.743.000', () => {
      const r = calcular(encargo(['cocina', 'instalacion']));
      expect(r).toMatchObject({
        subtotal: '5743000.00',
        imprevistos: '0.00',
        iva: null,
        total: '5743000.00',
        costo: '4250000.00',
        margen: '1493000.00',
      });
      expect(r.porPartida.map((p) => p.id)).toEqual(['cocina', 'instalacion']);
    });

    it('rechaza una partida seleccionada que no es del presupuesto', () => {
      expect(() => calcular(encargo(['cocina', 'otra']))).toThrow(/otra/);
    });
  });

  it('rechaza montos inválidos en lugar de calcular mal', () => {
    expect(() =>
      calcular(
        obra([{ id: 'a', items: [item('r1', 'uno', ['1', '1'], ['0', '0'])] }]),
      ),
    ).toThrow();
    expect(() =>
      calcular(
        obra([{ id: 'a', items: [item('r1', '-1', ['1', '1'], ['0', '0'])] }]),
      ),
    ).toThrow();
  });
});
