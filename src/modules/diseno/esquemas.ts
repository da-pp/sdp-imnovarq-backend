// Spec 008: cuerpos de las acciones sobre el diseño (plan §6.2).
import { z } from 'zod';

const id = z.uuid();
const version = z
  .number()
  .int()
  .min(0)
  .describe('Versión leída de la entidad (bloqueo optimista)');
const comentario = z.string().trim().min(3).max(2000);
const ambiente = z.string().trim().min(1).max(100);

export const nuevaVersion = z.strictObject({
  id: id.describe('Id generado en el cliente (idempotencia, Const. VI)'),
  ambiente,
  titulo: z.string().trim().min(1).max(150),
  notas: z.string().trim().max(2000).optional(),
});
export type NuevaVersion = z.infer<typeof nuevaVersion>;

export const edicionVersion = z.strictObject({
  version,
  titulo: z.string().trim().min(1).max(150).optional(),
  notas: z.string().trim().max(2000).nullable().optional(),
});
export type EdicionVersion = z.infer<typeof edicionVersion>;

export const publicacion = z.strictObject({
  version,
  /** CA-4.1: observaciones que esta versión corrige; pasan a Corregido. */
  resuelve: z.array(id).max(200).optional(),
});
export type Publicacion = z.infer<typeof publicacion>;

export const conVersion = z.strictObject({ version });
export type ConVersion = z.infer<typeof conVersion>;

export const devolucion = z.strictObject({ version, comentario });
export type Devolucion = z.infer<typeof devolucion>;

export const aprobacion = z.strictObject({
  version,
  /** CA-6.2: el cliente confirma después del aviso de que no hay vuelta atrás. */
  confirmo: z.literal(true),
});
export type Aprobacion = z.infer<typeof aprobacion>;

const coordenada = z.number().min(0).max(1);

export const nuevoMarcador = z.strictObject({
  id,
  archivoId: id,
  pagina: z.number().int().min(1).optional(),
  x: coordenada,
  y: coordenada,
  texto: z.string().trim().min(1).max(2000),
  adjuntoId: id.optional(),
});
export type NuevoMarcador = z.infer<typeof nuevoMarcador>;

export const nuevoMensaje = z.strictObject({
  id,
  texto: z.string().trim().min(1).max(2000),
  adjuntoId: id.optional(),
});
export type NuevoMensaje = z.infer<typeof nuevoMensaje>;

export const transicionObservacion = z.strictObject({
  version,
  accion: z.enum(['REVISAR', 'CORREGIR', 'APROBAR', 'DEVOLVER']),
  comentario: comentario.optional(),
});
export type TransicionObservacion = z.infer<typeof transicionObservacion>;

export const exclusion = z.strictObject({
  ambiente,
  motivo: z.string().trim().min(3).max(500),
  version: version.optional(),
});
export type Exclusion = z.infer<typeof exclusion>;

export const inclusion = z.strictObject({ ambienteId: id, version });
export type Inclusion = z.infer<typeof inclusion>;

export const reapertura = z.strictObject({
  ambiente,
  presupuestoAdicionalId: id,
  motivo: z.string().trim().min(3).max(500),
});
export type Reapertura = z.infer<typeof reapertura>;

export const filtroVersiones = z.strictObject({
  ambienteId: id.optional(),
  estado: z
    .enum(['BORRADOR', 'POR_LIBERAR', 'PUBLICADA', 'APROBADA', 'REEMPLAZADA'])
    .optional(),
});
export type FiltroVersiones = z.infer<typeof filtroVersiones>;

export const filtroObservaciones = z.strictObject({
  ambienteId: id.optional(),
  estado: z
    .enum(['PENDIENTE', 'EN_REVISION', 'CORREGIDO', 'APROBADO'])
    .optional(),
});
export type FiltroObservaciones = z.infer<typeof filtroObservaciones>;
