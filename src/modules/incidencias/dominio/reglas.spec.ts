import { describe, expect, it } from 'vitest';
import type {
  CriticidadIncidencia,
  EstadoObra,
  Perfil,
  TipoIncidencia,
} from '../../../generated/prisma/enums.js';
import {
  ESTADOS_OBRA_APERTURA,
  avisoPorCriticidad,
  criticidadInicial,
  obraAdmiteApertura,
  obraAdmiteGestion,
  tiposPermitidos,
} from './reglas.js';

const TIPOS: TipoIncidencia[] = [
  'BLOQUEO_TAREA',
  'PROBLEMA_TECNICO',
  'RECLAMO_CLIENTE',
  'SEGURIDAD_VECINOS',
];

describe('tipos por perfil (015, CA-1.1, CA-1.3, H2)', () => {
  // Perfil × tipo: B = bloqueo, P = problema técnico, R = reclamo, S = seguridad.
  const MATRIZ: Record<Perfil, string> = {
    ARQUITECTA: 'BPRS',
    CONTRATISTA: 'BPS',
    CLIENTE: 'R',
    CONTACTO: 'R',
    ADMINISTRACION: '',
    DISENADOR: '',
    SISTEMA: '',
  };
  const LETRA: Record<TipoIncidencia, string> = {
    BLOQUEO_TAREA: 'B',
    PROBLEMA_TECNICO: 'P',
    RECLAMO_CLIENTE: 'R',
    SEGURIDAD_VECINOS: 'S',
  };

  it.each(
    (Object.keys(MATRIZ) as Perfil[]).flatMap((p) =>
      TIPOS.map((t) => [p, t, MATRIZ[p].includes(LETRA[t])] as const),
    ),
  )('%s abre %s: %s', (perfil, tipo, esperado) => {
    expect(tiposPermitidos(perfil).includes(tipo)).toBe(esperado);
  });
});

describe('criticidad inicial (015, CA-1.5)', () => {
  const CRITICIDADES: CriticidadIncidencia[] = [
    'BAJA',
    'MEDIA',
    'ALTA',
    'CRITICA',
  ];

  it.each(
    (['CLIENTE', 'CONTACTO'] as const).flatMap((p) =>
      CRITICIDADES.map((c) => [p, c] as const),
    ),
  )('%s pide %s: entra MEDIA', (perfil, pedida) => {
    expect(criticidadInicial(perfil, pedida)).toBe('MEDIA');
  });

  it.each(['CLIENTE', 'CONTACTO'] as const)(
    '%s sin criticidad: entra MEDIA',
    (perfil) => {
      expect(criticidadInicial(perfil, null)).toBe('MEDIA');
    },
  );

  it.each(
    (['ARQUITECTA', 'CONTRATISTA'] as const).flatMap((p) =>
      CRITICIDADES.map((c) => [p, c] as const),
    ),
  )('%s pide %s: se respeta', (perfil, pedida) => {
    expect(criticidadInicial(perfil, pedida)).toBe(pedida);
  });
});

describe('estado de la obra (015, regla 5, CA-1.6, H9)', () => {
  it('se abre con la obra pendiente de inicio, en curso o suspendida', () => {
    expect([...ESTADOS_OBRA_APERTURA]).toEqual([
      'PENDIENTE_DE_INICIO',
      'EN_CURSO',
      'SUSPENDIDA',
    ]);
  });

  it.each([
    ['PENDIENTE_DE_INICIO', true, true],
    ['EN_CURSO', true, true],
    ['SUSPENDIDA', true, true],
    ['FINALIZADA', false, true],
    ['EN_GARANTIA', false, true], // los reclamos en garantía son de la 019
    ['CANCELADA', false, true],
    ['CERRADA', false, false],
  ] as const)('%s: abrir %s; gestionar %s', (estado, abrir, gestionar) => {
    expect(obraAdmiteApertura(estado as EstadoObra)).toBe(abrir);
    expect(obraAdmiteGestion(estado as EstadoObra)).toBe(gestionar);
  });
});

describe('aviso por criticidad (015, RF-2)', () => {
  it.each([
    ['CRITICA', 'INMEDIATO'],
    ['ALTA', 'INMEDIATO'],
    ['MEDIA', 'PANEL'],
    ['BAJA', 'PANEL'],
  ] as const)('%s → %s', (criticidad, aviso) => {
    expect(avisoPorCriticidad(criticidad)).toBe(aviso);
  });
});
