// T014 · Visibilidad de clientes, citas y relevamientos en la matriz de base
// (Constitución II; permisos.md §1 tras la clarificación ronda 2 de la 002).
// El recorte dentro del recurso (Adm solo la ficha, el cliente solo lo suyo) lo
// aplica cada módulo: test/e2e/clientes-visibilidad.e2e-spec.ts.
import { filasDePermisos } from '../../src/modules/permisos/matriz-base.js';

const RECURSO = 'clientes-citas-relevamiento';
const permitido = (perfil: string, accion: string) =>
  filasDePermisos().find(
    (f) => f.perfil === perfil && f.recurso === RECURSO && f.accion === accion,
  )!.permitido;

describe('Visibilidad de clientes, citas y relevamientos', () => {
  it('solo la Arquitecta escribe (regla 1)', () => {
    expect(permitido('ARQUITECTA', 'EDITAR')).toBe(true);
    for (const perfil of [
      'DISENADOR',
      'CLIENTE',
      'CONTACTO',
      'ADMINISTRACION',
      'CONTRATISTA',
      'SISTEMA',
    ])
      expect(permitido(perfil, 'EDITAR'), perfil).toBe(false);
  });

  it('Administración y el cliente leen; el contacto, como el cliente', () => {
    for (const perfil of ['ADMINISTRACION', 'CLIENTE', 'CONTACTO'])
      expect(permitido(perfil, 'LEER'), perfil).toBe(true);
  });

  it('Diseñador, Contratista y Sis no ven datos de clientes', () => {
    for (const perfil of ['DISENADOR', 'CONTRATISTA', 'SISTEMA'])
      expect(permitido(perfil, 'LEER'), perfil).toBe(false);
  });

  it('nadie aprueba sobre este recurso', () => {
    for (const perfil of ['ARQUITECTA', 'ADMINISTRACION', 'CLIENTE', 'SISTEMA'])
      expect(permitido(perfil, 'APROBAR'), perfil).toBe(false);
  });
});
