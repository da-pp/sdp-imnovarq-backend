// Spec 007: alcance de una tarea por perfil (Constitución II).
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { alcanza } from './acceso.js';

const u = (perfil: string, id = 'yo') => ({ id, perfil }) as UsuarioActual;

describe('Alcance de una tarea', () => {
  it('la Arquitecta ve todas', () => {
    expect(
      alcanza(u('ARQUITECTA'), {
        estado: 'PLANIFICADA',
        contratistaPrevistoId: null,
      }),
    ).toBe(true);
  });

  it('el contratista, solo las enviadas a él y vigentes (CA-2.0)', () => {
    expect(
      alcanza(u('CONTRATISTA'), {
        estado: 'ASIGNADA',
        contratistaPrevistoId: 'yo',
      }),
    ).toBe(true);
    expect(
      alcanza(u('CONTRATISTA'), {
        estado: 'PLANIFICADA',
        contratistaPrevistoId: 'yo',
      }),
    ).toBe(false);
    expect(
      alcanza(u('CONTRATISTA'), {
        estado: 'ASIGNADA',
        contratistaPrevistoId: 'otro',
      }),
    ).toBe(false);
    expect(
      alcanza(u('CONTRATISTA'), {
        estado: 'CANCELADA',
        contratistaPrevistoId: 'yo',
      }),
    ).toBe(false);
  });

  it('Administración, solo aprobadas o pagadas', () => {
    expect(
      alcanza(u('ADMINISTRACION'), {
        estado: 'APROBADA',
        contratistaPrevistoId: 'x',
      }),
    ).toBe(true);
    expect(
      alcanza(u('ADMINISTRACION'), {
        estado: 'EN_REVISION',
        contratistaPrevistoId: 'x',
      }),
    ).toBe(false);
  });

  it('cliente, contacto, diseñador y Sistema: ninguna', () => {
    for (const p of ['CLIENTE', 'CONTACTO', 'DISENADOR', 'SISTEMA'])
      expect(
        alcanza(u(p), { estado: 'APROBADA', contratistaPrevistoId: 'yo' }),
      ).toBe(false);
  });
});
