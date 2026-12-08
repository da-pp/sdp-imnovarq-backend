import { percentil } from './login.js';

describe('percentil (rango más cercano)', () => {
  const cien = Array.from({ length: 100 }, (_, i) => i + 1);

  it('p95 de 1..100 es 95', () => {
    expect(percentil(cien, 95)).toBe(95);
  });

  it('no depende del orden', () => {
    expect(percentil([30, 10, 20], 50)).toBe(20);
  });

  it('sin valores da NaN', () => {
    expect(percentil([], 95)).toBeNaN();
  });
});
