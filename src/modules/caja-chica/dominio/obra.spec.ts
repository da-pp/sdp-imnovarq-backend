import { describe, expect, it } from 'vitest';
import { admiteCarga, ESTADOS_CON_CARGA } from './obra.js';

describe('estados de la obra que admiten asignar, ampliar y cargar (CA-1.4, CA-2.4, H13)', () => {
  it('son Pendiente de inicio, En curso y Suspendida', () => {
    expect(ESTADOS_CON_CARGA).toEqual([
      'PENDIENTE_DE_INICIO',
      'EN_CURSO',
      'SUSPENDIDA',
    ]);
  });

  it.each([
    ['PENDIENTE_DE_INICIO', true],
    ['EN_CURSO', true],
    ['SUSPENDIDA', true],
    ['FINALIZADA', false],
    ['EN_GARANTIA', false],
    ['CERRADA', false],
    ['CANCELADA', false],
  ] as const)('%s → %s', (estado, admite) => {
    expect(admiteCarga(estado)).toBe(admite);
  });
});
