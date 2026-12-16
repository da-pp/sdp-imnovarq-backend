import { estadoDelDiseno } from './cierre.js';

describe('cierre del diseño (CA-6.3, H1)', () => {
  it('todos los ambientes del checklist aprobados → cerrable', () => {
    expect(
      estadoDelDiseno(
        ['Cocina', 'Baño'],
        [
          { nombre: 'Cocina', estado: 'APROBADO' },
          { nombre: 'Baño', estado: 'APROBADO' },
        ],
      ),
    ).toEqual({ cerrable: true, pendientes: [] });
  });

  it('un ambiente del checklist sin fila sigue pendiente', () => {
    expect(
      estadoDelDiseno(
        ['Cocina', 'Living'],
        [{ nombre: 'Cocina', estado: 'APROBADO' }],
      ),
    ).toEqual({ cerrable: false, pendientes: ['Living'] });
  });

  it('los excluidos ("Sin diseño") no traban el cierre', () => {
    expect(
      estadoDelDiseno(
        ['Cocina', 'Lavadero'],
        [
          { nombre: 'Cocina', estado: 'APROBADO' },
          { nombre: 'Lavadero', estado: 'EXCLUIDO' },
        ],
      ).cerrable,
    ).toBe(true);
  });

  it('hace falta al menos un ambiente aprobado', () => {
    expect(
      estadoDelDiseno(
        ['Lavadero'],
        [{ nombre: 'Lavadero', estado: 'EXCLUIDO' }],
      ).cerrable,
    ).toBe(false);
    expect(estadoDelDiseno([], []).cerrable).toBe(false);
  });

  it('un ambiente que solo tiene fila (ya no está en el checklist) también cuenta', () => {
    expect(
      estadoDelDiseno(
        ['Cocina'],
        [
          { nombre: 'Cocina', estado: 'APROBADO' },
          { nombre: 'Baño', estado: 'ABIERTO' },
        ],
      ),
    ).toEqual({ cerrable: false, pendientes: ['Baño'] });
  });

  it('un ambiente reabierto vuelve a estar pendiente', () => {
    expect(
      estadoDelDiseno(['Cocina'], [{ nombre: 'Cocina', estado: 'ABIERTO' }]),
    ).toEqual({ cerrable: false, pendientes: ['Cocina'] });
  });
});
