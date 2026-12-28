import { describe, expect, it } from 'vitest';
import type { EstadoObra } from '../../../generated/prisma/enums.js';
import {
  ESTADOS_CON_MOVIMIENTO,
  admiteCompra,
  admiteMovimiento,
} from './obra.js';

describe('estados de la obra en terminaciones (013, H11)', () => {
  it('reutiliza los de la 012: pendiente de inicio, en curso y suspendida', () => {
    expect([...ESTADOS_CON_MOVIMIENTO]).toEqual([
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
    ['EN_GARANTIA', false, true],
    ['CERRADA', false, true],
    ['CANCELADA', false, false],
  ] as const)(
    '%s: crear, elegir, pagar y agendar %s; marcar la compra %s',
    (estado, movimiento, compra) => {
      expect(admiteMovimiento(estado as EstadoObra)).toBe(movimiento);
      expect(admiteCompra(estado as EstadoObra)).toBe(compra);
    },
  );
});
