import { describe, expect, it } from 'vitest';
import { dentroDelReglamento, franjasDelDia } from './franjas.js';

// 2031-03-10 es lunes; 2031-03-15, sábado.
const horarios = [
  {
    dias: ['LUN', 'MAR', 'MIE', 'JUE', 'VIE'] as const,
    desde: '08:00',
    hasta: '12:00',
  },
  {
    dias: ['LUN', 'MAR', 'MIE', 'JUE', 'VIE'] as const,
    desde: '12:00',
    hasta: '17:00',
  },
  { dias: ['SAB'] as const, desde: '09:00', hasta: '13:00' },
];

describe('franja de entrega contra los horarios permitidos (009 CA-6.3)', () => {
  it('sin horarios cargados no restringe', () => {
    expect(dentroDelReglamento('2031-03-10', '06:00', '23:00', null)).toBe(
      true,
    );
    expect(dentroDelReglamento('2031-03-10', '06:00', '23:00', [])).toBe(true);
  });
  it('dentro de una ventana del día', () => {
    expect(dentroDelReglamento('2031-03-10', '09:00', '11:00', horarios)).toBe(
      true,
    );
  });
  it('bordes incluidos', () => {
    expect(dentroDelReglamento('2031-03-10', '08:00', '12:00', horarios)).toBe(
      true,
    );
    expect(dentroDelReglamento('2031-03-15', '09:00', '13:00', horarios)).toBe(
      true,
    );
  });
  it('ventanas contiguas se unen', () => {
    expect(dentroDelReglamento('2031-03-10', '11:00', '13:00', horarios)).toBe(
      true,
    );
  });
  it('fuera de horario o de día', () => {
    expect(dentroDelReglamento('2031-03-10', '07:00', '09:00', horarios)).toBe(
      false,
    );
    expect(dentroDelReglamento('2031-03-15', '12:00', '14:00', horarios)).toBe(
      false,
    );
    expect(dentroDelReglamento('2031-03-16', '09:00', '10:00', horarios)).toBe(
      false,
    );
  });
  it('franjas del día, unidas, para el aviso', () => {
    expect(franjasDelDia('2031-03-10', horarios)).toEqual([
      { desde: '08:00', hasta: '17:00' },
    ]);
    expect(franjasDelDia('2031-03-16', horarios)).toEqual([]);
  });
});
