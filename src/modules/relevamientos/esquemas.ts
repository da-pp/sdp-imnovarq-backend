import { z } from 'zod';
import { idDelCliente } from '../../common/idempotencia.js';
import { TipoAmbiente, TipoInmueble } from '../../generated/prisma/enums.js';

/**
 * Decimal exacto con 2 decimales, de texto o número; viaja a Prisma como texto
 * para no pasar por float (Constitución). `enteros`: dígitos antes de la coma.
 */
const decimal = (enteros: number) =>
  z
    .union([z.string().trim(), z.number()])
    .transform((v) => String(v))
    .pipe(
      z
        .string()
        .regex(
          new RegExp(String.raw`^\d{1,${enteros}}(\.\d{1,2})?$`),
          `número positivo con hasta ${enteros} enteros y 2 decimales`,
        ),
    );
const medida = decimal(6);
const superficie = decimal(8);
const texto = (max: number) => z.string().trim().min(1).max(max);

const servicios = z
  .object({ agua: z.boolean(), luz: z.boolean(), gas: z.boolean() })
  .partial()
  .catchall(z.boolean());
const reglamento = z
  .object({
    horariosRuido: z.string().trim().max(500),
    cargaDescarga: z.string().trim().max(500),
    usoAscensor: z.string().trim().max(500),
  })
  .partial()
  .catchall(z.string().trim().max(500));

const camposRelevamiento = {
  direccion: texto(300),
  tipoInmueble: z.enum(TipoInmueble).nullable(),
  piso: z.string().trim().max(20).nullable(),
  ascensor: z.boolean().nullable(),
  superficieTotal: superficie.nullable(),
  superficieIntervenir: superficie.nullable(),
  estructura: z.string().trim().max(500).nullable(),
  estadoPrevio: z.string().trim().max(5000).nullable(),
  servicios: servicios.nullable(),
  acopio: z.string().trim().max(1000).nullable(),
  reglamento: reglamento.nullable(),
};

/** Los campos del alta que se comparan en un reintento con el mismo id (T033). */
export const CAMPOS_RELEVAMIENTO = Object.keys(
  camposRelevamiento,
) as (keyof typeof camposRelevamiento)[];

/** CA-5.1, CA-5.4. */
export const altaRelevamiento = z
  .strictObject(camposRelevamiento)
  .partial()
  .required({ direccion: true })
  .extend({
    id: idDelCliente,
    clienteId: z.uuid(),
    citaId: z.uuid().optional(),
  });

export const edicionRelevamiento = z
  .strictObject(camposRelevamiento)
  .partial()
  .refine((d) => Object.keys(d).length > 0, 'no hay cambios');

/** CA-5.2. */
export const altaAmbiente = z.strictObject({
  id: idDelCliente,
  tipo: z.enum(TipoAmbiente),
  nombre: z.string().trim().max(100).optional(),
  largo: medida.optional(),
  ancho: medida.optional(),
  alto: medida.optional(),
  observaciones: z.string().trim().max(5000).optional(),
});

export type AltaRelevamiento = z.output<typeof altaRelevamiento>;
export type EdicionRelevamiento = z.output<typeof edicionRelevamiento>;
export type AltaAmbiente = z.output<typeof altaAmbiente>;
