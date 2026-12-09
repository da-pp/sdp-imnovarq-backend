import { z } from 'zod';

const dia = z.iso.date();
const id = z.uuid();
const horas = z
  .string()
  .trim()
  .regex(/^\d{1,4}(\.\d{1,2})?$/, 'horas con hasta 2 decimales')
  .refine((h) => Number(h) > 0, 'tiene que ser mayor a cero');
const modalidad = z.enum(['TURNO_MANANA', 'TURNO_TARDE', 'DIA_COMPLETO']);
const titulo = z.string().trim().min(1).max(200);

/** Plan 006 §6: un lote de cambios del Gantt, en una transacción. */
export const cambio = z.discriminatedUnion('tipo', [
  /** Mover la barra: restricción "no antes de" (null la quita). */
  z.strictObject({
    tipo: z.literal('mover'),
    tareaId: id,
    noAntesDe: dia.nullable(),
  }),
  /** Estirar o cargar la duración (CA-1.3); null = sin duración. */
  z.strictObject({
    tipo: z.literal('duracion'),
    tareaId: id,
    horas: horas.nullable(),
  }),
  z.strictObject({ tipo: z.literal('modalidad'), tareaId: id, modalidad }),
  z.strictObject({
    tipo: z.literal('ruidosa'),
    tareaId: id,
    ruidosa: z.boolean(),
  }),
  z.strictObject({
    tipo: z.literal('contratista'),
    tareaId: id,
    contratistaId: id.nullable(),
  }),
  z.strictObject({
    tipo: z.literal('crear'),
    /** Id generado por el cliente (Constitución VI). */
    id: id.optional(),
    titulo,
    etapaId: id,
    horas: horas.nullable().optional(),
    modalidad: modalidad.optional(),
  }),
  z.strictObject({ tipo: z.literal('eliminar'), tareaId: id }),
  z.strictObject({ tipo: z.literal('renombrar'), tareaId: id, titulo }),
  /** Ítems del presupuesto de la obra que pasan a esta tarea. */
  z.strictObject({
    tipo: z.literal('asignarItems'),
    tareaId: id,
    itemIds: z.array(id).min(1).max(500),
  }),
  z.strictObject({
    tipo: z.literal('dependencia'),
    predecesoraId: id,
    sucesoraId: id,
    quitar: z.boolean().optional(),
  }),
  z.strictObject({
    tipo: z.literal('crearEtapa'),
    id: id.optional(),
    nombre: titulo,
  }),
  /** CA-8.2: renombrar y mover inicio y fin de la etapa (null vuelve al de sus tareas). */
  z.strictObject({
    tipo: z.literal('etapa'),
    etapaId: id,
    nombre: titulo.optional(),
    inicio: dia.nullable().optional(),
    fin: dia.nullable().optional(),
    orden: z.number().int().min(1).max(500).optional(),
  }),
  /** CA-8.2: reagrupar. */
  z.strictObject({
    tipo: z.literal('moverTarea'),
    tareaId: id,
    etapaId: id,
    orden: z.number().int().min(1).max(5000).optional(),
  }),
  /** RF-9: hito en una tarea o una etapa, con su cuota (o null para desvincularla). */
  z.strictObject({
    tipo: z.literal('marcarHito'),
    id: id.optional(),
    tareaId: id.optional(),
    etapaId: id.optional(),
    nombre: titulo,
    cuotaId: id.nullable().optional(),
  }),
  z.strictObject({ tipo: z.literal('quitarHito'), hitoId: id }),
  /** Primer día posible, antes de iniciar la obra (plan S6). */
  z.strictObject({ tipo: z.literal('inicioPrevisto'), fecha: dia }),
]);

export type Cambio = z.infer<typeof cambio>;

export const loteDeCambios = z.strictObject({
  version: z.number().int().min(0),
  cambios: z.array(cambio).min(1).max(200),
  /** Valida y devuelve el resultado sin guardar (CA-6.2). */
  simular: z.boolean().optional(),
});

export type LoteDeCambios = z.infer<typeof loteDeCambios>;
