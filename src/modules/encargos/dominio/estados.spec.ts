import { describe, expect, it } from 'vitest';
import {
  FINALES_ENCARGO,
  FINALES_PAGO_PROVEEDOR,
  transicionEncargo,
  transicionPagoProveedor,
} from './estados.js';

const invalida = { ok: false, error: 'TRANSICION_INVALIDA' };
const sinPermiso = { ok: false, error: 'SIN_PERMISO' };

describe('máquina del encargo (014, H6, H7)', () => {
  it.each([
    ['EN_FABRICACION', 'RECIBIR', 'ARQ', 'ENTREGADO'],
    ['EN_FABRICACION', 'RECIBIR', 'ADM', 'ENTREGADO'],
    ['EN_FABRICACION', 'REPROGRAMAR', 'ARQ', 'EN_FABRICACION'],
    ['EN_FABRICACION', 'REPROGRAMAR', 'ADM', 'EN_FABRICACION'],
  ] as const)('%s + %s por %s → %s', (estado, accion, rol, a) => {
    expect(transicionEncargo(estado, accion, rol)).toEqual({ ok: true, a });
  });

  it.each([
    ['ENTREGADO', 'RECIBIR', 'ARQ', 'recibir dos veces'],
    ['ENTREGADO', 'REPROGRAMAR', 'ADM', 'reprogramar un entregado'],
  ] as const)(
    '%s + %s por %s: transición inválida (%s)',
    (estado, accion, rol, _caso) => {
      expect(transicionEncargo(estado, accion, rol)).toEqual(invalida);
    },
  );

  it.each([
    ['EN_FABRICACION', 'RECIBIR', 'DIS'],
    ['EN_FABRICACION', 'RECIBIR', 'CLI'],
    ['EN_FABRICACION', 'RECIBIR', 'CONT'],
    ['EN_FABRICACION', 'REPROGRAMAR', 'DIS'],
    ['EN_FABRICACION', 'REPROGRAMAR', 'CLI'],
    ['EN_FABRICACION', 'REPROGRAMAR', 'CONT'],
    ['ENTREGADO', 'RECIBIR', 'CLI'],
  ] as const)(
    '%s + %s por %s: sin permiso (el rol va antes que el estado)',
    (estado, accion, rol) => {
      expect(transicionEncargo(estado, accion, rol)).toEqual(sinPermiso);
    },
  );

  it('ENTREGADO es final (no hay cancelado, H7)', () => {
    expect([...FINALES_ENCARGO]).toEqual(['ENTREGADO']);
  });
});

describe('máquina del pago al proveedor (014, H9)', () => {
  it('REGISTRADO + ANULAR por ADM → ANULADO', () => {
    expect(transicionPagoProveedor('REGISTRADO', 'ANULAR', 'ADM')).toEqual({
      ok: true,
      a: 'ANULADO',
    });
  });

  it('anular un anulado: transición inválida', () => {
    expect(transicionPagoProveedor('ANULADO', 'ANULAR', 'ADM')).toEqual(
      invalida,
    );
  });

  it.each(['ARQ', 'DIS', 'CLI', 'CONT'] as const)(
    'ANULAR por %s: sin permiso (solo Administración)',
    (rol) => {
      expect(transicionPagoProveedor('REGISTRADO', 'ANULAR', rol)).toEqual(
        sinPermiso,
      );
    },
  );

  it('ANULADO es final', () => {
    expect([...FINALES_PAGO_PROVEEDOR]).toEqual(['ANULADO']);
  });
});
