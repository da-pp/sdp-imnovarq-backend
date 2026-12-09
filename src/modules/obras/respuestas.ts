import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';
import { fecha } from '../../common/openapi/enumeraciones.js';
import { franja, permiso, reglamento, servicios } from './ficha/esquemas.js';

const superficie = z
  .string()
  .regex(/^\d+\.\d{2}$/)
  .nullable()
  .describe('m², decimal exacto como texto');

export const archivoDeFicha = esquema(
  'ArchivoDeFicha',
  z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    mime: z.string(),
    bytes: z.number().int(),
    createdAt: fecha(),
  }),
);

/** Lo que el contratista ve de la obra (permisos §1: dirección y horarios). */
const parteContratista = {
  obraId: z.uuid(),
  direccion: z.string(),
  horariosPermitidos: z.array(franja),
  reglamento,
};

export const fichaParaContratista = esquema(
  'FichaParaContratista',
  z.strictObject(parteContratista),
);

export const fichaTecnica = esquema(
  'FichaTecnica',
  z.strictObject({
    ...parteContratista,
    superficieTotal: superficie,
    superficieIntervenir: superficie,
    tipoInmueble: z
      .enum(['DEPARTAMENTO', 'CASA', 'OFICINA', 'LOCAL'])
      .nullable(),
    piso: z.string().nullable(),
    ascensor: z.boolean().nullable(),
    estructura: z.string().nullable(),
    estadoPrevio: z.string().nullable(),
    servicios: servicios.nullable(),
    acopio: z.string().nullable(),
    gremios: z.array(z.string()),
    permisos: z.array(permiso),
    mesesGarantia: z.number().int(),
    fotos: z
      .array(archivoDeFicha)
      .describe('Fotos y adjuntos del relevamiento'),
    adjuntos: z.array(archivoDeFicha),
    updatedAt: fecha(),
  }),
  'Ficha técnica completa (Arquitecta, Administración y el diseñador de la obra). El contratista recibe FichaParaContratista.',
);

export const historialFicha = esquema(
  'HistorialFicha',
  z.array(
    z.strictObject({
      id: z.uuid(),
      campo: z.string(),
      antes: z.unknown().nullable(),
      despues: z.unknown().nullable(),
      usuarioId: z.uuid(),
      fecha: fecha(),
    }),
  ),
);
