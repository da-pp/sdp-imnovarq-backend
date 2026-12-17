// Spec 007: cuerpos de las acciones sobre tareas (plan §6).
import { z } from 'zod';

const id = z.uuid();
const version = z
  .number()
  .int()
  .min(0)
  .describe('Versión de la tarea leída (bloqueo optimista)');
const motivo = z.string().trim().min(3).max(1000);

export const envio = z.strictObject({
  /** Sin ids: todas las Planificada con contratista previsto (CA-2.0). */
  tareaIds: z.array(id).min(1).max(500).optional(),
});
export type Envio = z.infer<typeof envio>;

export const reasignacion = z.strictObject({
  contratistaId: id,
  motivo,
  version,
});
export type Reasignacion = z.infer<typeof reasignacion>;

const dia = z.iso.date();
const cantidad = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'cantidad con hasta 3 decimales')
  .refine((c) => Number(c) > 0, 'tiene que ser mayor a cero');

/** CA-3.2: pedidos de material en texto libre hasta la 009, o "No necesito materiales". */
export const aceptacion = z.union([
  z.strictObject({ version, sinMateriales: z.literal(true) }),
  z.strictObject({
    version,
    pedidos: z
      .array(
        z.strictObject({
          id: id.optional(),
          material: z.string().trim().min(1).max(200),
          cantidad,
          unidad: z.string().trim().min(1).max(30).optional(),
          fechaNecesaria: dia,
        }),
      )
      .min(1)
      .max(100),
  }),
]);
export type Aceptacion = z.infer<typeof aceptacion>;

export const conMotivo = z.strictObject({ version, motivo });
export type ConMotivo = z.infer<typeof conMotivo>;

export const soloVersion = z.strictObject({ version });
export type SoloVersion = z.infer<typeof soloVersion>;

export const desbloqueo = z.strictObject({
  version,
  comentario: z.string().trim().min(1).max(1000).optional(),
});
export type Desbloqueo = z.infer<typeof desbloqueo>;

export const entrega = z.strictObject({
  /** Id de la ronda generado en el cliente: reintentos idempotentes. */
  id,
  version,
  comentario: z.string().trim().min(1).max(2000),
  /** Vacío → 422 FOTO_REQUERIDA (CA-5.1), no un error de forma. */
  fotoIds: z.array(id).max(100),
});
export type Entrega = z.infer<typeof entrega>;

const nota = z.number().int().min(1).max(5);

export const aprobacion = z.strictObject({
  version,
  /** CA-6.5: fotos de la última ronda que se publican al cliente. */
  publicar: z.array(id).max(100),
  calificacion: z.strictObject({
    calidad: nota,
    puntualidad: nota,
    limpieza: nota,
  }),
});
export type Aprobacion = z.infer<typeof aprobacion>;

export const correcciones = z.strictObject({
  version,
  comentario: z.string().trim().min(3).max(2000),
});
export type Correcciones = z.infer<typeof correcciones>;
