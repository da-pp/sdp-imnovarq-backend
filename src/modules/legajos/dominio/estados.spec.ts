import { describe, expect, it } from 'vitest';
import {
  estadoAyudante,
  transicionAyudante,
  transicionCambioCbu,
  transicionCredencial,
} from './estados.js';

describe('cambio de CBU (CA-4.2, H9, H10)', () => {
  it.each([
    ['CONFIRMAR', 'PENDIENTE', 'ADM', { ok: true, a: 'CONFIRMADO' }],
    ['RECHAZAR', 'PENDIENTE', 'ADM', { ok: true, a: 'RECHAZADO' }],
    [
      'CONFIRMAR',
      'CONFIRMADO',
      'ADM',
      { ok: false, error: 'TRANSICION_INVALIDA' },
    ],
    [
      'CONFIRMAR',
      'RECHAZADO',
      'ADM',
      { ok: false, error: 'TRANSICION_INVALIDA' },
    ],
    [
      'RECHAZAR',
      'RECHAZADO',
      'ADM',
      { ok: false, error: 'TRANSICION_INVALIDA' },
    ],
    ['CONFIRMAR', 'PENDIENTE', 'CONT', { ok: false, error: 'SIN_PERMISO' }],
    ['RECHAZAR', 'PENDIENTE', 'CONT', { ok: false, error: 'SIN_PERMISO' }],
  ] as const)('%s desde %s por %s', (accion, estado, rol, esperado) => {
    expect(transicionCambioCbu(accion, estado, rol)).toEqual(esperado);
  });
});

describe('credencial (CA-7.2, H14)', () => {
  it.each([
    ['ACTIVA', 'ADM', { ok: true, a: 'REVOCADA' }],
    ['ACTIVA', 'SISTEMA', { ok: true, a: 'REVOCADA' }],
    ['REVOCADA', 'ADM', { ok: false, error: 'TRANSICION_INVALIDA' }],
    ['ACTIVA', 'CONT', { ok: false, error: 'SIN_PERMISO' }],
  ] as const)('revocar desde %s por %s', (estado, rol, esperado) => {
    expect(transicionCredencial('REVOCAR', estado, rol)).toEqual(esperado);
  });
});

describe('ayudante (CA-2.1, CA-7.2)', () => {
  it('estado según la baja', () => {
    expect(estadoAyudante(null)).toBe('ACTIVO');
    expect(estadoAyudante(new Date('2027-01-01T00:00:00Z'))).toBe('BAJA');
  });

  it.each([
    ['ACTIVO', 'ADM', { ok: true, a: 'BAJA' }],
    ['BAJA', 'ADM', { ok: false, error: 'TRANSICION_INVALIDA' }],
    ['ACTIVO', 'CONT', { ok: false, error: 'SIN_PERMISO' }],
  ] as const)('baja desde %s por %s', (estado, rol, esperado) => {
    expect(transicionAyudante('DAR_DE_BAJA', estado, rol)).toEqual(esperado);
  });

  it('editar solo un ayudante activo', () => {
    expect(transicionAyudante('EDITAR', 'ACTIVO', 'ADM')).toEqual({
      ok: true,
      a: 'ACTIVO',
    });
    expect(transicionAyudante('EDITAR', 'BAJA', 'ADM')).toEqual({
      ok: false,
      error: 'TRANSICION_INVALIDA',
    });
  });
});
