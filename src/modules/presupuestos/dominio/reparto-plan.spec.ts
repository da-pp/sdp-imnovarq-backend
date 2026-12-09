import { repartirPlan, validarPlan } from './calculadora.js';

// T005 (spec 003, RF-10): validación del plan de cuotas y reparto
// proporcional ante una aceptación parcial (CA-10.4), redondeo al centavo con
// el ajuste en la última cuota (plan §9).

const cuotas = (...montos: string[]) =>
  montos.map((monto, i) => ({
    numero: i + 1,
    monto,
    disparadorTipo: i === 0 ? ('AL_ACEPTAR' as const) : ('FECHA' as const),
  }));

describe('validarPlan (CA-10.2, CA-10.3)', () => {
  it('un plan con seña al aceptar que suma el total es válido', () => {
    expect(validarPlan(cuotas('700', '300'), '1000.00')).toEqual([]);
  });

  it('si no suma el total, informa la diferencia', () => {
    expect(validarPlan(cuotas('700', '200'), '1000.00')).toEqual([
      { codigo: 'PLAN_NO_SUMA_TOTAL', suma: '900.00', total: '1000.00' },
    ]);
  });

  it('la cuota 1 tiene que ser la seña, con disparador al aceptar', () => {
    const plan = cuotas('700', '300');
    plan[0].disparadorTipo = 'FECHA';
    expect(validarPlan(plan, '1000')).toEqual([{ codigo: 'SENA_REQUERIDA' }]);
    expect(validarPlan([], '1000')).toEqual([
      { codigo: 'SENA_REQUERIDA' },
      { codigo: 'PLAN_NO_SUMA_TOTAL', suma: '0.00', total: '1000.00' },
    ]);
  });

  it('los números de cuota son 1..n sin huecos', () => {
    const plan = cuotas('500', '500');
    plan[1].numero = 3;
    expect(validarPlan(plan, '1000')).toEqual([
      { codigo: 'CUOTAS_NO_CORRELATIVAS' },
    ]);
  });
});

describe('repartirPlan (CA-10.4)', () => {
  it.each([
    // montos originales, total nuevo, montos esperados
    [['700', '300'], '500', ['350.00', '150.00']],
    [['5000', '3000', '2000'], '5743', ['2871.50', '1722.90', '1148.60']],
    // 1/3 cada una: 33.33 + 33.33 y la última absorbe el centavo
    [['100', '100', '100'], '100', ['33.33', '33.33', '33.34']],
    [['1', '1', '1'], '0.10', ['0.03', '0.03', '0.04']],
    [['8843000', '0'], '5743000', ['5743000.00', '0.00']],
  ])('%j repartido a %s → %j', (montos, total, esperado) => {
    const r = repartirPlan(cuotas(...montos), total);
    expect(r.map((c) => c.monto)).toEqual(esperado);
  });

  it('la suma siempre da exactamente el total nuevo', () => {
    for (const total of ['0.01', '1', '999.99', '5743000', '123456789.01']) {
      const r = repartirPlan(cuotas('333.33', '333.33', '333.34', '1'), total);
      const suma = r.reduce((s, c) => s + Math.round(Number(c.monto) * 100), 0);
      expect(suma).toBe(Math.round(Number(total) * 100));
    }
  });

  it('conserva número y disparador de cada cuota', () => {
    const r = repartirPlan(cuotas('700', '300'), '500');
    expect(r).toEqual([
      { numero: 1, monto: '350.00', disparadorTipo: 'AL_ACEPTAR' },
      { numero: 2, monto: '150.00', disparadorTipo: 'FECHA' },
    ]);
  });

  it('nunca deja una cuota negativa por el ajuste de la última', () => {
    // 0,005 cada una redondea a 0,01: las tres primeras ya suman 0,03 > 0,02.
    const r = repartirPlan(cuotas('1', '1', '1', '1'), '0.02');
    expect(r.every((c) => Number(c.monto) >= 0)).toBe(true);
    expect(r.reduce((s, c) => s + Math.round(Number(c.monto) * 100), 0)).toBe(
      2,
    );
  });

  it('un plan original en cero no se puede repartir', () => {
    expect(() => repartirPlan(cuotas('0', '0'), '100')).toThrow();
  });
});
