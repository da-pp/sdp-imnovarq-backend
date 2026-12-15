// Spec 007, T007: reparto de ítems y montos (CA-1.1, CA-1.2, plan §5.4).
import { diferenciasDivision, libreDelItem, unirAlcances } from './reparto.js';
import { montoPorDefecto, repartirMonto } from './montos.js';

describe('Unir y dividir sin perder ni duplicar cantidades (CA-1.1)', () => {
  it('unir suma las cantidades por ítem', () => {
    expect(
      unirAlcances([
        [
          { itemId: 'a', cantidad: '1.5' },
          { itemId: 'b', cantidad: '2' },
        ],
        [{ itemId: 'a', cantidad: '0.25' }],
      ]),
    ).toEqual([
      { itemId: 'a', cantidad: '1.750' },
      { itemId: 'b', cantidad: '2.000' },
    ]);
  });

  it('dividir exacto con 3 decimales cuadra', () => {
    expect(
      diferenciasDivision(
        [{ itemId: 'a', cantidad: '10' }],
        [
          [{ itemId: 'a', cantidad: '3.333' }],
          [{ itemId: 'a', cantidad: '6.667' }],
        ],
      ),
    ).toEqual([]);
  });

  it('faltante, sobrante e ítem ajeno se informan por ítem', () => {
    expect(
      diferenciasDivision(
        [
          { itemId: 'a', cantidad: '10' },
          { itemId: 'b', cantidad: '4' },
        ],
        [
          [
            { itemId: 'a', cantidad: '6' },
            { itemId: 'c', cantidad: '1' },
          ],
          [
            { itemId: 'a', cantidad: '3' },
            { itemId: 'b', cantidad: '5' },
          ],
        ],
      ),
    ).toEqual([
      { itemId: 'a', esperado: '10.000', repartido: '9.000' },
      { itemId: 'b', esperado: '4.000', repartido: '5.000' },
      { itemId: 'c', esperado: '0.000', repartido: '1.000' },
    ]);
  });

  it('una parte con cantidad cero o negativa se rechaza', () => {
    expect(() =>
      diferenciasDivision(
        [{ itemId: 'a', cantidad: '1' }],
        [[{ itemId: 'a', cantidad: '0' }]],
      ),
    ).toThrow(RangeError);
  });

  it('libre del ítem: la suma entre tareas no supera la del ítem', () => {
    expect(libreDelItem('10', ['4', '5.5'])).toBe('0.500');
    expect(libreDelItem('10', ['4', '6.001'])).toBe('-0.001');
  });
});

describe('Monto al contratista (CA-1.2)', () => {
  it('por defecto: Σ centavos(cantidad × costo MO)', () => {
    expect(
      montoPorDefecto([
        { cantidad: '2.5', costoMo: '1000.10' },
        { cantidad: '0.333', costoMo: '10' },
      ]),
    ).toBe('2503.58');
    expect(montoPorDefecto([])).toBeNull();
  });

  it('repartir un monto editado: proporcional y el ajuste en la última', () => {
    expect(repartirMonto('100.00', ['1', '1', '1'])).toEqual([
      '33.33',
      '33.33',
      '33.34',
    ]);
    expect(repartirMonto('1000', ['300', '700'])).toEqual(['300.00', '700.00']);
  });

  it('sin pesos, en partes iguales', () => {
    expect(repartirMonto('10', ['0', '0'])).toEqual(['5.00', '5.00']);
  });
});
