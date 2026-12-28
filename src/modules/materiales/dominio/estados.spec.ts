import { describe, expect, it } from 'vitest';
import { transicionEntrega, transicionPedido } from './estados.js';

describe('máquina del pedido de material (009, estados.md)', () => {
  it.each([
    ['APROBAR', 'PEDIDO', 'ARQ', 'APROBADO'],
    ['RECHAZAR', 'PEDIDO', 'ARQ', 'RECHAZADO'],
    ['COMPRAR', 'APROBADO', 'ARQ', 'COMPRADO'],
    ['ENTREGAR', 'COMPRADO', 'CONT', 'ENTREGADO'],
    ['ENTREGAR', 'COMPRADO', 'CLI', 'ENTREGADO'],
    ['ENTREGAR', 'COMPRADO', 'ARQ', 'ENTREGADO'],
    ['CANCELAR_OBRA', 'PEDIDO', 'SISTEMA', 'RECHAZADO'],
    ['CANCELAR_OBRA', 'APROBADO', 'SISTEMA', 'RECHAZADO'],
  ] as const)('%s desde %s por %s → %s', (accion, desde, rol, a) => {
    expect(transicionPedido(accion, desde, rol)).toEqual({ ok: true, a });
  });

  it.each([
    ['APROBAR', 'APROBADO', 'ARQ'],
    ['APROBAR', 'RECHAZADO', 'ARQ'],
    ['RECHAZAR', 'APROBADO', 'ARQ'],
    ['RECHAZAR', 'COMPRADO', 'ARQ'],
    ['COMPRAR', 'PEDIDO', 'ARQ'],
    ['ENTREGAR', 'APROBADO', 'ARQ'],
    ['ENTREGAR', 'ENTREGADO', 'CONT'],
    ['CANCELAR_OBRA', 'COMPRADO', 'SISTEMA'],
  ] as const)('%s desde %s: transición inválida', (accion, desde, rol) => {
    expect(transicionPedido(accion, desde, rol)).toEqual({
      ok: false,
      error: 'TRANSICION_INVALIDA',
    });
  });

  it.each([
    ['APROBAR', 'PEDIDO', 'CONT'],
    ['RECHAZAR', 'PEDIDO', 'CLI'],
    ['COMPRAR', 'APROBADO', 'CONT'],
    ['CANCELAR_OBRA', 'PEDIDO', 'ARQ'],
  ] as const)('%s por %s: sin permiso (regla 3)', (accion, desde, rol) => {
    expect(transicionPedido(accion, desde, rol)).toEqual({
      ok: false,
      error: 'SIN_PERMISO',
    });
  });
});

describe('máquina de la entrega (009, estados.md)', () => {
  it.each([
    ['RECIBIR', 'EN_TRANSITO', 'CONT', 'RECIBIDO'],
    ['RECIBIR', 'EN_TRANSITO', 'CLI', 'RECIBIDO'],
    ['RECIBIR_CON_FALTANTES', 'EN_TRANSITO', 'ARQ', 'CON_FALTANTES'],
    ['CANCELAR', 'EN_TRANSITO', 'ARQ', 'CANCELADA'],
    ['CANCELAR', 'EN_TRANSITO', 'CLI', 'CANCELADA'],
    ['REPROGRAMAR', 'EN_TRANSITO', 'ARQ', 'EN_TRANSITO'],
  ] as const)('%s desde %s por %s → %s', (accion, desde, rol, a) => {
    expect(transicionEntrega(accion, desde, rol)).toEqual({ ok: true, a });
  });

  it.each([
    ['RECIBIR', 'RECIBIDO', 'ARQ'],
    ['RECIBIR', 'CANCELADA', 'ARQ'],
    ['RECIBIR_CON_FALTANTES', 'CON_FALTANTES', 'ARQ'],
    ['CANCELAR', 'RECIBIDO', 'ARQ'],
    ['REPROGRAMAR', 'CON_FALTANTES', 'ARQ'],
  ] as const)('%s desde %s: transición inválida', (accion, desde, rol) => {
    expect(transicionEntrega(accion, desde, rol)).toEqual({
      ok: false,
      error: 'TRANSICION_INVALIDA',
    });
  });

  it('el contratista no cancela ni reprograma', () => {
    expect(transicionEntrega('CANCELAR', 'EN_TRANSITO', 'CONT').ok).toBe(false);
    expect(transicionEntrega('REPROGRAMAR', 'EN_TRANSITO', 'CONT').ok).toBe(
      false,
    );
  });
});
