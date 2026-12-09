// T015 (spec 004, RF-1, RF-11): visibilidad de cobros en la matriz de base
// (Constitución II, permisos.md). El recorte del cliente a lo suyo lo prueba
// test/e2e/cobros-visibilidad.e2e-spec.ts contra la API.
import { filasDePermisos } from '../../src/modules/permisos/matriz-base.js';

const permitido = (perfil: string, recurso: string, accion: string) =>
  filasDePermisos().find(
    (f) => f.perfil === perfil && f.recurso === recurso && f.accion === accion,
  )!.permitido;

describe('Visibilidad de cobros en la matriz', () => {
  it('Sistema, diseñador y contratista no ven cuotas, comprobantes ni recibos', () => {
    for (const recurso of ['comprobantes-recibos', 'plan-cuotas'])
      for (const perfil of ['SISTEMA', 'DISENADOR', 'CONTRATISTA'])
        for (const accion of ['LEER', 'EDITAR', 'APROBAR'])
          expect(
            permitido(perfil, recurso, accion),
            `${perfil} ${recurso} ${accion}`,
          ).toBe(false);
  });

  it('el cliente y sus contactos suben comprobantes y leen; no validan', () => {
    for (const perfil of ['CLIENTE', 'CONTACTO']) {
      expect(permitido(perfil, 'comprobantes-recibos', 'LEER')).toBe(true);
      expect(permitido(perfil, 'comprobantes-recibos', 'EDITAR')).toBe(true);
      expect(permitido(perfil, 'comprobantes-recibos', 'APROBAR')).toBe(false);
      expect(permitido(perfil, 'plan-cuotas', 'EDITAR')).toBe(false);
    }
  });

  it('Administración valida y la Arquitecta solo lee los cobros', () => {
    expect(permitido('ADMINISTRACION', 'comprobantes-recibos', 'APROBAR')).toBe(
      true,
    );
    expect(permitido('ADMINISTRACION', 'comprobantes-recibos', 'EDITAR')).toBe(
      false,
    );
    expect(permitido('ARQUITECTA', 'comprobantes-recibos', 'LEER')).toBe(true);
    expect(permitido('ARQUITECTA', 'comprobantes-recibos', 'APROBAR')).toBe(
      false,
    );
    expect(permitido('ARQUITECTA', 'plan-cuotas', 'EDITAR')).toBe(true);
  });
});
