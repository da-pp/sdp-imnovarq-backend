import { itemsBase, nombrePorDefecto } from './reglas.js';

describe('nombrePorDefecto (CA-1.1)', () => {
  it('tipo de inmueble y barrio, si la dirección lo trae después de una coma', () => {
    expect(nombrePorDefecto('CASA', 'Av. Cabildo 1234, Belgrano')).toBe(
      'Casa Belgrano',
    );
  });

  it('sin barrio, la calle sin la altura', () => {
    expect(nombrePorDefecto('DEPARTAMENTO', 'Calle Falsa 123 3° B')).toBe(
      'Departamento Calle Falsa',
    );
  });

  it('sin tipo de inmueble, "Obra"', () => {
    expect(nombrePorDefecto(null, 'Juramento 2100')).toBe('Obra Juramento');
  });
});

describe('itemsBase (CA-4.1)', () => {
  it('la cocina lleva sus artefactos; el lavadero, lavarropas y calefón', () => {
    expect(
      itemsBase([
        { tipo: 'COCINA', nombre: null },
        { tipo: 'OTRO', nombre: 'Lavadero' },
        { tipo: 'DORMITORIO', nombre: 'Principal' },
      ]),
    ).toEqual([
      { ambiente: 'Cocina', concepto: 'Heladera' },
      { ambiente: 'Cocina', concepto: 'Horno' },
      { ambiente: 'Cocina', concepto: 'Microondas' },
      { ambiente: 'Cocina', concepto: 'Extractor' },
      { ambiente: 'Lavadero', concepto: 'Lavarropas' },
      { ambiente: 'Lavadero', concepto: 'Calefón' },
    ]);
  });

  it('una cocina sin lavadero suma lavarropas y calefón', () => {
    expect(
      itemsBase([{ tipo: null, nombre: 'Cocina integrada' }]).map(
        (i) => i.concepto,
      ),
    ).toEqual([
      'Heladera',
      'Horno',
      'Microondas',
      'Extractor',
      'Lavarropas',
      'Calefón',
    ]);
  });

  it('dos cocinas con el mismo nombre se distinguen', () => {
    const items = itemsBase([
      { tipo: 'COCINA', nombre: null },
      { tipo: 'COCINA', nombre: null },
    ]);
    expect(new Set(items.map((i) => i.ambiente))).toEqual(
      new Set(['Cocina', 'Cocina 2']),
    );
  });
});
