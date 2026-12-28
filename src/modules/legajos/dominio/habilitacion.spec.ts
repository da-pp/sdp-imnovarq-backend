import { describe, expect, it } from 'vitest';
import type { LegajoParaCompletitud } from './completitud.js';
import {
  ayudanteHabilitadoHoy,
  habilitacion,
  habilitadoHoy,
  type DocumentoVigencia,
} from './habilitacion.js';

const datos: Omit<LegajoParaCompletitud, 'documentos'> = {
  dni: '30123456',
  fechaNacimiento: '1985-04-12',
  fotoArchivoId: 'foto-1',
  telefono: '+5491155550000',
  cuit: '20301234567',
  condicionIva: 'MONOTRIBUTO',
  banco: 'Banco Nación',
  cbu: '2850590940090418135201',
  aliasCbu: null,
  cantidadGremios: 2,
  zona: 'Zona norte',
  cantidadAyudantes: 1,
};

const docs = (
  art = '2027-06-30',
  seguro = '2027-06-30',
  antecedentes = '2027-06-30',
): DocumentoVigencia[] => [
  { tipo: 'ART', vencimiento: art },
  { tipo: 'SEGURO_RC', vencimiento: seguro },
  { tipo: 'ANTECEDENTES', vencimiento: antecedentes },
];

const HOY = '2027-01-10';

describe('habilitación del contratista (CA-1.3, H5, H6, H7)', () => {
  it('legajo completo y documentos vigentes: habilitado y verificado', () => {
    expect(habilitacion(datos, docs(), '2027-01-20', HOY)).toEqual({
      ok: true,
      verificado: true,
    });
  });

  it('legajo incompleto: LEGAJO_INCOMPLETO', () => {
    expect(habilitacion({ ...datos, cuit: null }, docs(), HOY, HOY)).toEqual({
      ok: false,
      verificado: true,
      motivo: 'LEGAJO_INCOMPLETO',
      motivos: ['LEGAJO_INCOMPLETO'],
    });
  });

  it('un documento que falta es legajo incompleto, no vencido', () => {
    const r = habilitacion(datos, docs().slice(1), HOY, HOY);
    expect(r).toMatchObject({ ok: false, motivos: ['LEGAJO_INCOMPLETO'] });
  });

  it.each([
    ['ART', docs('2027-01-09'), 'ART_VENCIDA'],
    ['seguro', docs(undefined, '2027-01-09'), 'SEGURO_VENCIDO'],
    [
      'antecedentes',
      docs(undefined, undefined, '2027-01-09'),
      'ANTECEDENTES_VENCIDOS',
    ],
  ] as const)('%s vencido ayer', (_n, documentos, motivo) => {
    expect(habilitacion(datos, documentos, HOY, HOY)).toEqual({
      ok: false,
      verificado: true,
      motivo,
      motivos: [motivo],
    });
  });

  it('el día del vencimiento cuenta como vigente (H6)', () => {
    expect(habilitacion(datos, docs(HOY, HOY, HOY), HOY, HOY).ok).toBe(true);
  });

  it('tiene que estar vigente el día de inicio de la tarea (H6)', () => {
    expect(
      habilitacion(datos, docs('2027-01-15'), '2027-01-16', HOY),
    ).toMatchObject({ ok: false, motivo: 'ART_VENCIDA' });
    expect(habilitacion(datos, docs('2027-01-16'), '2027-01-16', HOY).ok).toBe(
      true,
    );
  });

  it('una fecha pasada no salva un documento vencido hoy', () => {
    expect(
      habilitacion(datos, docs('2027-01-05'), '2027-01-01', HOY),
    ).toMatchObject({ ok: false, motivo: 'ART_VENCIDA' });
  });

  it('varios motivos, en orden; motivo = el primero', () => {
    expect(
      habilitacion(
        { ...datos, zona: null },
        docs('2027-01-01', undefined, '2027-01-01'),
        HOY,
        HOY,
      ),
    ).toEqual({
      ok: false,
      verificado: true,
      motivo: 'LEGAJO_INCOMPLETO',
      motivos: ['LEGAJO_INCOMPLETO', 'ART_VENCIDA', 'ANTECEDENTES_VENCIDOS'],
    });
  });
});

describe('habilitado hoy (CA-7.1b, H8)', () => {
  const base = {
    cuentaActiva: true,
    estadosConTurnoHoy: ['EN_CURSO'] as const,
  };

  it('habilitado, cuenta activa y turno hoy en una tarea abierta: sí', () => {
    expect(habilitadoHoy(datos, docs(), HOY, base)).toBe(true);
  });

  it('sin turno hoy: no', () => {
    expect(
      habilitadoHoy(datos, docs(), HOY, { ...base, estadosConTurnoHoy: [] }),
    ).toBe(false);
  });

  it.each(['RECHAZADA', 'PLANIFICADA', 'APROBADA', 'CANCELADA'] as const)(
    'turno hoy en una tarea %s no cuenta',
    (estado) => {
      expect(
        habilitadoHoy(datos, docs(), HOY, {
          ...base,
          estadosConTurnoHoy: [estado],
        }),
      ).toBe(false);
    },
  );

  it.each([
    'ASIGNADA',
    'ACEPTADA',
    'EN_CURSO',
    'BLOQUEADA',
    'EN_REVISION',
    'CON_CORRECCIONES',
  ] as const)('turno hoy en una tarea %s cuenta', (estado) => {
    expect(
      habilitadoHoy(datos, docs(), HOY, {
        ...base,
        estadosConTurnoHoy: [estado],
      }),
    ).toBe(true);
  });

  it('cuenta dada de baja: no', () => {
    expect(
      habilitadoHoy(datos, docs(), HOY, { ...base, cuentaActiva: false }),
    ).toBe(false);
  });

  it('documento vencido: no', () => {
    expect(habilitadoHoy(datos, docs('2027-01-09'), HOY, base)).toBe(false);
  });
});

describe('ayudante habilitado hoy (CA-7.1b)', () => {
  it.each([
    [
      'activo, ART vigente y contratista habilitado',
      true,
      '2027-02-01',
      true,
      true,
    ],
    ['ART que vence hoy', true, HOY, true, true],
    ['ART vencida', true, '2027-01-09', true, false],
    ['sin ART', true, null, true, false],
    ['dado de baja', false, '2027-02-01', true, false],
    ['contratista no habilitado hoy', true, '2027-02-01', false, false],
  ] as const)('%s', (_n, activo, art, contratista, esperado) => {
    expect(
      ayudanteHabilitadoHoy({
        activo,
        artVencimiento: art,
        hoy: HOY,
        contratistaHabilitadoHoy: contratista,
      }),
    ).toBe(esperado);
  });
});
