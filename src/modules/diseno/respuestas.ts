// Spec 008: esquemas de respuesta (OpenAPI) del diseño.
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';

const fecha = z.iso.datetime();
const estadoVersion = z.enum([
  'BORRADOR',
  'POR_LIBERAR',
  'PUBLICADA',
  'APROBADA',
  'REEMPLAZADA',
]);
const estadoAmbiente = z.enum(['ABIERTO', 'APROBADO', 'EXCLUIDO']);
const estadoObservacion = z.enum([
  'PENDIENTE',
  'EN_REVISION',
  'CORREGIDO',
  'APROBADO',
]);

const versionCorta = z.strictObject({
  id: z.uuid(),
  ambienteId: z.uuid(),
  ambiente: z.string(),
  numero: z.number().int().nullable(),
  titulo: z.string(),
  estado: estadoVersion,
  publicadaEn: fecha.nullable(),
  listaParaAprobar: z.boolean(),
  version: z.number().int(),
});

export const version = esquema(
  'VersionDiseno',
  versionCorta,
  'Versión del diseño de un ambiente',
);

export const versiones = esquema(
  'VersionesDiseno',
  z.array(versionCorta),
  'Versiones según el perfil: el cliente solo ve las que le llegaron',
);

export const archivoVersion = z.strictObject({
  id: z.uuid().describe('Id del archivo'),
  nombre: z.string(),
  mime: z.string(),
  bytes: z.number().int(),
  tipo: z.enum(['IMAGEN', 'PDF', 'MODELO']),
  paginas: z.number().int().nullable(),
  enVisor: z.boolean().describe('Imagen o PDF; los modelos solo se descargan'),
  miniatura: z.boolean(),
});

export const detalleVersion = esquema(
  'DetalleVersionDiseno',
  versionCorta.extend({
    notas: z.string().nullable(),
    archivos: z.array(archivoVersion),
    /** Solo Arq y Dis: el comentario de la última devolución (CA-2.1). */
    devolucion: z
      .strictObject({ comentario: z.string(), fecha })
      .nullable()
      .optional(),
    aprobacion: z
      .strictObject({ fecha, por: z.string(), texto: z.string() })
      .nullable(),
  }),
  'Versión con sus archivos',
);

const ambienteResumen = z.strictObject({
  id: z.uuid().nullable().describe('Null si todavía no se usó'),
  nombre: z.string(),
  estado: estadoAmbiente,
  version: z.number().int(),
  motivoExclusion: z.string().nullable().optional(),
  vigente: versionCorta.nullable().describe('La publicada o la aprobada'),
  ultima: versionCorta.nullable().describe('La última que ve el perfil'),
  observacionesAbiertas: z.number().int(),
});

export const resumen = esquema(
  'ResumenDiseno',
  z.strictObject({
    cerrado: z.boolean(),
    cerradoEn: fecha.nullable(),
    /** Si quien pide puede escribir (el contacto Solo lectura, no). */
    puedeEscribir: z.boolean(),
    ambientes: z.array(ambienteResumen),
  }),
  'Estado del diseño de la obra por ambiente',
);

const mensaje = z.strictObject({
  id: z.uuid(),
  autorId: z.uuid(),
  autor: z.string(),
  texto: z.string(),
  adjuntoId: z.uuid().nullable(),
  createdAt: fecha,
});

const marcador = z.strictObject({
  id: z.uuid(),
  versionId: z.uuid(),
  versionNumero: z.number().int().nullable(),
  ambienteId: z.uuid(),
  archivoId: z.uuid(),
  pagina: z.number().int().nullable(),
  x: z.number(),
  y: z.number(),
  numero: z.number().int(),
  rotulo: z.string().describe('1..n, o I-n en los internos'),
  interno: z.boolean(),
  estado: estadoObservacion,
  resueltoEnVersionId: z.uuid().nullable(),
  version: z.number().int(),
  mensajes: z.array(mensaje),
});

export const marcadorDiseno = esquema(
  'MarcadorDiseno',
  marcador,
  'Marcador con su hilo',
);

export const marcadores = esquema(
  'MarcadoresDiseno',
  z.array(marcador),
  'Marcadores con su hilo (el cliente no ve los internos)',
);

export const mensajeMarcador = esquema(
  'MensajeMarcador',
  mensaje,
  'Mensaje del hilo de un marcador',
);

export const ambiente = esquema(
  'AmbienteDiseno',
  z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    estado: estadoAmbiente,
    version: z.number().int(),
    disenoCerrado: z.boolean(),
  }),
  'Ambiente del diseño después de la acción',
);
