// T003 (spec 005): máquina de estados de la obra (.sdd/base/estados.md,
// plan §4). Toda transición no listada se rechaza.
import { ErrorNegocio } from '../../src/common/errores/error-negocio.js';
import type { EstadoObra } from '../../src/generated/prisma/enums.js';
import {
  type AccionObra,
  exigeMotivo,
  puede,
  siguiente,
  TRANSICIONES_OBRA,
} from '../../src/modules/obras/estados.js';

const ESTADOS: EstadoObra[] = [
  'PENDIENTE_DE_INICIO',
  'EN_CURSO',
  'SUSPENDIDA',
  'FINALIZADA',
  'EN_GARANTIA',
  'CERRADA',
  'CANCELADA',
];

const PERMITIDAS: [EstadoObra, AccionObra, EstadoObra][] = [
  ['PENDIENTE_DE_INICIO', 'iniciar', 'EN_CURSO'],
  ['EN_CURSO', 'suspender', 'SUSPENDIDA'],
  ['SUSPENDIDA', 'reanudar', 'EN_CURSO'],
  ['PENDIENTE_DE_INICIO', 'cancelar', 'CANCELADA'],
  ['EN_CURSO', 'cancelar', 'CANCELADA'],
  ['SUSPENDIDA', 'cancelar', 'CANCELADA'],
  ['EN_CURSO', 'finalizar', 'FINALIZADA'],
  ['FINALIZADA', 'entrarEnGarantia', 'EN_GARANTIA'],
  ['EN_GARANTIA', 'cerrar', 'CERRADA'],
];

const ACCIONES = Object.keys(TRANSICIONES_OBRA) as AccionObra[];

describe('máquina de estados de la obra', () => {
  it.each(PERMITIDAS)('%s --%s--> %s', (de, accion, a) => {
    expect(puede(de, accion)).toBe(true);
    expect(siguiente(de, accion)).toBe(a);
  });

  const prohibidas = ESTADOS.flatMap((e) =>
    ACCIONES.filter(
      (accion) => !PERMITIDAS.some(([de, ac]) => de === e && ac === accion),
    ).map((accion) => [e, accion] as const),
  );

  it('cubre todas las combinaciones', () => {
    expect(prohibidas.length + PERMITIDAS.length).toBe(
      ESTADOS.length * ACCIONES.length,
    );
  });

  it.each(prohibidas)('%s no admite %s', (de, accion) => {
    expect(puede(de, accion)).toBe(false);
    expect(() => siguiente(de, accion)).toThrow(ErrorNegocio);
    try {
      siguiente(de, accion);
    } catch (e) {
      expect((e as ErrorNegocio).codigo).toBe('TRANSICION_INVALIDA');
    }
  });

  it('cancelada y cerrada son finales', () => {
    for (const accion of ACCIONES) {
      expect(puede('CANCELADA', accion)).toBe(false);
      expect(puede('CERRADA', accion)).toBe(false);
    }
  });

  it('suspender, reanudar y cancelar piden motivo (CA-6.1, CA-6.3, CA-7.1)', () => {
    expect(ACCIONES.filter(exigeMotivo).sort()).toEqual([
      'cancelar',
      'reanudar',
      'suspender',
    ]);
  });
});
