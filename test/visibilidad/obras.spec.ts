// T011 (spec 005, RF-8): visibilidad de la obra en la matriz de base y las
// pestañas de la carpeta por perfil. El recorte por alcance (cada uno ve solo
// sus obras) lo prueba test/e2e/obras-consultas.e2e-spec.ts contra la API.
import { filasDePermisos } from '../../src/modules/permisos/matriz-base.js';
import { pestanasPara } from '../../src/modules/obras/consultas/pestanas.js';

const permitido = (perfil: string, recurso: string, accion: string) =>
  filasDePermisos().find(
    (f) => f.perfil === perfil && f.recurso === recurso && f.accion === accion,
  )!.permitido;

describe('Visibilidad de obras en la matriz', () => {
  it('todos los perfiles de la obra la leen; solo la Arquitecta la edita', () => {
    for (const perfil of [
      'ARQUITECTA',
      'DISENADOR',
      'CLIENTE',
      'CONTACTO',
      'ADMINISTRACION',
      'CONTRATISTA',
    ])
      expect(permitido(perfil, 'obra-ficha-tecnica', 'LEER'), perfil).toBe(
        true,
      );
    expect(permitido('SISTEMA', 'obra-ficha-tecnica', 'LEER')).toBe(false);
    for (const perfil of [
      'DISENADOR',
      'CLIENTE',
      'CONTACTO',
      'ADMINISTRACION',
      'CONTRATISTA',
    ])
      expect(permitido(perfil, 'obra-ficha-tecnica', 'EDITAR'), perfil).toBe(
        false,
      );
    expect(permitido('ARQUITECTA', 'obra-ficha-tecnica', 'EDITAR')).toBe(true);
  });

  it('el dashboard global es solo de la Arquitecta (CA-8.4)', () => {
    expect(permitido('ARQUITECTA', 'dashboard-global', 'LEER')).toBe(true);
    for (const perfil of [
      'DISENADOR',
      'CLIENTE',
      'CONTACTO',
      'ADMINISTRACION',
      'CONTRATISTA',
      'SISTEMA',
    ])
      expect(permitido(perfil, 'dashboard-global', 'LEER'), perfil).toBe(false);
  });

  it('el checklist no lo ven Administración ni el contratista', () => {
    for (const perfil of ['ADMINISTRACION', 'CONTRATISTA'])
      expect(permitido(perfil, 'checklist-cliente', 'LEER'), perfil).toBe(
        false,
      );
  });
});

describe('Pestañas de la carpeta por perfil (CA-8.1, N-018)', () => {
  it('la Arquitecta ve todas; Diseño solo si la obra tiene diseño', () => {
    expect(pestanasPara('ARQUITECTA', true)).toEqual([
      'RESUMEN',
      'PRESUPUESTO',
      'DISENO',
      'CRONOGRAMA',
      'TAREAS',
      'FOTOS',
      'PAGOS',
      'MATERIALES',
      'INCIDENCIAS',
      'DOCUMENTOS',
      'CHAT',
    ]);
    expect(pestanasPara('ARQUITECTA', false)).not.toContain('DISENO');
  });

  it('el contratista no ve presupuesto ni pagos; el cliente no ve tareas ni incidencias internas', () => {
    expect(pestanasPara('CONTRATISTA', true)).not.toContain('PRESUPUESTO');
    expect(pestanasPara('CONTRATISTA', true)).not.toContain('PAGOS');
    expect(pestanasPara('CLIENTE', true)).not.toContain('TAREAS');
    expect(pestanasPara('CLIENTE', true)).not.toContain('INCIDENCIAS');
  });

  it('los contactos no ven el chat (001/RF-8); Administración no ve el diseño', () => {
    expect(pestanasPara('CLIENTE', true)).toContain('CHAT');
    expect(pestanasPara('CONTACTO', true)).not.toContain('CHAT');
    expect(pestanasPara('ADMINISTRACION', true)).not.toContain('DISENO');
    expect(pestanasPara('ADMINISTRACION', true)).toContain('PAGOS');
  });

  it('cada pestaña sale de lo que la matriz deja leer', () => {
    for (const perfil of [
      'ARQUITECTA',
      'DISENADOR',
      'CLIENTE',
      'CONTACTO',
      'ADMINISTRACION',
      'CONTRATISTA',
    ] as const) {
      const p = pestanasPara(perfil, true);
      expect(p[0], perfil).toBe('RESUMEN');
      if (p.includes('PAGOS'))
        expect(permitido(perfil, 'plan-cuotas', 'LEER'), perfil).toBe(true);
      if (p.includes('TAREAS'))
        expect(permitido(perfil, 'tareas', 'LEER'), perfil).toBe(true);
    }
  });
});
