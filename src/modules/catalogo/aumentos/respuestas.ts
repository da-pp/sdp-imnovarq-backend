import { z } from 'zod';
import { esquema } from '../../../common/openapi/documentar.js';
import { monto } from '../respuestas.js';
import { CAMPOS } from './esquemas.js';

export const vistaPrevia = esquema(
  'VistaPreviaAumento',
  z.strictObject({
    itemsAfectados: z.number().int(),
    ejemplos: z.array(
      z.strictObject({
        itemId: z.uuid(),
        descripcion: z.string(),
        campo: z.enum(CAMPOS),
        antes: monto,
        despues: monto,
      }),
    ),
  }),
);

export const aumentoAplicado = esquema(
  'AumentoMasivo',
  z.strictObject({
    id: z.uuid(),
    itemsAfectados: z.number().int(),
    borradoresAfectados: z
      .array(
        z.strictObject({
          id: z.uuid(),
          numero: z.string(),
          version: z.number().int(),
          codigo: z.string(),
          objeto: z.string(),
        }),
      )
      .describe(
        'Borradores con ítems del aumento: se actualizan solo si se eligen (CA-2.4)',
      ),
  }),
);

export const preciosActualizados = esquema(
  'PreciosActualizados',
  z.strictObject({ actualizados: z.array(z.uuid()) }),
);
