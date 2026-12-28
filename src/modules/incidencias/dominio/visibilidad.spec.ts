import { describe, expect, it } from 'vitest';
import type { Perfil } from '../../../generated/prisma/enums.js';
import {
  alcanceLista,
  puedeVer,
  rolesEnIncidencia,
  vistaPara,
} from './visibilidad.js';

const YO = 'u-yo';
const OTRO = 'u-otro';

type Caso = {
  abiertaPor: string;
  responsableId: string | null;
  deCliente: boolean;
  visibleCliente: boolean;
};
const inc = (c: Partial<Caso> = {}): Caso => ({
  abiertaPor: OTRO,
  responsableId: null,
  deCliente: false,
  visibleCliente: false,
  ...c,
});
const yo = (perfil: Perfil) => ({ id: YO, perfil });

describe('roles en la incidencia (015, RF-6, CA-6.1 a CA-6.4)', () => {
  it.each([
    // La Arquitecta ve todas, y además puede ser responsable o autora.
    ['ARQUITECTA', inc(), ['ARQ']],
    ['ARQUITECTA', inc({ responsableId: YO }), ['ARQ', 'RESP']],
    ['ARQUITECTA', inc({ abiertaPor: YO }), ['ARQ', 'AUTOR']],
    // CA-6.4: el contratista ve las que abrió o tiene asignadas.
    ['CONTRATISTA', inc(), []],
    ['CONTRATISTA', inc({ abiertaPor: YO }), ['AUTOR']],
    ['CONTRATISTA', inc({ responsableId: YO }), ['RESP']],
    [
      'CONTRATISTA',
      inc({ abiertaPor: YO, responsableId: YO }),
      ['RESP', 'AUTOR'],
    ],
    ['CONTRATISTA', inc({ visibleCliente: true }), []],
    // CA-6.4: Administración, solo las asignadas (no abre, H2).
    ['ADMINISTRACION', inc(), []],
    ['ADMINISTRACION', inc({ responsableId: YO }), ['RESP']],
    ['ADMINISTRACION', inc({ abiertaPor: YO }), []],
    // CA-6.1 a CA-6.3 y H10: el cliente y sus contactos ven los reclamos de su lado y las visibles.
    ['CLIENTE', inc(), []],
    ['CLIENTE', inc({ deCliente: true }), ['CLI']],
    ['CLIENTE', inc({ visibleCliente: true }), ['CLI']],
    ['CONTACTO', inc({ deCliente: true, abiertaPor: OTRO }), ['CLI']],
    ['CONTACTO', inc({ visibleCliente: true }), ['CLI']],
    ['CONTACTO', inc(), []],
    // Diseñador y Sis: nada (la matriz da —).
    ['DISENADOR', inc({ visibleCliente: true, deCliente: true }), []],
    ['SISTEMA', inc({ responsableId: YO }), []],
  ] as const)('%s con %j → %j', (perfil, i, roles) => {
    expect(rolesEnIncidencia(yo(perfil), i)).toEqual(roles);
    expect(puedeVer(yo(perfil), i)).toBe(roles.length > 0);
  });

  it('un "Reclamo del cliente" cargado por la Arquitecta es interno hasta hacerlo visible (H10)', () => {
    const interno = inc({ deCliente: false });
    expect(puedeVer(yo('CLIENTE'), interno)).toBe(false);
    expect(puedeVer(yo('CLIENTE'), { ...interno, visibleCliente: true })).toBe(
      true,
    );
  });
});

describe('proyección por roles (015, plan §6.6)', () => {
  it.each([
    [['ARQ'], 'ARQ'],
    [['ARQ', 'RESP'], 'ARQ'],
    [['ARQ', 'AUTOR'], 'ARQ'],
    [['RESP'], 'INTERNA'],
    [['AUTOR'], 'INTERNA'],
    [['RESP', 'AUTOR'], 'INTERNA'],
    [['CLI'], 'CLIENTE'],
    [[], null],
  ] as const)('%j → %s', (roles, vista) => {
    expect(vistaPara(roles)).toBe(vista);
  });
});

describe('alcance de las listas (015, plan §4 filtroLista)', () => {
  it.each([
    ['ARQUITECTA', { tipo: 'TODAS' }],
    ['ADMINISTRACION', { tipo: 'RESPONSABLE', usuarioId: YO }],
    ['CONTRATISTA', { tipo: 'AUTOR_O_RESPONSABLE', usuarioId: YO }],
    ['CLIENTE', { tipo: 'CLIENTE' }],
    ['CONTACTO', { tipo: 'CLIENTE' }],
    ['DISENADOR', null],
    ['SISTEMA', null],
  ] as const)('%s → %j', (perfil, alcance) => {
    expect(alcanceLista(yo(perfil))).toEqual(alcance);
  });
});
