// Spec 010: cuerpos y filtros de legajos, ayudantes y cambios de CBU (plan §6.1).
// Los mensajes nombran el motivo sin repetir el valor (CA-1.1b, regla 5).
import { z } from 'zod';
import { aliasCbu, cbu } from '../../common/validacion/cbu.js';
import { cuitValido, soloDigitos } from '../../common/validacion/documento.js';
import { hoyEnArgentina } from '../cobros/disparadores/fechas.js';

const id = z.uuid();
const version = z
  .number()
  .int()
  .min(0)
  .describe('Versión leída de la entidad (bloqueo optimista)');
const texto = (max: number) => z.string().trim().min(1).max(max);

export const dni = z
  .string()
  .max(20)
  .transform(soloDigitos)
  .refine((v) => /^\d{7,8}$/.test(v), 'tiene que tener 7 u 8 dígitos');

const cuit = z
  .string()
  .max(20)
  .transform(soloDigitos)
  .refine(cuitValido, 'el CUIT no es válido');

const fechaPasada = z.iso.date().refine(
  // T033: contra el día de Argentina, no la fecha UTC del servidor.
  (d) => d <= hoyEnArgentina(new Date()).toISOString().slice(0, 10),
  'no puede ser futura',
);

/** Monotributo o responsable inscripto (CA-1.1; CHECK de la tabla). */
export const condicionIva = z.enum(['MONOTRIBUTO', 'RESPONSABLE_INSCRIPTO']);
export const tipoDocumento = z.enum(['ART', 'SEGURO_RC', 'ANTECEDENTES']);

export const filtroLegajos = z.strictObject({
  perfil: z.enum(['CONTRATISTA', 'DISENADOR']).optional(),
  pendientes: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true'))
    .describe(
      'Legajos incompletos o con documentación vencida o por vencer (CA-1.6). Para Administración, true por defecto',
    ),
  q: z.string().trim().min(1).max(100).optional(),
});
export type FiltroLegajos = z.infer<typeof filtroLegajos>;

/**
 * PATCH /legajos/{id} (Administración, CA-1.1). null borra el dato. Nombre,
 * apellido y email son de la cuenta (H1); el teléfono se guarda en la cuenta.
 */
export const edicionLegajo = z.strictObject({
  version,
  dni: dni.nullable().optional(),
  fechaNacimiento: fechaPasada.nullable().optional(),
  fotoId: id
    .nullable()
    .optional()
    .describe('Archivo subido por tus con entidad legajo-foto'),
  nombreFantasia: texto(100).nullable().optional(),
  telefono: z.string().trim().min(5).max(30).nullable().optional(),
  cuit: cuit.nullable().optional(),
  condicionIva: condicionIva.nullable().optional(),
  banco: texto(100).nullable().optional(),
  cbu: cbu.nullable().optional(),
  alias: aliasCbu.nullable().optional(),
  gremioIds: z
    .array(id)
    .max(30)
    .optional()
    .describe('Rubros del catálogo (H3); solo contratistas'),
  zona: texto(200).nullable().optional(),
  cantidadAyudantes: z.number().int().min(0).max(100).nullable().optional(),
});
export type EdicionLegajo = z.infer<typeof edicionLegajo>;

export const nuevoDocumento = z.strictObject({
  id: id.describe('Id generado en el cliente (idempotencia)'),
  tipo: tipoDocumento,
  archivoId: id.describe('Archivo subido por tus con entidad legajo-documento'),
  vencimiento: z.iso.date(),
  ayudanteId: id
    .optional()
    .describe('ART de un ayudante del contratista (H7: solo ART)'),
});
export type NuevoDocumento = z.infer<typeof nuevoDocumento>;

export const nuevoAyudante = z.strictObject({
  id: id.describe('Id generado en el cliente (idempotencia)'),
  nombre: texto(120),
  dni,
  fotoId: id
    .optional()
    .describe('Archivo subido por tus con entidad legajo-foto'),
});
export type NuevoAyudante = z.infer<typeof nuevoAyudante>;

export const edicionAyudante = z.strictObject({
  version,
  nombre: texto(120).optional(),
  dni: dni.optional(),
  fotoId: id.nullable().optional(),
});
export type EdicionAyudante = z.infer<typeof edicionAyudante>;

export const bajaAyudante = z.strictObject({ version });
export type BajaAyudante = z.infer<typeof bajaAyudante>;

/** CA-4.1, H2: el contratista edita acá solo el nombre de fantasía. */
export const edicionMiLegajo = z.strictObject({
  version,
  nombreFantasia: texto(100).nullable(),
});
export type EdicionMiLegajo = z.infer<typeof edicionMiLegajo>;

/** CA-4.2: la cuenta nueva (CBU, alias o los dos) reemplaza a la anterior. */
export const solicitudCambioCbu = z
  .strictObject({
    id: id.describe('Id generado en el cliente (idempotencia)'),
    cbu: cbu.optional(),
    alias: aliasCbu.optional(),
  })
  .refine((c) => c.cbu !== undefined || c.alias !== undefined, {
    path: ['cbu'],
    message: 'hace falta el CBU o el alias',
  });
export type SolicitudCambioCbu = z.infer<typeof solicitudCambioCbu>;

export const filtroCambiosCbu = z.strictObject({
  estado: z.enum(['PENDIENTE', 'CONFIRMADO', 'RECHAZADO']).optional(),
});
export type FiltroCambiosCbu = z.infer<typeof filtroCambiosCbu>;

export const rechazoCambioCbu = z.strictObject({
  motivo: z.string().trim().min(3).max(500),
});
export type RechazoCambioCbu = z.infer<typeof rechazoCambioCbu>;
