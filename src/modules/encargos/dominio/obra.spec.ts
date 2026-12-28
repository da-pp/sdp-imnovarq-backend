import { describe, expect, it } from 'vitest';
import type { EstadoObra } from '../../../generated/prisma/enums.js';
import {
  ESTADOS_CON_ENTREGA,
  admiteDocumentos,
  admiteInstalacion,
  admitePagoProveedor,
  admiteRecibir,
  admiteReprogramar,
} from './obra.js';

describe('estados de la obra en encargos (014, H7, plan §6.5)', () => {
  it('se programa la entrega con la obra pendiente de inicio, en curso o suspendida', () => {
    expect([...ESTADOS_CON_ENTREGA]).toEqual([
      'PENDIENTE_DE_INICIO',
      'EN_CURSO',
      'SUSPENDIDA',
    ]);
  });

  it.each([
    ['PENDIENTE_DE_INICIO', true, true],
    ['EN_CURSO', true, true],
    ['SUSPENDIDA', true, true],
    ['FINALIZADA', false, true],
    ['EN_GARANTIA', false, true],
    ['CERRADA', false, true],
    ['CANCELADA', false, false],
  ] as const)(
    '%s: reprogramar %s; recibir, instalación y documentos %s; pagos al proveedor siempre',
    (estado, reprogramar, resto) => {
      const e = estado as EstadoObra;
      expect(admiteReprogramar(e)).toBe(reprogramar);
      expect(admiteRecibir(e)).toBe(resto);
      expect(admiteInstalacion(e)).toBe(resto);
      expect(admiteDocumentos(e)).toBe(resto);
      expect(admitePagoProveedor(e)).toBe(true);
    },
  );
});
