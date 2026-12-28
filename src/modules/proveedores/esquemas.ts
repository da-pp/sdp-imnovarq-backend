// Spec 014: cuerpos de proveedores (plan §6.1, H14). El CUIT llega con o sin
// guiones y se guarda con 11 dígitos; con dígito verificador inválido, 400.
import { z } from 'zod';
import { idDelCliente } from '../../common/idempotencia.js';
import { cuitValido, normalizarCuit } from './dominio/cuit.js';

const texto = (max: number) => z.string().trim().min(1).max(max);
const opcional = (max: number) => texto(max).nullable().optional();

const cuit = z
  .string()
  .trim()
  .transform((s, c) => {
    const n = normalizarCuit(s);
    if (!n || !cuitValido(n)) {
      c.addIssue({
        code: 'custom',
        message: 'CUIT inválido: 11 dígitos con dígito verificador',
      });
      return z.NEVER;
    }
    return n;
  })
  .describe('11 dígitos, con o sin guiones; se valida el dígito verificador')
  .nullable()
  .optional();

const email = z.email().max(200).nullable().optional();

export const estadoProveedor = z.enum(['ACTIVO', 'INACTIVO']);

/** POST /proveedores (CA-6.1). */
export const nuevoProveedor = z.strictObject({
  id: idDelCliente,
  nombre: texto(200),
  cuit,
  telefono: opcional(40),
  email,
  contactoExternoId: z.uuid().nullable().optional(),
  notas: opcional(1000),
});
export type NuevoProveedor = z.output<typeof nuevoProveedor>;

/** PATCH /proveedores/:id: edita, inactiva o activa con versión. */
export const edicionProveedor = z.strictObject({
  version: z.number().int().min(0),
  nombre: texto(200).optional(),
  cuit,
  telefono: opcional(40),
  email,
  contactoExternoId: z.uuid().nullable().optional(),
  notas: opcional(1000),
  estado: estadoProveedor.optional(),
});
export type EdicionProveedor = z.output<typeof edicionProveedor>;

/** GET /proveedores?estado&q. */
export const filtroProveedores = z.strictObject({
  estado: estadoProveedor.optional(),
  q: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe('Busca en el nombre'),
});
export type FiltroProveedores = z.output<typeof filtroProveedores>;
