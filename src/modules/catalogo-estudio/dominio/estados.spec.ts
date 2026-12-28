import { describe, expect, it } from 'vitest';
import {
  FINALES_PAGO_VENTA,
  FINALES_VENTA,
  transicionPagoVenta,
  transicionVenta,
} from './estados.js';

const invalida = { ok: false, error: 'TRANSICION_INVALIDA' };
const sinPermiso = { ok: false, error: 'SIN_PERMISO' };

describe('máquina de la venta del catálogo (013, CA-4.2, H5)', () => {
  it.each([
    ['POR_COBRAR', 'COBRAR', 'SISTEMA', 'COBRADA'],
    ['POR_COBRAR', 'ANULAR', 'ARQ', 'ANULADA'],
  ] as const)('%s + %s por %s → %s', (estado, accion, rol, a) => {
    expect(transicionVenta(estado, accion, rol)).toEqual({ ok: true, a });
  });

  it.each([
    ['COBRADA', 'COBRAR', 'SISTEMA'],
    ['ANULADA', 'COBRAR', 'SISTEMA'],
    ['ANULADA', 'ANULAR', 'ARQ'],
  ] as const)('%s + %s: transición inválida', (estado, accion, rol) => {
    expect(transicionVenta(estado, accion, rol)).toEqual(invalida);
  });

  it.each([
    ['POR_COBRAR', 'COBRAR', 'ARQ'],
    ['POR_COBRAR', 'COBRAR', 'ADM'],
    ['POR_COBRAR', 'COBRAR', 'CLI'],
    ['POR_COBRAR', 'ANULAR', 'ADM'],
    ['POR_COBRAR', 'ANULAR', 'CLI'],
    ['POR_COBRAR', 'ANULAR', 'SISTEMA'],
  ] as const)('%s + %s por %s: sin permiso', (estado, accion, rol) => {
    expect(transicionVenta(estado, accion, rol)).toEqual(sinPermiso);
  });

  it.each(['SUBIDO', 'VALIDADO'] as const)(
    'no se anula con un pago %s (409 VENTA_CON_COBRO)',
    (pagoVivo) => {
      expect(
        transicionVenta('POR_COBRAR', 'ANULAR', 'ARQ', { pagoVivo }),
      ).toEqual({ ok: false, error: 'VENTA_CON_COBRO' });
    },
  );

  it.each([null, 'VALIDADO'] as const)(
    'una venta cobrada (pago vivo %s) no se anula: 409 VENTA_CON_COBRO antes que transición inválida (T019)',
    (pagoVivo) => {
      expect(transicionVenta('COBRADA', 'ANULAR', 'ARQ', { pagoVivo })).toEqual(
        { ok: false, error: 'VENTA_CON_COBRO' },
      );
    },
  );

  it('anular una venta cobrada sigue siendo solo de la Arquitecta', () => {
    expect(transicionVenta('COBRADA', 'ANULAR', 'CLI')).toEqual(sinPermiso);
  });

  it('se anula con un pago rechazado o sin pagos', () => {
    expect(
      transicionVenta('POR_COBRAR', 'ANULAR', 'ARQ', { pagoVivo: null }),
    ).toEqual({ ok: true, a: 'ANULADA' });
  });

  it('cobrada y anulada son finales', () => {
    expect([...FINALES_VENTA]).toEqual(['COBRADA', 'ANULADA']);
  });
});

describe('máquina del pago de una venta (013, H7)', () => {
  it.each([
    ['SUBIDO', 'VALIDAR', 'VALIDADO'],
    ['SUBIDO', 'RECHAZAR', 'RECHAZADO'],
  ] as const)('%s + %s por ADM → %s', (estado, accion, a) => {
    expect(transicionPagoVenta(estado, accion, 'ADM')).toEqual({ ok: true, a });
  });

  it.each([
    ['VALIDADO', 'VALIDAR'],
    ['VALIDADO', 'RECHAZAR'],
    ['RECHAZADO', 'VALIDAR'],
    ['RECHAZADO', 'RECHAZAR'],
  ] as const)('%s + %s: transición inválida', (estado, accion) => {
    expect(transicionPagoVenta(estado, accion, 'ADM')).toEqual(invalida);
  });

  it.each([
    ['VALIDAR', 'ARQ'],
    ['VALIDAR', 'CLI'],
    ['VALIDAR', 'SISTEMA'],
    ['RECHAZAR', 'ARQ'],
    ['RECHAZAR', 'CLI'],
  ] as const)('%s por %s: sin permiso', (accion, rol) => {
    expect(transicionPagoVenta('SUBIDO', accion, rol)).toEqual(sinPermiso);
  });

  it('validado y rechazado son finales', () => {
    expect([...FINALES_PAGO_VENTA]).toEqual(['VALIDADO', 'RECHAZADO']);
  });
});
