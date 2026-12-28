import { describe, expect, it } from 'vitest';
import type { EstadoIncidencia } from '../../../generated/prisma/enums.js';
import {
  ACCIONES_INCIDENCIA,
  type AccionIncidencia,
  type RolIncidencia,
  puedeEditar,
  siguiente,
  transicionIncidencia,
} from './estados.js';

const ESTADOS: EstadoIncidencia[] = [
  'ABIERTA',
  'EN_GESTION',
  'RESUELTA',
  'CERRADA',
];
const ACCIONES = Object.keys(ACCIONES_INCIDENCIA) as AccionIncidencia[];
const invalida = { ok: false, error: 'TRANSICION_INVALIDA' };
const sinPermiso = { ok: false, error: 'SIN_PERMISO' };

/** La máquina de estados.md (plan §14): todo lo que no está acá se rechaza. */
const PERMITIDAS: Record<string, EstadoIncidencia> = {
  'ABIERTA ASIGNAR': 'EN_GESTION',
  'EN_GESTION ASIGNAR': 'EN_GESTION', // reasignar (H8)
  'EN_GESTION RESOLVER': 'RESUELTA',
  'RESUELTA CERRAR': 'CERRADA',
  'RESUELTA REABRIR': 'EN_GESTION',
  'CERRADA REABRIR': 'EN_GESTION',
};

describe('máquina de la incidencia (015, RF-3, plan §4)', () => {
  it.each(ESTADOS.flatMap((e) => ACCIONES.map((a) => [e, a] as const)))(
    'siguiente(%s, %s)',
    (estado, accion) => {
      expect(siguiente(estado, accion)).toBe(
        PERMITIDAS[`${estado} ${accion}`] ?? null,
      );
    },
  );

  it.each([
    ['ABIERTA', 'ASIGNAR', ['ARQ'], 'EN_GESTION'],
    ['EN_GESTION', 'ASIGNAR', ['ARQ'], 'EN_GESTION'],
    ['EN_GESTION', 'RESOLVER', ['RESP'], 'RESUELTA'],
    ['EN_GESTION', 'RESOLVER', ['ARQ', 'RESP'], 'RESUELTA'], // se asignó a sí misma (H8)
    ['EN_GESTION', 'RESOLVER', ['AUTOR', 'RESP'], 'RESUELTA'],
    ['RESUELTA', 'CERRAR', ['ARQ'], 'CERRADA'],
    ['RESUELTA', 'REABRIR', ['ARQ'], 'EN_GESTION'],
    ['CERRADA', 'REABRIR', ['ARQ'], 'EN_GESTION'],
  ] as const)('%s + %s por %j → %s', (estado, accion, roles, a) => {
    expect(transicionIncidencia(estado, accion, roles)).toEqual({
      ok: true,
      a,
    });
  });

  it.each([
    ['RESUELTA', 'ASIGNAR', ['ARQ'], 'asignar una resuelta'],
    ['CERRADA', 'ASIGNAR', ['ARQ'], 'asignar una cerrada'],
    ['ABIERTA', 'RESOLVER', ['RESP'], 'resolver sin responsable'],
    ['CERRADA', 'RESOLVER', ['RESP'], 'resolver una cerrada'],
    ['RESUELTA', 'RESOLVER', ['RESP'], 'resolver dos veces'],
    ['ABIERTA', 'CERRAR', ['ARQ'], 'cerrar una abierta'],
    ['EN_GESTION', 'CERRAR', ['ARQ'], 'cerrar sin resolver'],
    ['CERRADA', 'CERRAR', ['ARQ'], 'cerrar dos veces'],
    ['ABIERTA', 'REABRIR', ['ARQ'], 'reabrir una abierta'],
    ['EN_GESTION', 'REABRIR', ['ARQ'], 'reabrir en gestión'],
  ] as const)(
    '%s + %s por %j: transición inválida (%s)',
    (estado, accion, roles, _caso) => {
      expect(transicionIncidencia(estado, accion, roles)).toEqual(invalida);
    },
  );

  it.each([
    ['ABIERTA', 'ASIGNAR', ['RESP']],
    ['ABIERTA', 'ASIGNAR', ['AUTOR']],
    ['ABIERTA', 'ASIGNAR', ['CLI']],
    ['EN_GESTION', 'RESOLVER', ['ARQ']], // la Arquitecta que no es responsable
    ['EN_GESTION', 'RESOLVER', ['AUTOR']],
    ['EN_GESTION', 'RESOLVER', ['CLI']],
    ['RESUELTA', 'CERRAR', ['RESP']],
    ['RESUELTA', 'CERRAR', ['AUTOR', 'RESP']],
    ['RESUELTA', 'CERRAR', ['CLI']],
    ['CERRADA', 'REABRIR', ['RESP']],
    ['CERRADA', 'REABRIR', ['CLI']],
    ['RESUELTA', 'CERRAR', []],
    ['CERRADA', 'ASIGNAR', ['CLI']], // el rol va antes que el estado
  ] as const)('%s + %s por %j: sin permiso', (estado, accion, roles) => {
    expect(transicionIncidencia(estado, accion, roles)).toEqual(sinPermiso);
  });

  it.each([
    [['ARQ'], true],
    [['ARQ', 'RESP'], true],
    [['RESP'], false],
    [['AUTOR'], false],
    [['CLI'], false],
    [[], false],
  ] as const)(
    'editar criticidad y visibilidad con %j: %s (CA-1.5, CA-6.2)',
    (roles, esperado) => {
      expect(puedeEditar(roles as readonly RolIncidencia[])).toBe(esperado);
    },
  );
});
