// Spec 014 (plan §6.1): esquemas de respuesta (OpenAPI) de proveedores.
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';

const proveedorBase = z.strictObject({
  id: z.uuid(),
  nombre: z.string(),
  cuit: z.string().nullable().describe('11 dígitos sin guiones'),
  telefono: z.string().nullable(),
  email: z.string().nullable(),
  contactoExterno: z
    .strictObject({
      id: z.uuid(),
      nombre: z.string(),
      telefono: z.string().nullable(),
      email: z.string().nullable(),
    })
    .nullable()
    .describe('Contacto externo de la 002, opcional'),
  notas: z.string().nullable(),
  estado: z.enum(['ACTIVO', 'INACTIVO']),
  enUso: z
    .boolean()
    .describe('Usado en un presupuesto o un encargo: no se borra (CA-6.2)'),
  version: z.number().int(),
});

export const proveedor = esquema(
  'ProveedorEstudio',
  proveedorBase,
  'Proveedor del estudio (CA-6.1)',
);

export const proveedores = esquema(
  'ProveedoresEstudio',
  z.array(proveedorBase),
  'Proveedores del estudio, por nombre (plan §6.1)',
);
