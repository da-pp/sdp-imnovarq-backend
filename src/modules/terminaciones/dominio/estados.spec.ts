import { describe, expect, it } from 'vitest';
import {
  FINALES_SELECCION,
  FINALES_VISITA,
  transicionCompra,
  transicionSeleccion,
  transicionVisita,
  viaDeCompra,
} from './estados.js';

const invalida = { ok: false, error: 'TRANSICION_INVALIDA' };
const sinPermiso = { ok: false, error: 'SIN_PERMISO' };

describe('máquina de la selección (013, H4, H5)', () => {
  it.each([
    ['ABIERTA', 'ELEGIR', 'CLI', 'ELEGIDA'],
    ['ABIERTA', 'CANCELAR', 'ARQ', 'CANCELADA'],
    ['ELEGIDA', 'REABRIR', 'ARQ', 'ABIERTA'],
  ] as const)('%s + %s por %s → %s', (estado, accion, rol, a) => {
    expect(
      transicionSeleccion(estado, accion, rol, { estadoCompra: 'POR_COMPRAR' }),
    ).toEqual({ ok: true, a });
  });

  it('elegir no mira la fecha límite: una vencida sigue ABIERTA (H4)', () => {
    expect(transicionSeleccion('ABIERTA', 'ELEGIR', 'CLI')).toEqual({
      ok: true,
      a: 'ELEGIDA',
    });
  });

  it.each([
    ['ELEGIDA', 'ELEGIR', 'CLI'],
    ['CANCELADA', 'ELEGIR', 'CLI'],
    ['ELEGIDA', 'CANCELAR', 'ARQ'],
    ['CANCELADA', 'CANCELAR', 'ARQ'],
    ['ABIERTA', 'REABRIR', 'ARQ'],
    ['CANCELADA', 'REABRIR', 'ARQ'],
  ] as const)('%s + %s: transición inválida', (estado, accion, rol) => {
    expect(transicionSeleccion(estado, accion, rol)).toEqual(invalida);
  });

  it.each(['COMPRADO', 'ENTREGADO'] as const)(
    'no se reabre con la compra %s (H5)',
    (estadoCompra) => {
      expect(
        transicionSeleccion('ELEGIDA', 'REABRIR', 'ARQ', { estadoCompra }),
      ).toEqual(invalida);
    },
  );

  it.each([
    ['ABIERTA', 'ELEGIR', 'ARQ'],
    ['ABIERTA', 'ELEGIR', 'DIS'],
    ['ABIERTA', 'CANCELAR', 'CLI'],
    ['ABIERTA', 'CANCELAR', 'DIS'],
    ['ELEGIDA', 'REABRIR', 'CLI'],
    ['ELEGIDA', 'REABRIR', 'DIS'],
  ] as const)('%s + %s por %s: sin permiso', (estado, accion, rol) => {
    expect(
      transicionSeleccion(estado, accion, rol, { estadoCompra: 'POR_COMPRAR' }),
    ).toEqual(sinPermiso);
  });

  it('solo cancelada es final (elegida se puede reabrir)', () => {
    expect([...FINALES_SELECCION]).toEqual(['CANCELADA']);
  });
});

describe('estado de compra de la elección (013, CA-2.3, H9): solo hacia adelante', () => {
  it.each([
    ['POR_COMPRAR', 'COMPRADO'],
    ['POR_COMPRAR', 'ENTREGADO'],
    ['COMPRADO', 'ENTREGADO'],
  ] as const)('%s → %s', (actual, nuevo) => {
    expect(transicionCompra(actual, nuevo, 'ARQ')).toEqual({
      ok: true,
      a: nuevo,
    });
  });

  it.each([
    ['COMPRADO', 'COMPRADO'],
    ['ENTREGADO', 'ENTREGADO'],
    ['ENTREGADO', 'COMPRADO'],
  ] as const)('%s → %s: transición inválida', (actual, nuevo) => {
    expect(transicionCompra(actual, nuevo, 'ARQ')).toEqual(invalida);
  });

  it.each(['CLI', 'DIS'] as const)('%s no marca la compra', (rol) => {
    expect(transicionCompra('POR_COMPRAR', 'COMPRADO', rol)).toEqual(
      sinPermiso,
    );
  });
});

describe('vía de compra (013, CA-2.4)', () => {
  it('del catálogo siempre es CATALOGO', () => {
    expect(viaDeCompra({ delCatalogo: true })).toEqual({
      ok: true,
      via: 'CATALOGO',
    });
    expect(viaDeCompra({ delCatalogo: true, via: 'CATALOGO' })).toEqual({
      ok: true,
      via: 'CATALOGO',
    });
  });

  it.each(['ESTUDIO', 'CUENTA_CLIENTE', 'COMPRA_DIRECTA'] as const)(
    'del catálogo con vía %s: inválida',
    (via) => {
      expect(viaDeCompra({ delCatalogo: true, via })).toEqual({
        ok: false,
        error: 'VALIDACION',
      });
    },
  );

  it.each(['ESTUDIO', 'CUENTA_CLIENTE', 'COMPRA_DIRECTA'] as const)(
    'libre con vía %s',
    (via) => {
      expect(viaDeCompra({ delCatalogo: false, via })).toEqual({
        ok: true,
        via,
      });
    },
  );

  it('libre sin vía al salir de POR_COMPRAR: inválida', () => {
    expect(viaDeCompra({ delCatalogo: false })).toEqual({
      ok: false,
      error: 'VALIDACION',
    });
  });

  it('libre con vía CATALOGO: inválida', () => {
    expect(viaDeCompra({ delCatalogo: false, via: 'CATALOGO' })).toEqual({
      ok: false,
      error: 'VALIDACION',
    });
  });

  it('libre ya comprada (COMPRADO → ENTREGADO) conserva su vía si no se manda otra', () => {
    expect(
      viaDeCompra({ delCatalogo: false, viaActual: 'CUENTA_CLIENTE' }),
    ).toEqual({ ok: true, via: 'CUENTA_CLIENTE' });
    expect(
      viaDeCompra({
        delCatalogo: false,
        viaActual: 'CUENTA_CLIENTE',
        via: 'ESTUDIO',
      }),
    ).toEqual({ ok: true, via: 'ESTUDIO' });
  });
});

describe('máquina de la visita de compras (013, H13)', () => {
  it.each([
    ['MODIFICAR', 'AGENDADA'],
    ['CANCELAR', 'CANCELADA'],
  ] as const)('AGENDADA + %s → %s', (accion, a) => {
    expect(transicionVisita('AGENDADA', accion, 'ARQ')).toEqual({
      ok: true,
      a,
    });
  });

  it.each(['MODIFICAR', 'CANCELAR'] as const)(
    'CANCELADA + %s: transición inválida',
    (accion) => {
      expect(transicionVisita('CANCELADA', accion, 'ARQ')).toEqual(invalida);
    },
  );

  it.each([
    ['MODIFICAR', 'CLI'],
    ['MODIFICAR', 'DIS'],
    ['CANCELAR', 'CLI'],
    ['CANCELAR', 'DIS'],
  ] as const)('%s por %s: sin permiso', (accion, rol) => {
    expect(transicionVisita('AGENDADA', accion, rol)).toEqual(sinPermiso);
  });

  it('cancelada es final', () => {
    expect([...FINALES_VISITA]).toEqual(['CANCELADA']);
  });
});
