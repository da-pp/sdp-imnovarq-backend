import { describe, expect, it } from 'vitest';
import {
  FINALES_GASTO,
  FINALES_MOVIMIENTO,
  FINALES_SOLICITUD,
  transicionGasto,
  transicionMovimiento,
  transicionSolicitud,
} from './estados.js';

const invalida = { ok: false, error: 'TRANSICION_INVALIDA' };
const sinPermiso = { ok: false, error: 'SIN_PERMISO' };

describe('máquina de la solicitud de aprobación (012, RF-3, H3)', () => {
  it.each([
    ['POR_APROBAR', 'APROBAR', 'CLI', 'APROBADA'],
    ['POR_APROBAR', 'RECHAZAR', 'CLI', 'RECHAZADA'],
    ['APROBADA', 'USAR', 'ARQ', 'APROBADA'],
    ['APROBADA', 'USAR', 'SISTEMA', 'APROBADA'],
  ] as const)('%s + %s por %s → %s', (estado, accion, rol, a) => {
    expect(transicionSolicitud(estado, accion, rol)).toEqual({ ok: true, a });
  });

  it.each([
    ['APROBADA', 'APROBAR', 'CLI'],
    ['RECHAZADA', 'APROBAR', 'CLI'],
    ['APROBADA', 'RECHAZAR', 'CLI'],
    ['RECHAZADA', 'RECHAZAR', 'CLI'],
    ['POR_APROBAR', 'USAR', 'ARQ'],
    ['RECHAZADA', 'USAR', 'ARQ'],
    ['RECHAZADA', 'USAR', 'SISTEMA'],
  ] as const)('%s + %s: transición inválida', (estado, accion, rol) => {
    expect(transicionSolicitud(estado, accion, rol)).toEqual(invalida);
  });

  it('una aprobada se usa una sola vez', () => {
    expect(
      transicionSolicitud('APROBADA', 'USAR', 'ARQ', { usada: true }),
    ).toEqual(invalida);
    expect(
      transicionSolicitud('APROBADA', 'USAR', 'SISTEMA', { usada: true }),
    ).toEqual(invalida);
    expect(
      transicionSolicitud('APROBADA', 'USAR', 'ARQ', { usada: false }).ok,
    ).toBe(true);
  });

  it.each([
    ['POR_APROBAR', 'APROBAR', 'ARQ'],
    ['POR_APROBAR', 'APROBAR', 'ADM'],
    ['POR_APROBAR', 'RECHAZAR', 'ARQ'],
    ['POR_APROBAR', 'RECHAZAR', 'ADM'],
    ['APROBADA', 'USAR', 'CLI'],
    ['APROBADA', 'USAR', 'ADM'],
  ] as const)('%s + %s por %s: sin permiso', (estado, accion, rol) => {
    expect(transicionSolicitud(estado, accion, rol)).toEqual(sinPermiso);
  });

  it('rechazada es final', () => {
    expect([...FINALES_SOLICITUD]).toEqual(['RECHAZADA']);
  });
});

describe('máquina del gasto del cliente (012, RF-2, RF-4, H5)', () => {
  it.each([
    ['PENDIENTE_ACEPTACION', 'ACEPTAR', 'CLI', 'ACEPTADO'],
    ['PENDIENTE_ACEPTACION', 'RECHAZAR', 'CLI', 'RECHAZADO'],
    ['CARGADO', 'PAGAR', 'SISTEMA', 'PAGADO'],
    ['ACEPTADO', 'PAGAR', 'SISTEMA', 'PAGADO'],
  ] as const)('%s + %s por %s → %s', (estado, accion, rol, a) => {
    expect(transicionGasto(estado, accion, rol)).toEqual({ ok: true, a });
  });

  it.each([
    ['CARGADO', 'ACEPTAR', 'CLI'],
    ['ACEPTADO', 'ACEPTAR', 'CLI'],
    ['RECHAZADO', 'ACEPTAR', 'CLI'],
    ['PAGADO', 'ACEPTAR', 'CLI'],
    ['CARGADO', 'RECHAZAR', 'CLI'],
    ['ACEPTADO', 'RECHAZAR', 'CLI'],
    ['RECHAZADO', 'RECHAZAR', 'CLI'],
    ['PAGADO', 'RECHAZAR', 'CLI'],
    ['PENDIENTE_ACEPTACION', 'PAGAR', 'SISTEMA'],
    ['RECHAZADO', 'PAGAR', 'SISTEMA'],
    ['PAGADO', 'PAGAR', 'SISTEMA'],
  ] as const)('%s + %s: transición inválida', (estado, accion, rol) => {
    expect(transicionGasto(estado, accion, rol)).toEqual(invalida);
  });

  it.each([
    ['PENDIENTE_ACEPTACION', 'ACEPTAR', 'ARQ'],
    ['PENDIENTE_ACEPTACION', 'ACEPTAR', 'ADM'],
    ['PENDIENTE_ACEPTACION', 'RECHAZAR', 'ARQ'],
    ['PENDIENTE_ACEPTACION', 'RECHAZAR', 'ADM'],
    ['CARGADO', 'PAGAR', 'ARQ'],
    ['CARGADO', 'PAGAR', 'ADM'],
    ['CARGADO', 'PAGAR', 'CLI'],
  ] as const)('%s + %s por %s: sin permiso', (estado, accion, rol) => {
    expect(transicionGasto(estado, accion, rol)).toEqual(sinPermiso);
  });

  it('rechazado y pagado son finales (CA-2.5, H5: un pagado no vuelve atrás)', () => {
    expect([...FINALES_GASTO].sort()).toEqual(['PAGADO', 'RECHAZADO']);
    for (const e of FINALES_GASTO)
      for (const [accion, rol] of [
        ['ACEPTAR', 'CLI'],
        ['RECHAZAR', 'CLI'],
        ['PAGAR', 'SISTEMA'],
      ] as const)
        expect(transicionGasto(e, accion, rol).ok).toBe(false);
  });
});

describe('máquina del movimiento de la cuenta (012, RF-4, RF-5, regla 5)', () => {
  it.each([
    ['SUBIDO', 'VALIDAR', 'ADM', 'VALIDADO'],
    ['SUBIDO', 'RECHAZAR', 'ADM', 'RECHAZADO'],
  ] as const)('%s + %s por %s → %s', (estado, accion, rol, a) => {
    expect(transicionMovimiento(estado, accion, rol)).toEqual({ ok: true, a });
  });

  it.each([
    ['VALIDADO', 'VALIDAR'],
    ['RECHAZADO', 'VALIDAR'],
    ['VALIDADO', 'RECHAZAR'],
    ['RECHAZADO', 'RECHAZAR'],
  ] as const)('%s + %s: transición inválida', (estado, accion) => {
    expect(transicionMovimiento(estado, accion, 'ADM')).toEqual(invalida);
  });

  it.each([
    ['VALIDAR', 'ARQ'],
    ['VALIDAR', 'CLI'],
    ['RECHAZAR', 'ARQ'],
    ['RECHAZAR', 'CLI'],
  ] as const)('SUBIDO + %s por %s: sin permiso', (accion, rol) => {
    expect(transicionMovimiento('SUBIDO', accion, rol)).toEqual(sinPermiso);
  });

  it('validado y rechazado son finales', () => {
    expect([...FINALES_MOVIMIENTO].sort()).toEqual(['RECHAZADO', 'VALIDADO']);
  });
});
