import { describe, expect, it } from 'vitest';
import {
  debeAvisarVencida,
  debeRecordarSeleccion,
  debeRecordarVisita,
  estaVencida,
} from './recordatorio.js';

const seleccion = (
  o: Partial<Parameters<typeof debeRecordarSeleccion>[0]> = {},
) => ({
  estado: 'ABIERTA' as const,
  fechaLimite: '2031-01-15',
  recordatorioEnviadoEn: null,
  vencimientoAvisadoEn: null,
  ...o,
});

describe('recordatorio de la selección (013, CA-2.2, H12)', () => {
  it.each([
    ['2031-01-12', false],
    ['2031-01-13', true], // fecha límite − 2 días: el día exacto
    ['2031-01-14', true],
    ['2031-01-15', true], // el día de la fecha límite
    ['2031-01-16', false], // ya vencida: va el aviso de vencida
  ])('hoy %s con 2 días → %s', (hoy, esperado) => {
    expect(debeRecordarSeleccion(seleccion(), hoy, 2)).toBe(esperado);
  });

  it('cruza meses y años', () => {
    const s = seleccion({ fechaLimite: '2031-03-01' });
    expect(debeRecordarSeleccion(s, '2031-02-26', 3)).toBe(true);
    expect(debeRecordarSeleccion(s, '2031-02-25', 3)).toBe(false);
    const a = seleccion({ fechaLimite: '2031-01-01' });
    expect(debeRecordarSeleccion(a, '2030-12-30', 2)).toBe(true);
  });

  it('una sola vez', () => {
    expect(
      debeRecordarSeleccion(
        seleccion({ recordatorioEnviadoEn: new Date('2031-01-13T12:00:00Z') }),
        '2031-01-14',
        2,
      ),
    ).toBe(false);
  });

  it.each(['ELEGIDA', 'CANCELADA'] as const)('%s no recuerda', (estado) => {
    expect(debeRecordarSeleccion(seleccion({ estado }), '2031-01-14', 2)).toBe(
      false,
    );
  });

  it('después de la prórroga (marca en null y fecha nueva) vuelve a recordar', () => {
    const prorrogada = seleccion({ fechaLimite: '2031-01-25' });
    expect(debeRecordarSeleccion(prorrogada, '2031-01-16', 2)).toBe(false);
    expect(debeRecordarSeleccion(prorrogada, '2031-01-23', 2)).toBe(true);
  });
});

describe('aviso de selección vencida (013, CA-2.2, H4)', () => {
  it.each([
    ['2031-01-14', false],
    ['2031-01-15', false], // el día de la fecha límite todavía no venció
    ['2031-01-16', true],
    ['2031-02-20', true],
  ])('hoy %s → %s', (hoy, esperado) => {
    expect(debeAvisarVencida(seleccion(), hoy)).toBe(esperado);
    expect(estaVencida('2031-01-15', hoy)).toBe(esperado);
  });

  it('una sola vez', () => {
    expect(
      debeAvisarVencida(
        seleccion({ vencimientoAvisadoEn: new Date('2031-01-16T12:00:00Z') }),
        '2031-01-17',
      ),
    ).toBe(false);
  });

  it.each(['ELEGIDA', 'CANCELADA'] as const)('%s no avisa', (estado) => {
    expect(debeAvisarVencida(seleccion({ estado }), '2031-01-20')).toBe(false);
  });

  it('después de la prórroga ya no está vencida', () => {
    expect(
      debeAvisarVencida(seleccion({ fechaLimite: '2031-01-25' }), '2031-01-20'),
    ).toBe(false);
  });
});

describe('recordatorio de la visita de compras (013, CA-5.1b): 24 h antes', () => {
  const inicio = new Date('2031-01-15T13:00:00Z');
  const visita = (
    o: Partial<Parameters<typeof debeRecordarVisita>[0]> = {},
  ) => ({
    estado: 'AGENDADA' as const,
    inicio,
    programadaEn: new Date('2031-01-10T12:00:00Z'),
    recordatorioEnviadoEn: null,
    ...o,
  });

  it.each([
    ['2031-01-14T12:59:59Z', false], // falta más de un día
    ['2031-01-14T13:00:00Z', true], // inicio − 24 h exacto
    ['2031-01-15T12:59:59Z', true],
    ['2031-01-15T13:00:00Z', false], // ya empezó
    ['2031-01-16T13:00:00Z', false],
  ])('ahora %s → %s', (ahora, esperado) => {
    expect(debeRecordarVisita(visita(), new Date(ahora))).toBe(esperado);
  });

  it('una sola vez', () => {
    expect(
      debeRecordarVisita(
        visita({ recordatorioEnviadoEn: new Date('2031-01-14T13:20:00Z') }),
        new Date('2031-01-14T14:00:00Z'),
      ),
    ).toBe(false);
  });

  it('cancelada no recuerda', () => {
    expect(
      debeRecordarVisita(
        visita({ estado: 'CANCELADA' }),
        new Date('2031-01-14T14:00:00Z'),
      ),
    ).toBe(false);
  });

  it('agendada (o modificada) a menos de 24 h no recuerda, como las citas de la 002', () => {
    const ahora = new Date('2031-01-14T20:00:00Z');
    expect(
      debeRecordarVisita(
        visita({ programadaEn: new Date('2031-01-14T18:00:00Z') }),
        ahora,
      ),
    ).toBe(false);
    // Justo 24 h entre la programación y el inicio tampoco: tiene que ser más.
    expect(
      debeRecordarVisita(
        visita({ programadaEn: new Date('2031-01-14T13:00:00Z') }),
        ahora,
      ),
    ).toBe(false);
  });

  it('modificada con más de 24 h de anticipación rearma el recordatorio (marca en null)', () => {
    const movida = visita({
      inicio: new Date('2031-01-20T13:00:00Z'),
      programadaEn: new Date('2031-01-14T15:00:00Z'),
    });
    expect(debeRecordarVisita(movida, new Date('2031-01-19T14:00:00Z'))).toBe(
      true,
    );
  });
});
