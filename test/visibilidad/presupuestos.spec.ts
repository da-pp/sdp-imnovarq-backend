// T011 (spec 003, RF-9 y RF-14): visibilidad del presupuesto en la matriz de
// base (Constitución II, permisos.md §1). El recorte por perfil de cada
// respuesta (sin costo, margen ni precio unitario) lo prueba
// test/e2e/presupuestos-visibilidad.e2e-spec.ts contra la API.
import { filasDePermisos } from '../../src/modules/permisos/matriz-base.js';

const permitido = (perfil: string, recurso: string, accion: string) =>
  filasDePermisos().find(
    (f) => f.perfil === perfil && f.recurso === recurso && f.accion === accion,
  )!.permitido;

describe('Visibilidad del presupuesto en la matriz', () => {
  it('solo la Arquitecta ve costos y márgenes, y el catálogo', () => {
    for (const recurso of [
      'presupuesto-costos',
      'catalogo-trabajos-plantillas',
    ]) {
      expect(permitido('ARQUITECTA', recurso, 'EDITAR'), recurso).toBe(true);
      for (const perfil of [
        'DISENADOR',
        'CLIENTE',
        'ADMINISTRACION',
        'CONTRATISTA',
        'SISTEMA',
      ])
        expect(permitido(perfil, recurso, 'LEER'), `${perfil} ${recurso}`).toBe(
          false,
        );
    }
  });

  it('el cliente aprueba la versión cliente; Administración la lee', () => {
    expect(permitido('CLIENTE', 'presupuesto-cliente', 'APROBAR')).toBe(true);
    expect(permitido('ADMINISTRACION', 'presupuesto-cliente', 'LEER')).toBe(
      true,
    );
    expect(permitido('ADMINISTRACION', 'presupuesto-cliente', 'APROBAR')).toBe(
      false,
    );
    expect(permitido('ADMINISTRACION', 'presupuesto-cliente', 'EDITAR')).toBe(
      false,
    );
  });

  it('el diseñador nunca ve ninguna versión del presupuesto (restricción dura)', () => {
    for (const recurso of [
      'presupuesto-costos',
      'presupuesto-cliente',
      'presupuesto-sin-precios',
    ])
      for (const accion of ['LEER', 'EDITAR', 'APROBAR'])
        expect(
          permitido('DISENADOR', recurso, accion),
          `${recurso} ${accion}`,
        ).toBe(false);
  });

  it('Sis no edita ni aprueba presupuestos', () => {
    expect(permitido('SISTEMA', 'presupuesto-cliente', 'EDITAR')).toBe(false);
    expect(permitido('SISTEMA', 'presupuesto-cliente', 'APROBAR')).toBe(false);
  });
});
