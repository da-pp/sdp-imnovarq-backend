// Spec 007, T006: % de avance y ejecutado (CA-11.1, CA-11.3, CA-11.4).
import { avancePct, ejecutado, pesoDe, type ItemDeTarea } from './avance.js';

const item = (
  cantidad: string,
  precioMo: string,
  precioMat = '0',
  mat = false,
): ItemDeTarea => ({
  cantidad,
  precioMo,
  precioMat,
  costoMo: '1',
  costoMat: '1',
  matACargoCliente: mat,
});

describe('Avance ponderado por precio al cliente (CA-11.1)', () => {
  it('pondera por el precio de los ítems de cada tarea', () => {
    const tareas = [
      { estado: 'APROBADA' as const, items: [item('10', '100')] }, // 1000
      { estado: 'EN_CURSO' as const, items: [item('30', '100')] }, // 3000
    ];
    expect(avancePct(tareas)).toBe('25.00');
  });

  it('un ítem repartido entre tareas pesa por la cantidad de cada una', () => {
    const tareas = [
      { estado: 'PAGADA' as const, items: [item('2.5', '100')] },
      { estado: 'ASIGNADA' as const, items: [item('7.5', '100')] },
    ];
    expect(avancePct(tareas)).toBe('25.00');
  });

  it('material a cargo del cliente: solo la mano de obra', () => {
    expect(
      pesoDe({ estado: 'APROBADA', items: [item('1', '100', '900', true)] }),
    ).toEqual(pesoDe({ estado: 'APROBADA', items: [item('1', '100')] }));
    expect(
      avancePct([
        { estado: 'APROBADA', items: [item('1', '100', '900', true)] },
        { estado: 'EN_CURSO', items: [item('1', '100', '200')] },
      ]),
    ).toBe('25.00');
  });

  it('encargos: pesan por el precio de su partida (CA-11.3)', () => {
    expect(
      avancePct([
        { estado: 'APROBADA', items: [], precioPartida: '1500.00' },
        { estado: 'ACEPTADA', items: [], precioPartida: '500.00' },
      ]),
    ).toBe('75.00');
  });

  it('las canceladas siguen en el denominador; sin peso → null', () => {
    expect(
      avancePct([
        { estado: 'APROBADA', items: [item('1', '100')] },
        { estado: 'CANCELADA', items: [item('9', '100')] },
      ]),
    ).toBe('10.00');
    expect(avancePct([])).toBeNull();
    expect(avancePct([{ estado: 'APROBADA', items: [] }])).toBeNull();
  });

  it('redondea a dos decimales', () => {
    expect(
      avancePct([
        { estado: 'APROBADA', items: [item('1', '100')] },
        { estado: 'EN_CURSO', items: [item('2', '100')] },
      ]),
    ).toBe('33.33');
  });
});

describe('Ejecutado en la base del total (CA-11.4)', () => {
  it('fracción del total con imprevistos e IVA, al centavo', () => {
    const tareas = [
      { estado: 'APROBADA' as const, items: [item('1', '100')] },
      { estado: 'EN_CURSO' as const, items: [item('2', '100')] },
    ];
    expect(ejecutado(tareas, '1210.00')).toBe('403.33');
  });

  it('todo aprobado = el total; sin peso = 0', () => {
    expect(
      ejecutado([{ estado: 'APROBADA', items: [item('3', '7')] }], '99.99'),
    ).toBe('99.99');
    expect(ejecutado([], '1000.00')).toBe('0.00');
  });
});
