import { describe, expect, it } from 'vitest';
import { faltantes, type LegajoParaCompletitud } from './completitud.js';

const completo = (
  cambios: Partial<LegajoParaCompletitud> = {},
): LegajoParaCompletitud => ({
  dni: '30123456',
  fechaNacimiento: '1985-04-12',
  fotoArchivoId: 'foto-1',
  telefono: '+5491155550000',
  cuit: '20301234567',
  condicionIva: 'MONOTRIBUTO',
  banco: 'Banco Nación',
  cbu: '2850590940090418135201',
  aliasCbu: null,
  cantidadGremios: 1,
  zona: 'Zona norte',
  cantidadAyudantes: 0,
  documentos: [
    { tipo: 'ART' },
    { tipo: 'SEGURO_RC' },
    { tipo: 'ANTECEDENTES' },
  ],
  ...cambios,
});

describe('completitud del legajo (RF-1, CA-1.1, CA-1.4)', () => {
  it('contratista completo: no falta nada', () => {
    expect(faltantes(completo(), 'CONTRATISTA')).toEqual([]);
  });

  it('el nombre de fantasía es opcional y alcanza el alias sin CBU', () => {
    expect(
      faltantes(
        completo({ cbu: null, aliasCbu: 'mi.alias.cbu' }),
        'CONTRATISTA',
      ),
    ).toEqual([]);
  });

  it.each([
    ['dni', { dni: null }],
    ['fechaNacimiento', { fechaNacimiento: null }],
    ['foto', { fotoArchivoId: null }],
    ['telefono', { telefono: '  ' }],
    ['cuit', { cuit: null }],
    ['condicionIva', { condicionIva: null }],
    ['banco', { banco: '' }],
    ['cuentaBancaria', { cbu: null, aliasCbu: null }],
    ['gremios', { cantidadGremios: 0 }],
    ['zona', { zona: null }],
    ['cantidadAyudantes', { cantidadAyudantes: null }],
  ] as const)('contratista sin %s', (campo, cambios) => {
    expect(faltantes(completo(cambios), 'CONTRATISTA')).toEqual([campo]);
  });

  it('cantidad de ayudantes 0 cuenta como cargada', () => {
    expect(
      faltantes(completo({ cantidadAyudantes: 0 }), 'CONTRATISTA'),
    ).toEqual([]);
  });

  it.each(['ART', 'SEGURO_RC', 'ANTECEDENTES'] as const)(
    'contratista sin el documento %s (H7)',
    (tipo) => {
      expect(
        faltantes(
          completo({
            documentos: completo().documentos.filter((d) => d.tipo !== tipo),
          }),
          'CONTRATISTA',
        ),
      ).toEqual([tipo]);
    },
  );

  it('legajo vacío de contratista: falta todo, en orden', () => {
    expect(
      faltantes(
        {
          dni: null,
          fechaNacimiento: null,
          fotoArchivoId: null,
          telefono: null,
          cuit: null,
          condicionIva: null,
          banco: null,
          cbu: null,
          aliasCbu: null,
          cantidadGremios: 0,
          zona: null,
          cantidadAyudantes: null,
          documentos: [],
        },
        'CONTRATISTA',
      ),
    ).toEqual([
      'dni',
      'fechaNacimiento',
      'foto',
      'telefono',
      'cuit',
      'condicionIva',
      'banco',
      'cuentaBancaria',
      'gremios',
      'zona',
      'cantidadAyudantes',
      'ART',
      'SEGURO_RC',
      'ANTECEDENTES',
    ]);
  });

  it('diseñador: sin documentos, gremios, zona ni ayudantes (CA-1.4)', () => {
    expect(
      faltantes(
        completo({
          cantidadGremios: 0,
          zona: null,
          cantidadAyudantes: null,
          documentos: [],
        }),
        'DISENADOR',
      ),
    ).toEqual([]);
  });

  it('diseñador: exige identidad, fiscal y bancario', () => {
    expect(
      faltantes(completo({ dni: null, cuit: null, cbu: null }), 'DISENADOR'),
    ).toEqual(['dni', 'cuit', 'cuentaBancaria']);
  });
});
