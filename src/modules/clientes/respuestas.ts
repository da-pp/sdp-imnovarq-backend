import { z } from 'zod';
import {
  CondicionIva,
  EstadoCliente,
  TipoCliente,
  TipoDocumento,
} from '../../generated/prisma/enums.js';
import { esquema, pagina } from '../../common/openapi/documentar.js';
import { fecha } from '../../common/openapi/enumeraciones.js';

export const estadoCliente = esquema('EstadoCliente', z.enum(EstadoCliente));

/** Datos de la ficha: lo que ve también Administración (contacto y fiscales). */
export const cliente = esquema(
  'Cliente',
  z.strictObject({
    id: z.uuid(),
    tipo: z.enum(TipoCliente),
    nombre: z.string(),
    apellido: z.string(),
    razonSocial: z.string().nullable(),
    tipoDocumento: z.enum(TipoDocumento).nullable(),
    documento: z.string().nullable(),
    condicionIva: z.enum(CondicionIva).nullable(),
    email: z.string().nullable(),
    telefono: z.string().nullable().describe('E.164'),
    comoConocio: z.string().nullable(),
    canalPreferido: z.string().nullable(),
    horarioContacto: z.string().nullable(),
    estado: estadoCliente,
    motivoInactivacion: z.string().nullable(),
    tieneCuenta: z.boolean(),
    createdAt: fecha(),
  }),
);

export const paginaClientes = pagina('PaginaClientes', cliente);

export const duplicados = esquema(
  'ClientesDuplicados',
  z.strictObject({
    duplicados: z.array(
      z.strictObject({
        id: z.uuid(),
        nombre: z.string(),
        apellido: z.string(),
        estado: estadoCliente,
      }),
    ),
  }),
);
