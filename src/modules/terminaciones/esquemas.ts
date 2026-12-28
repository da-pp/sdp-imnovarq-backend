// Spec 013: cuerpos de terminaciones (plan §6.3). Montos en ARS como texto con
// hasta dos decimales (regex de cobros/comprobantes/esquemas.ts). La forma de
// las opciones (de 2 a 4, una recomendada, libre o del catálogo) la valida
// `dominio/opciones.ts` en el servicio, con 400 VALIDACION.
import { z } from 'zod';

const id = z.uuid();
const version = z.number().int().min(0);
const dia = z.iso.date();
const MONTO = /^\d{1,12}(\.\d{1,2})?$/;
const monto = z
  .string()
  .trim()
  .regex(MONTO, 'monto con hasta 2 decimales')
  .refine((m) => /[1-9]/.test(m), 'tiene que ser mayor a cero');
const idDelCliente = id.describe(
  'Id generado en el cliente (UUID). Con el mismo id y el mismo cuerpo, el alta devuelve el registro existente (200); con otro cuerpo, 409 ID_EN_USO',
);
const texto = (max: number) => z.string().trim().min(1).max(max);
const motivo = z.string().trim().min(1).max(2000);

/** Una opción: libre (foto o link) o del catálogo (producto y cantidad). */
export const nuevaOpcion = z.strictObject({
  id: id.optional().describe('Id de la opción generado en el cliente'),
  titulo: texto(200)
    .optional()
    .describe('Obligatorio en la libre; en la del catálogo, el nombre'),
  fotoId: id
    .optional()
    .describe(
      'Foto subida por tus (terminaciones-opcion-foto, entidadId = obra)',
    ),
  link: z.url().max(500).optional(),
  precioOrientativo: monto
    .optional()
    .describe('Orientativo: no cambia el presupuesto (regla 3)'),
  medidas: texto(200).optional(),
  notas: texto(1000).optional(),
  recomendada: z.boolean().default(false),
  productoId: id.optional().describe('Producto del catálogo del estudio'),
  cantidad: z
    .string()
    .trim()
    .regex(/^\d{1,8}(\.\d{1,2})?$/, 'cantidad con hasta 2 decimales')
    .optional(),
});
export type NuevaOpcion = z.infer<typeof nuevaOpcion>;

/** POST /obras/:obraId/selecciones (CA-1.1). */
export const nuevaSeleccion = z.strictObject({
  id: idDelCliente,
  ubicacion: texto(120).describe('Ítem o ambiente (H1)'),
  titulo: texto(200),
  descripcion: texto(1000).nullable().optional(),
  fechaLimite: dia.describe('Desde hoy (día de Argentina)'),
  opciones: z.array(nuevaOpcion).max(10).describe('De 2 a 4 (H2)'),
});
export type NuevaSeleccion = z.infer<typeof nuevaSeleccion>;

/** PATCH /selecciones/:id/fecha-limite (H12). */
export const prorroga = z.strictObject({ version, fechaLimite: dia });
export type Prorroga = z.infer<typeof prorroga>;

/** POST /selecciones/:id/cancelar y /reabrir: motivo obligatorio. */
export const conMotivo = z.strictObject({ version, motivo });
export type ConMotivo = z.infer<typeof conMotivo>;

/** POST /selecciones/:id/elegir (CA-2.1). */
export const eleccion = z.strictObject({ version, opcionId: id });
export type Eleccion = z.infer<typeof eleccion>;

/** POST /selecciones/:id/comentarios (H16). */
export const nuevoComentario = z.strictObject({
  id: idDelCliente,
  texto: texto(1000),
});
export type NuevoComentario = z.infer<typeof nuevoComentario>;

/** POST /selecciones/:id/compra (CA-2.3, CA-2.4, H9). */
export const compra = z.strictObject({
  version,
  estado: z.enum(['COMPRADO', 'ENTREGADO']),
  via: z
    .enum(['ESTUDIO', 'CUENTA_CLIENTE', 'COMPRA_DIRECTA', 'CATALOGO'])
    .optional()
    .describe(
      'Obligatoria al salir de Por comprar en una opción libre; en una del catálogo es CATALOGO',
    ),
});
export type Compra = z.infer<typeof compra>;

/** ?miniatura=true en las fotos. */
export const filtroFoto = z.strictObject({
  miniatura: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true')
    .describe('La miniatura WebP (404 mientras se genera)'),
});
export type FiltroFoto = z.infer<typeof filtroFoto>;
