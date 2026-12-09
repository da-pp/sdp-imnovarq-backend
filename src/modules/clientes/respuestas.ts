import { z } from 'zod';
import {
  CondicionIva,
  EstadoCita,
  EstadoCliente,
  EstadoUsuario,
  MotivoCita,
  PermisoContacto,
  TipoCliente,
  TipoDocumento,
  TipoInmueble,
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
    actualizadoEn: fecha().describe('Última modificación (Constitución VI)'),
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

const hito = z.strictObject({
  id: z.uuid(),
  fecha: fecha(),
  estado: z.string(),
  version: z.number().int().nullable(),
  titulo: z.string(),
});

/**
 * Ficha con su historial (CA-2.1). Administración recibe solo los datos; el
 * cliente y sus contactos, sin los relevamientos.
 */
export const fichaCliente = esquema(
  'FichaCliente',
  cliente.extend({
    contactosAdicionales: z
      .array(
        z.strictObject({
          id: z.uuid(),
          usuarioId: z.uuid(),
          nombre: z.string(),
          apellido: z.string(),
          relacion: z.string().nullable(),
          permiso: z.enum(PermisoContacto),
          estado: z.enum(EstadoUsuario),
        }),
      )
      .optional(),
    citas: z
      .array(
        z.strictObject({
          id: z.uuid(),
          inicio: fecha(),
          duracionMin: z.number().int(),
          lugar: z.string().nullable(),
          link: z.string().nullable(),
          motivo: z.enum(MotivoCita),
          estado: z.enum(EstadoCita),
          citaAnteriorId: z.uuid().nullable(),
        }),
      )
      .optional(),
    relevamientos: z
      .array(
        z.strictObject({
          id: z.uuid(),
          direccion: z.string(),
          tipoInmueble: z.enum(TipoInmueble).nullable(),
          citaId: z.uuid().nullable(),
          createdAt: fecha(),
        }),
      )
      .optional(),
    presupuestos: z.array(hito).optional(),
    obras: z.array(hito).optional(),
  }),
);

export const lineaDeTiempo = esquema(
  'LineaDeTiempoCliente',
  z.strictObject({
    eventos: z.array(
      z.strictObject({
        tipo: z.enum(['CITA', 'RELEVAMIENTO', 'PRESUPUESTO', 'OBRA']),
        id: z.uuid(),
        fecha: fecha(),
        estado: z.string().nullable(),
        titulo: z.string(),
      }),
    ),
  }),
);

export const contactoAdicional = esquema(
  'ContactoAdicional',
  z.strictObject({
    id: z.uuid(),
    usuarioId: z.uuid(),
    clienteId: z.uuid(),
    nombre: z.string(),
    apellido: z.string(),
    relacion: z.string().nullable(),
    permiso: z.enum(PermisoContacto),
    estado: z.enum(EstadoUsuario),
  }),
);

export const contactoExterno = esquema(
  'ContactoExterno',
  z.strictObject({
    id: z.uuid(),
    clienteId: z.uuid().nullable(),
    obraId: z.uuid().nullable(),
    nombre: z.string(),
    rol: z.string().nullable(),
    telefono: z.string().nullable(),
    email: z.string().nullable(),
    notas: z.string().nullable(),
    createdAt: fecha(),
  }),
);

export const listaContactosExternos = esquema(
  'ListaContactosExternos',
  z.strictObject({ items: z.array(contactoExterno) }),
);
