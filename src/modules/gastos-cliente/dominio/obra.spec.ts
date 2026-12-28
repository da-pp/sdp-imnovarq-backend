import { describe, expect, it } from 'vitest';
import {
  admiteDevolucion,
  admiteMovimiento,
  ESTADOS_CON_MOVIMIENTO,
} from './obra.js';

describe('estados de la obra que admiten configurar, solicitar, cargar, decidir y pagar (H11)', () => {
  it('son Pendiente de inicio, En curso y Suspendida', () => {
    expect(ESTADOS_CON_MOVIMIENTO).toEqual([
      'PENDIENTE_DE_INICIO',
      'EN_CURSO',
      'SUSPENDIDA',
    ]);
  });

  it.each([
    ['PENDIENTE_DE_INICIO', true, true],
    ['EN_CURSO', true, true],
    ['SUSPENDIDA', true, true],
    ['FINALIZADA', false, true],
    ['EN_GARANTIA', false, false],
    ['CERRADA', false, false],
    ['CANCELADA', false, false],
  ] as const)(
    '%s → movimiento %s, devolución %s (H8, H11)',
    (estado, movimiento, devolucion) => {
      expect(admiteMovimiento(estado)).toBe(movimiento);
      expect(admiteDevolucion(estado)).toBe(devolucion);
    },
  );
});
