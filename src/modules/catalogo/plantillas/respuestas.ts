import { z } from 'zod';
import { esquema } from '../../../common/openapi/documentar.js';
import { fecha } from '../../../common/openapi/enumeraciones.js';
import {
  DisparadorCuota,
  TipoPresupuesto,
} from '../../../generated/prisma/enums.js';
import { decimal, monto } from '../respuestas.js';

export const clausula = esquema(
  'Clausula',
  z.strictObject({
    id: z.uuid(),
    titulo: z.string(),
    texto: z
      .string()
      .describe('Admite {N}, {plan}, {dias_entrega} y {meses_garantia}'),
    orden: z.number().int(),
    actualizadoEn: fecha(),
  }),
);
export const clausulas = esquema('Clausulas', z.array(clausula));

export const plantilla = esquema(
  'Plantilla',
  z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    tipo: z.enum(TipoPresupuesto),
    ambientes: z.array(
      z.strictObject({
        nombre: z.string(),
        items: z.array(
          z.strictObject({ itemCatalogoId: z.uuid(), cantidad: decimal(3) }),
        ),
      }),
    ),
    clausulaIds: z.array(z.uuid()),
    planTipo: z
      .array(
        z.strictObject({
          numero: z.number().int(),
          monto: monto.optional(),
          porcentaje: z.string().optional(),
          disparadorTipo: z.enum(DisparadorCuota),
          disparadorValor: z
            .record(z.string(), z.unknown())
            .nullable()
            .optional(),
        }),
      )
      .nullable(),
    actualizadoEn: fecha(),
  }),
);
export const plantillas = esquema('Plantillas', z.array(plantilla));
