import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';
import { fecha } from '../../common/openapi/enumeraciones.js';
import { EstadoItemCatalogo } from '../../generated/prisma/enums.js';

/** Decimal exacto como texto (montos con 2 decimales, cantidades con 3). */
export const decimal = (decimales: number) =>
  z
    .string()
    .regex(new RegExp(String.raw`^-?\d+\.\d{${decimales}}$`))
    .describe(`Decimal exacto con ${decimales} decimales, como texto`);
export const monto = decimal(2);

export const rubro = esquema(
  'Rubro',
  z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    etapaDefecto: z
      .string()
      .describe('Etapa que ve el cliente en el cronograma (CA-1.2)'),
    orden: z.number().int(),
    actualizadoEn: fecha(),
  }),
);

export const itemCatalogo = esquema(
  'ItemCatalogo',
  z.strictObject({
    id: z.uuid(),
    rubroId: z.uuid(),
    descripcion: z.string(),
    unidad: z.string(),
    costoMo: monto,
    precioMo: monto,
    costoMat: monto,
    precioMat: monto,
    rendimiento: decimal(3)
      .nullable()
      .describe('Cantidad por jornada de 8 h (cronograma)'),
    estado: z.enum(EstadoItemCatalogo),
    margen: monto.describe('Precio − costo (MO + materiales), CA-1.3'),
    margenPct: monto.describe('Margen sobre el precio, en %'),
    actualizadoEn: fecha(),
  }),
);

export const rubros = esquema('Rubros', z.array(rubro));
export const itemsCatalogo = esquema('ItemsCatalogo', z.array(itemCatalogo));
