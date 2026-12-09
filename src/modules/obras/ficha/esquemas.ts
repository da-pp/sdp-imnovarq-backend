import { z } from 'zod';

const texto = (max: number) => z.string().trim().min(1).max(max);
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'hora HH:MM');
const superficie = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'metros cuadrados, con hasta 2 decimales');

export const DIAS = ['LUN', 'MAR', 'MIE', 'JUE', 'VIE', 'SAB', 'DOM'] as const;

/** CA-2.3: franjas permitidas por día; recortan turnos (006) y entregas (009). */
export const franja = z
  .strictObject({
    dias: z.array(z.enum(DIAS)).min(1).max(7),
    desde: hora,
    hasta: hora,
  })
  .refine((f) => f.desde < f.hasta, {
    path: ['hasta'],
    message: 'tiene que ser después de «desde»',
  });

export const servicios = z.strictObject({
  agua: z.boolean().optional(),
  luz: z.boolean().optional(),
  gas: z.boolean().optional(),
});

/** Reglamento del edificio (CA-2.1). */
export const reglamento = z.strictObject({
  ruido: texto(500).optional(),
  cargaDescarga: texto(500).optional(),
  ascensor: texto(500).optional(),
  otras: texto(2000).optional(),
});

export const permiso = z.strictObject({
  descripcion: texto(300),
  otorgado: z.boolean(),
});

/** PATCH: solo los campos enviados; null borra los opcionales. */
export const edicionFicha = z
  .strictObject({
    direccion: texto(300),
    superficieTotal: superficie.nullable(),
    superficieIntervenir: superficie.nullable(),
    tipoInmueble: z
      .enum(['DEPARTAMENTO', 'CASA', 'OFICINA', 'LOCAL'])
      .nullable(),
    piso: texto(50).nullable(),
    ascensor: z.boolean().nullable(),
    estructura: texto(300).nullable(),
    estadoPrevio: texto(1000).nullable(),
    servicios: servicios.nullable(),
    acopio: texto(500).nullable(),
    horariosPermitidos: z.array(franja).max(14),
    /** 006, CA-2.3: franjas con ruido permitido; null = sin restricción, [] = nunca. */
    franjasRuido: z.array(franja).max(14).nullable(),
    reglamento,
    gremios: z.array(texto(100)).max(30),
    permisos: z.array(permiso).max(30),
    mesesGarantia: z.number().int().min(0).max(120),
  })
  .partial();

export type EdicionFicha = z.infer<typeof edicionFicha>;
