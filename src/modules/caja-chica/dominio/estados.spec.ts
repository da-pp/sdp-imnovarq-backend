import { describe, expect, it } from 'vitest';
import { ESTADOS_FINALES, transicion } from './estados.js';

describe('máquina del gasto de caja chica (011, estados.md)', () => {
  it.each([
    ['CARGADO', 'APROBAR', 'ARQ', 'APROBADO'],
    ['CARGADO', 'RECHAZAR', 'ARQ', 'RECHAZADO'],
    ['APROBADO', 'REINTEGRAR', 'ADM', 'REINTEGRADO'],
  ] as const)('%s + %s por %s → %s', (estado, accion, rol, a) => {
    expect(transicion(estado, accion, rol)).toEqual({ ok: true, a });
  });

  it.each([
    ['APROBADO', 'APROBAR', 'ARQ'],
    ['RECHAZADO', 'APROBAR', 'ARQ'],
    ['REINTEGRADO', 'APROBAR', 'ARQ'],
    ['APROBADO', 'RECHAZAR', 'ARQ'],
    ['RECHAZADO', 'RECHAZAR', 'ARQ'],
    ['CARGADO', 'REINTEGRAR', 'ADM'],
    ['RECHAZADO', 'REINTEGRAR', 'ADM'],
    ['REINTEGRADO', 'REINTEGRAR', 'ADM'],
  ] as const)('%s + %s: transición inválida', (estado, accion, rol) => {
    expect(transicion(estado, accion, rol)).toEqual({
      ok: false,
      error: 'TRANSICION_INVALIDA',
    });
  });

  it.each([
    ['CARGADO', 'APROBAR', 'ADM'],
    ['CARGADO', 'APROBAR', 'RESPONSABLE'],
    ['CARGADO', 'RECHAZAR', 'ADM'],
    ['CARGADO', 'RECHAZAR', 'RESPONSABLE'],
    ['APROBADO', 'REINTEGRAR', 'ARQ'],
    ['APROBADO', 'REINTEGRAR', 'RESPONSABLE'],
  ] as const)('%s + %s por %s: sin permiso', (estado, accion, rol) => {
    expect(transicion(estado, accion, rol)).toEqual({
      ok: false,
      error: 'SIN_PERMISO',
    });
  });

  it('rechazado y reintegrado son finales (CA-3.2)', () => {
    expect([...ESTADOS_FINALES].sort()).toEqual(['RECHAZADO', 'REINTEGRADO']);
    for (const e of ESTADOS_FINALES)
      for (const [accion, rol] of [
        ['APROBAR', 'ARQ'],
        ['RECHAZAR', 'ARQ'],
        ['REINTEGRAR', 'ADM'],
      ] as const)
        expect(transicion(e, accion, rol).ok).toBe(false);
  });
});
