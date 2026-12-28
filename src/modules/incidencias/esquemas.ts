// Spec 015: cuerpos y filtros de incidencias y reclamos (plan §6.1, §6.3).
import { z } from 'zod';

const version = z.number().int().min(0);

export const tipoIncidencia = z.enum([
  'BLOQUEO_TAREA',
  'PROBLEMA_TECNICO',
  'RECLAMO_CLIENTE',
  'SEGURIDAD_VECINOS',
]);
export const criticidadIncidencia = z.enum([
  'BAJA',
  'MEDIA',
  'ALTA',
  'CRITICA',
]);
export const estadoIncidencia = z.enum([
  'ABIERTA',
  'EN_GESTION',
  'RESUELTA',
  'CERRADA',
]);

const texto = z.string().trim().min(1).max(2000);

const sinRepetidos = (ids: string[]) => new Set(ids).size === ids.length;

/** Regla 1 y H3: de 1 a 10; la lista vacía la rechaza el servicio (422 FOTO_REQUERIDA). */
const fotoIds = z
  .array(z.uuid())
  .max(10)
  .refine(sinRepetidos, 'fotos repetidas')
  .describe(
    'Fotos subidas antes por tus (incidencia-foto o reclamo-foto, entidadId = obra), de 1 a 10',
  );

const contactoExternoIds = z
  .array(z.uuid())
  .max(10)
  .refine(sinRepetidos, 'contactos repetidos')
  .describe(
    'Contactos externos del cliente o de la obra (solo la Arquitecta, H16)',
  );

const idDelCliente = z
  .uuid()
  .describe(
    'Id generado en el cliente (UUID). Con el mismo id y el mismo cuerpo, el alta devuelve el registro existente (200); con otro cuerpo, 409 ID_EN_USO',
  );

/** POST /obras/:obraId/incidencias (RF-1, CA-1.2). */
export const nuevaIncidencia = z
  .strictObject({
    id: idDelCliente,
    tipo: tipoIncidencia,
    criticidad: criticidadIncidencia,
    descripcion: texto,
    fotoIds,
    tareaId: z
      .uuid()
      .optional()
      .describe(
        'Obligatoria en un bloqueo y siempre para el contratista (su tarea, H4)',
      ),
    contactoExternoIds: contactoExternoIds.optional(),
  })
  .refine((c) => c.tipo !== 'BLOQUEO_TAREA' || c.tareaId !== undefined, {
    path: ['tareaId'],
    message: 'un bloqueo va con la tarea',
  });
export type NuevaIncidencia = z.output<typeof nuevaIncidencia>;

/** POST /obras/:obraId/reclamos (CA-1.3, CA-1.5): sin tipo ni criticidad. */
export const nuevoReclamo = z.strictObject({
  id: idDelCliente,
  descripcion: texto,
  fotoIds,
});
export type NuevoReclamo = z.output<typeof nuevoReclamo>;

/** GET /obras/:obraId/incidencias. */
export const filtroLista = z.strictObject({
  estado: estadoIncidencia.optional(),
  tipo: tipoIncidencia.optional(),
  criticidad: criticidadIncidencia.optional(),
});
export type FiltroLista = z.output<typeof filtroLista>;

/** GET /incidencias (bandeja, H14). */
export const filtroBandeja = z.strictObject({
  pendientes: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true')
    .describe(
      'Panel de pendientes: la Arquitecta, Abiertas y Resueltas (más En gestión aparte); el responsable, sus En gestión',
    ),
  obraId: z.uuid().optional(),
  estado: estadoIncidencia.optional(),
  criticidad: criticidadIncidencia.optional(),
});
export type FiltroBandeja = z.output<typeof filtroBandeja>;

/** GET …/fotos/:fotoId. */
export const filtroFoto = z.strictObject({
  miniatura: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true')
    .describe('La miniatura WebP (404 mientras se genera)'),
});
export type FiltroFoto = z.output<typeof filtroFoto>;

/** PATCH /incidencias/:id (CA-1.5, CA-6.2, H16). */
export const edicion = z
  .strictObject({
    version,
    criticidad: criticidadIncidencia.optional(),
    visibleCliente: z.boolean().optional(),
    contactoExternoIds: contactoExternoIds.optional(),
  })
  .refine(
    (c) =>
      c.criticidad !== undefined ||
      c.visibleCliente !== undefined ||
      c.contactoExternoIds !== undefined,
    'indicá qué cambiar',
  );
export type Edicion = z.output<typeof edicion>;

/** POST /incidencias/:id/asignar (CA-3.1, H8). */
export const asignacion = z.strictObject({
  version,
  responsableId: z.uuid(),
  comentario: texto.optional(),
});
export type Asignacion = z.output<typeof asignacion>;

/** POST /incidencias/:id/resolver (CA-3.2): foto y comentario interno. */
export const resolucion = z.strictObject({
  version,
  comentario: texto,
  fotoIds,
});
export type Resolucion = z.output<typeof resolucion>;

/** POST /incidencias/:id/cerrar (CA-3.3, H11). */
export const cierre = z
  .strictObject({
    version,
    comentario: texto.optional(),
    comentarioVisible: z
      .boolean()
      .optional()
      .describe('El cliente ve el comentario (H11)'),
  })
  .refine((c) => !c.comentarioVisible || c.comentario !== undefined, {
    path: ['comentario'],
    message: 'un comentario visible necesita el comentario',
  });
export type Cierre = z.output<typeof cierre>;

/** POST /incidencias/:id/reabrir (CA-3.3, CA-4.3). */
export const reapertura = z.strictObject({
  version,
  motivo: texto,
  comentarioVisible: z
    .boolean()
    .optional()
    .describe('El cliente ve el motivo (H11)'),
});
export type Reapertura = z.output<typeof reapertura>;

/** POST /incidencias/:id/adicional (CA-5.1, H15): id del presupuesto generado en el cliente. */
export const pedidoAdicional = z.strictObject({
  presupuestoId: z
    .uuid()
    .describe(
      'Id del presupuesto nuevo, generado en el cliente; si la incidencia ya tiene adicional se devuelve ese',
    ),
});
export type PedidoAdicional = z.output<typeof pedidoAdicional>;
