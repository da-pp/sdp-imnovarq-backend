import { describe, expect, it } from 'vitest';
import { type OpcionPedida, validarOpciones } from './opciones.js';

const libre = (o: Partial<OpcionPedida> = {}): OpcionPedida => ({
  titulo: 'Monocomando FV',
  link: 'https://fv.com.ar/monocomando',
  recomendada: false,
  ...o,
});
const catalogo = (o: Partial<OpcionPedida> = {}): OpcionPedida => ({
  productoId: '0190f5d2-0000-7000-8000-000000000001',
  cantidad: '1',
  recomendada: false,
  ...o,
});
const ok = { ok: true };
const error = (o: unknown) =>
  expect(o).toEqual({ ok: false, motivo: expect.any(String) });

describe('validarOpciones (013, CA-1.1, H2, H6)', () => {
  it.each([
    ['2 libres', [libre(), libre({ link: undefined, fotoId: 'f-1' })]],
    [
      '3 con una recomendada',
      [libre(), libre({ recomendada: true }), catalogo()],
    ],
    ['4 del catálogo', [catalogo(), catalogo(), catalogo(), catalogo()]],
    ['sin recomendada', [catalogo(), libre()]],
    [
      'libre con foto, link, precio orientativo, medidas y notas',
      [
        libre({
          fotoId: 'f-1',
          precioOrientativo: '85000.00',
          medidas: '30 x 20 cm',
          notas: 'Cromo',
        }),
        catalogo({ cantidad: '2.5' }),
      ],
    ],
  ])('%s: válida', (_n, opciones) => {
    expect(validarOpciones(opciones)).toEqual(ok);
  });

  it.each([
    ['ninguna', []],
    ['una sola', [libre()]],
    ['cinco', [libre(), libre(), libre(), libre(), libre()]],
  ])('cantidad de opciones fuera de 2 a 4 (%s)', (_n, opciones) => {
    error(validarOpciones(opciones));
  });

  it('a lo sumo una recomendada', () => {
    error(
      validarOpciones([
        libre({ recomendada: true }),
        catalogo({ recomendada: true }),
      ]),
    );
  });

  it.each([
    ['sin título', libre({ titulo: undefined })],
    ['con título en blanco', libre({ titulo: '   ' })],
    ['sin foto ni link', libre({ link: undefined })],
    ['con cantidad', libre({ cantidad: '1' })],
  ])('libre %s: inválida', (_n, opcion) => {
    error(validarOpciones([opcion, libre()]));
  });

  it.each([
    ['sin cantidad', catalogo({ cantidad: undefined })],
    ['con cantidad 0', catalogo({ cantidad: '0' })],
    ['con cantidad 0.00', catalogo({ cantidad: '0.00' })],
    ['con cantidad negativa', catalogo({ cantidad: '-1' })],
    ['con cantidad que no es un número', catalogo({ cantidad: 'dos' })],
    ['con foto', catalogo({ fotoId: 'f-1' })],
    ['con link', catalogo({ link: 'https://x.test' })],
    ['con precio orientativo', catalogo({ precioOrientativo: '10.00' })],
  ])('del catálogo %s: inválida', (_n, opcion) => {
    error(validarOpciones([opcion, libre()]));
  });

  it('el motivo dice qué opción falla (en orden, desde 1)', () => {
    const r = validarOpciones([libre(), libre({ link: undefined })]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toContain('2');
  });
});
