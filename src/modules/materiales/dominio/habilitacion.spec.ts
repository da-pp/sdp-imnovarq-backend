import { describe, expect, it } from 'vitest';
import { puedeIniciar, type PedidoParaInicio } from './habilitacion.js';

const p = (
  id: string,
  estado: PedidoParaInicio['estado'],
  entregas: PedidoParaInicio['entregas'] = [],
): PedidoParaInicio => ({ id, estado, entregas });

describe('habilitación del inicio de la tarea (009 regla 2, CA-4.2, 4.4, 4.5)', () => {
  it('sin pedidos ("No necesito materiales") no exige nada', () => {
    expect(puedeIniciar([], new Set())).toEqual({ ok: true, pendientes: [] });
  });

  it('todos entregados: habilita', () => {
    expect(
      puedeIniciar([p('a', 'ENTREGADO'), p('b', 'ENTREGADO')], new Set()).ok,
    ).toBe(true);
  });

  it('un rechazado no cuenta (CA-4.5)', () => {
    expect(
      puedeIniciar([p('a', 'ENTREGADO'), p('b', 'RECHAZADO')], new Set()).ok,
    ).toBe(true);
  });

  it.each(['PEDIDO', 'APROBADO', 'COMPRADO'] as const)(
    'un pedido %s bloquea (H2)',
    (estado) => {
      expect(
        puedeIniciar([p('a', 'ENTREGADO'), p('b', estado)], new Set()),
      ).toEqual({ ok: false, pendientes: ['b'] });
    },
  );

  it('faltante sin habilitar bloquea; con "Puede iniciar igual" de esa entrega, habilita (CA-4.4)', () => {
    const conFaltante = p('a', 'COMPRADO', [
      { entregaId: 'e1', estado: 'CON_FALTANTES', faltante: true },
      { entregaId: 'e2', estado: 'EN_TRANSITO', faltante: false },
    ]);
    expect(puedeIniciar([conFaltante], new Set()).ok).toBe(false);
    expect(puedeIniciar([conFaltante], new Set(['e1'])).ok).toBe(true);
  });

  it('la habilitación de otra entrega no cubre el faltante', () => {
    const conFaltante = p('a', 'COMPRADO', [
      { entregaId: 'e1', estado: 'CON_FALTANTES', faltante: true },
    ]);
    expect(puedeIniciar([conFaltante], new Set(['e9'])).ok).toBe(false);
  });

  it('una habilitación no cubre pedidos que no llegaron con faltante', () => {
    expect(
      puedeIniciar(
        [
          p('a', 'COMPRADO', [
            { entregaId: 'e1', estado: 'CON_FALTANTES', faltante: true },
          ]),
          p('b', 'APROBADO'),
        ],
        new Set(['e1']),
      ),
    ).toEqual({ ok: false, pendientes: ['b'] });
  });
});
