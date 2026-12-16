import type {
  EstadoObservacion,
  EstadoVersionDiseno,
} from '../../../generated/prisma/enums.js';
import {
  ACCIONES_VERSION,
  type AccionVersion,
  type RolDiseno,
  transicionAmbiente,
  transicionObservacion,
  transicionVersion,
  visibleParaCliente,
} from './estados.js';

const VERSIONES: EstadoVersionDiseno[] = [
  'BORRADOR',
  'POR_LIBERAR',
  'PUBLICADA',
  'APROBADA',
  'REEMPLAZADA',
];
const ROLES: RolDiseno[] = ['ARQ', 'DIS', 'CLI'];

describe('versión de diseño (plan §6.1)', () => {
  it.each([
    ['PUBLICAR_V1', 'BORRADOR', 'DIS', 'POR_LIBERAR'],
    ['PUBLICAR', 'BORRADOR', 'DIS', 'PUBLICADA'],
    ['LIBERAR', 'POR_LIBERAR', 'ARQ', 'PUBLICADA'],
    ['DEVOLVER', 'POR_LIBERAR', 'ARQ', 'BORRADOR'],
    ['APROBAR', 'PUBLICADA', 'CLI', 'APROBADA'],
    ['REEMPLAZAR', 'PUBLICADA', 'DIS', 'REEMPLAZADA'],
  ] as const)('%s desde %s por %s → %s', (accion, desde, rol, a) => {
    expect(transicionVersion(accion, desde, rol)).toEqual({ ok: true, a });
  });

  it('cualquier otro estado de origen se rechaza', () => {
    for (const accion of Object.keys(ACCIONES_VERSION) as AccionVersion[]) {
      const regla = ACCIONES_VERSION[accion];
      const rol = regla.roles[0];
      for (const e of VERSIONES.filter(
        (x) => !(regla.desde as readonly string[]).includes(x),
      ))
        expect(transicionVersion(accion, e, rol)).toEqual({
          ok: false,
          error: 'TRANSICION_INVALIDA',
        });
    }
  });

  it('cada acción solo la hace su rol (CA-2.1: el Diseñador no libera; CA-6.2: solo el cliente aprueba)', () => {
    for (const accion of Object.keys(ACCIONES_VERSION) as AccionVersion[]) {
      const regla = ACCIONES_VERSION[accion];
      for (const rol of ROLES.filter(
        (r) => !(regla.roles as readonly string[]).includes(r),
      ))
        expect(transicionVersion(accion, regla.desde[0], rol)).toEqual({
          ok: false,
          error: 'SIN_PERMISO',
        });
    }
  });

  it('Aprobada es final', () => {
    for (const accion of Object.keys(ACCIONES_VERSION) as AccionVersion[])
      expect(
        transicionVersion(accion, 'APROBADA', ACCIONES_VERSION[accion].roles[0])
          .ok,
      ).toBe(false);
  });

  it('el cliente solo ve lo que alguna vez le llegó', () => {
    expect(visibleParaCliente({ publicadaEn: null })).toBe(false);
    expect(visibleParaCliente({ publicadaEn: new Date() })).toBe(true);
  });
});

describe('observación (CA-4.1 a 4.3)', () => {
  it.each([
    ['REVISAR', 'PENDIENTE', 'DIS', false, 'EN_REVISION'],
    ['CORREGIR', 'EN_REVISION', 'DIS', false, 'CORREGIDO'],
    ['CORREGIR', 'PENDIENTE', 'DIS', false, 'CORREGIDO'],
    ['APROBAR', 'CORREGIDO', 'CLI', false, 'APROBADO'],
    ['DEVOLVER', 'CORREGIDO', 'CLI', false, 'PENDIENTE'],
    ['APROBAR', 'CORREGIDO', 'ARQ', true, 'APROBADO'],
    ['DEVOLVER', 'CORREGIDO', 'ARQ', true, 'PENDIENTE'],
  ] as const)(
    '%s desde %s por %s (interno: %s) → %s',
    (accion, desde, rol, interno, a) => {
      expect(transicionObservacion(accion, desde, rol, interno)).toEqual({
        ok: true,
        a,
      });
    },
  );

  it.each([
    ['APROBAR', 'CORREGIDO', 'DIS', false, 'SIN_PERMISO'],
    ['APROBAR', 'CORREGIDO', 'ARQ', false, 'SIN_PERMISO'],
    ['APROBAR', 'CORREGIDO', 'CLI', true, 'SIN_PERMISO'],
    ['REVISAR', 'PENDIENTE', 'CLI', false, 'SIN_PERMISO'],
    ['APROBAR', 'PENDIENTE', 'CLI', false, 'TRANSICION_INVALIDA'],
    ['REVISAR', 'CORREGIDO', 'DIS', false, 'TRANSICION_INVALIDA'],
    ['CORREGIR', 'APROBADO', 'DIS', false, 'TRANSICION_INVALIDA'],
    ['DEVOLVER', 'APROBADO', 'CLI', false, 'TRANSICION_INVALIDA'],
  ] as const)(
    '%s desde %s por %s (interno: %s) → %s',
    (accion, desde, rol, interno, error) => {
      expect(
        transicionObservacion(accion, desde as EstadoObservacion, rol, interno),
      ).toEqual({ ok: false, error });
    },
  );
});

describe('ambiente de diseño', () => {
  it.each([
    ['APROBAR', 'ABIERTO', 'CLI', 'APROBADO'],
    ['REABRIR', 'APROBADO', 'ARQ', 'ABIERTO'],
    ['REABRIR', 'EXCLUIDO', 'ARQ', 'ABIERTO'],
    ['EXCLUIR', 'ABIERTO', 'ARQ', 'EXCLUIDO'],
    ['INCLUIR', 'EXCLUIDO', 'ARQ', 'ABIERTO'],
  ] as const)('%s desde %s por %s → %s', (accion, desde, rol, a) => {
    expect(transicionAmbiente(accion, desde, rol)).toEqual({ ok: true, a });
  });

  it('aprobado no se vuelve a aprobar ni a excluir; solo la Arquitecta reabre', () => {
    expect(transicionAmbiente('APROBAR', 'APROBADO', 'CLI').ok).toBe(false);
    expect(transicionAmbiente('EXCLUIR', 'APROBADO', 'ARQ').ok).toBe(false);
    expect(transicionAmbiente('REABRIR', 'APROBADO', 'DIS')).toEqual({
      ok: false,
      error: 'SIN_PERMISO',
    });
  });
});
