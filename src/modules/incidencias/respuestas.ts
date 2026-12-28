// Spec 015 (plan §6.6): esquemas de respuesta (OpenAPI) por rol; todos
// strictObject.
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';
import {
  criticidadIncidencia,
  estadoIncidencia,
  tipoIncidencia,
} from './esquemas.js';

const instante = z.iso.datetime();
const momento = z.enum(['APERTURA', 'RESOLUCION']);
const perfil = z.string();
const estadoObra = z.string();

const persona = z.strictObject({ id: z.uuid(), nombre: z.string(), perfil });

const resumen = z.strictObject({
  id: z.uuid(),
  tipo: tipoIncidencia,
  criticidad: criticidadIncidencia,
  descripcion: z.string().describe('Recortada a 200'),
  estado: estadoIncidencia,
  obra: z.strictObject({ id: z.uuid(), nombre: z.string() }),
  tarea: z.strictObject({ id: z.uuid(), titulo: z.string() }).nullable(),
  responsable: persona.nullable(),
  visibleCliente: z.boolean().optional().describe('Solo para la Arquitecta'),
  deCliente: z.boolean(),
  creadaEn: instante,
  actualizadaEn: instante,
});

export const incidenciaResumen = esquema('IncidenciaResumen', resumen);

const comun = {
  id: z.uuid(),
  tipo: tipoIncidencia,
  criticidad: criticidadIncidencia,
  descripcion: z.string(),
  estado: estadoIncidencia,
  obra: z.strictObject({ id: z.uuid(), nombre: z.string() }),
  tarea: z.strictObject({ id: z.uuid(), titulo: z.string() }).nullable(),
  responsable: persona.nullable(),
  deCliente: z.boolean(),
  abiertaPor: persona,
  contactosExternos: z.array(
    z.strictObject({
      id: z.uuid(),
      nombre: z.string(),
      rol: z.string().nullable(),
      telefono: z.string().nullable(),
      email: z.string().nullable(),
    }),
  ),
  fotos: z.array(
    z.strictObject({
      id: z.uuid().describe('Id del archivo'),
      momento,
      subidaEn: instante,
    }),
  ),
  historial: z.array(
    z.strictObject({
      accion: z.enum([
        'ABRIR',
        'ASIGNAR',
        'RESOLVER',
        'CERRAR',
        'REABRIR',
        'EDITAR',
        'MIGRAR',
      ]),
      de: estadoIncidencia.nullable(),
      a: estadoIncidencia,
      comentario: z.string().nullable(),
      comentarioVisible: z.boolean(),
      responsable: z
        .strictObject({ id: z.uuid(), nombre: z.string() })
        .nullable(),
      usuario: z.strictObject({ nombre: z.string() }).nullable(),
      fecha: instante,
    }),
  ),
  migrada: z.boolean(),
  version: z.number().int(),
  creadaEn: instante,
  actualizadaEn: instante,
};

export const incidenciaArquitecta = esquema(
  'IncidenciaArquitecta',
  z.strictObject({
    ...comun,
    visibleCliente: z.boolean(),
    presupuestoAdicional: z
      .strictObject({ id: z.uuid(), numero: z.string(), estado: z.string() })
      .nullable(),
    puedo: z.strictObject({
      asignar: z.boolean(),
      resolver: z.boolean(),
      cerrar: z.boolean(),
      reabrir: z.boolean(),
      editar: z.boolean(),
      generarAdicional: z.boolean(),
      suspenderObra: z
        .boolean()
        .describe('Crítica con la obra en curso: suspender en un paso (H13)'),
    }),
  }),
);

export const incidenciaInterna = esquema(
  'IncidenciaInterna',
  z
    .strictObject({
      ...comun,
      puedo: z.strictObject({ resolver: z.boolean() }),
    })
    .describe(
      'Para el responsable o quien la abrió (contratista o Administración)',
    ),
);

export const incidenciaSegunRol = esquema(
  'IncidenciaSegunRol',
  z.union([incidenciaArquitecta, incidenciaInterna]),
);

export const incidenciasDeObra = esquema(
  'IncidenciasDeObra',
  z.strictObject({
    obra: z.strictObject({
      id: z.uuid(),
      nombre: z.string(),
      estado: estadoObra,
    }),
    incidencias: z.array(incidenciaResumen),
  }),
);

export const bandejaIncidencias = esquema(
  'BandejaIncidencias',
  z.strictObject({
    incidencias: z.array(incidenciaResumen),
    enGestion: z
      .array(incidenciaResumen)
      .optional()
      .describe('Solo la Arquitecta con pendientes=true'),
  }),
);

export const responsablesIncidencia = esquema(
  'ResponsablesIncidencia',
  z.array(z.strictObject({ usuarioId: z.uuid(), nombre: z.string(), perfil })),
);

const reclamo = z.strictObject({
  id: z.uuid(),
  tipo: tipoIncidencia,
  descripcion: z.string(),
  estado: estadoIncidencia,
  creadaEn: instante,
  resueltaEn: instante.nullable(),
  cerradaEn: instante.nullable(),
  propio: z.boolean().describe('Lo abrió alguien del lado del cliente (H10)'),
  fotos: z.array(z.strictObject({ id: z.uuid(), momento })),
  comentarios: z.array(z.strictObject({ texto: z.string(), fecha: instante })),
});

export const reclamoCliente = esquema(
  'ReclamoCliente',
  reclamo.describe('Vista reducida del cliente (CA-6.5)'),
);

export const reclamosDeObra = esquema(
  'ReclamosDeObra',
  z.strictObject({
    obra: z.strictObject({
      id: z.uuid(),
      nombre: z.string(),
      estado: estadoObra,
    }),
    puedo: z.strictObject({ abrir: z.boolean() }),
    reclamos: z.array(reclamoCliente),
  }),
);

export const adicionalIncidencia = esquema(
  'AdicionalIncidencia',
  z.strictObject({
    presupuesto: z.strictObject({ id: z.uuid(), numero: z.string() }),
  }),
);
