import type { OpenAPIObject } from '@nestjs/swagger';
import { CATALOGO_ERRORES, type CodigoError } from '../errores/codigos.js';
import {
  type ArchivoDeFormulario,
  type Devolucion,
  esquemasRegistrados,
} from './documentar.js';

type Operacion = {
  parameters?: unknown[];
  requestBody?: unknown;
  description?: string;
  security?: Record<string, string[]>[];
  responses: Record<string, { description: string; content?: unknown }>;
  'x-publico'?: boolean;
  'x-permiso'?: { recurso: string; accion: string };
  'x-devuelve'?: Devolucion;
  'x-codigos-error'?: CodigoError[];
  'x-archivos'?: ArchivoDeFormulario[];
};

type EsquemaObjeto = {
  type?: string;
  properties?: Record<string, unknown>;
  required?: string[];
};

const METODOS = ['get', 'post', 'put', 'patch', 'delete'] as const;

const DESCRIPCION_EXITO: Record<number, string> = {
  200: 'OK',
  201: 'Creado',
  202: 'Aceptado: se procesa en segundo plano',
  204: 'Sin contenido',
};

/** Campos extra del cuerpo Problema en algunos errores (extensiones RFC 9457). */
const EXTENSIONES: Partial<Record<CodigoError, string>> = {
  DOSFA_REQUERIDO:
    '`desafio` (para /auth/2fa/…), y `configurar: true` en el primer ingreso o `metodo` (TOTP o EMAIL)',
  CUENTA_BLOQUEADA: '`bloqueadaHasta` (fecha ISO)',
  CONTRATISTA_CON_TAREAS: '`tareas`: `[{ id, titulo, estado }]`',
  NOTIFICACION_OBLIGATORIA: '`tipo` de la notificación',
  PERMISO_NO_EDITABLE: '`perfil`, `recurso` y `accion` de la fila',
};

const describir = (c: CodigoError) => {
  const extra = EXTENSIONES[c];
  return `\`${c}\`: ${CATALOGO_ERRORES[c].titulo}${extra ? ` (incluye ${extra})` : ''}`;
};

/** Rutas sin límite de requests (las consulta la infraestructura). */
const SIN_LIMITE = new Set(['/salud']);

/**
 * Completa el documento generado por Nest (T038):
 * - publica los esquemas de respuesta registrados en Zod;
 * - pone el cuerpo de cada respuesta exitosa;
 * - documenta los errores de cada ruta, agrupados por status, con sus códigos;
 * - marca qué rutas piden el access token y qué permiso de la matriz exigen;
 * - suma los campos de archivo a los cuerpos multipart (`@ArchivoEnFormulario`).
 * Lee las extensiones `x-…` de los decoradores; deja `x-codigos-error` como
 * lista de máquina de los códigos posibles.
 */
export function completarDocumento(doc: OpenAPIObject): OpenAPIObject {
  doc.components ??= {};
  doc.components.schemas = {
    ...doc.components.schemas,
    ...esquemasRegistrados(),
  };

  for (const [ruta, item] of Object.entries(doc.paths)) {
    for (const metodo of METODOS) {
      const op = item[metodo] as Operacion | undefined;
      if (op) completarOperacion(ruta, metodo, op);
    }
  }
  return doc;
}

function completarOperacion(ruta: string, metodo: string, op: Operacion) {
  const publico = op['x-publico'] === true;
  const permiso = op['x-permiso'];
  const devuelve = op['x-devuelve'];
  delete op['x-publico'];
  delete op['x-permiso'];
  delete op['x-devuelve'];
  sumarArchivos(op);

  const codigos = new Set<CodigoError>(op['x-codigos-error'] ?? []);
  if (op.requestBody || op.parameters?.length) codigos.add('VALIDACION');
  if (!publico) {
    op.security = [{ bearer: [] }];
    codigos.add('NO_AUTENTICADO');
    // Con un token de soporte solo se lee (CA-11.3).
    if (metodo !== 'get') codigos.add('SOPORTE_SOLO_LECTURA');
  }
  if (permiso) {
    codigos.add('SIN_PERMISO');
    const texto = `Requiere el permiso \`${permiso.recurso}\` · \`${permiso.accion}\` de la matriz (RF-9).`;
    op.description = op.description ? `${op.description}\n\n${texto}` : texto;
  }
  if (!SIN_LIMITE.has(ruta)) codigos.add('DEMASIADOS_INTENTOS');
  codigos.add('ERROR_INTERNO');

  for (const estado of devuelve?.estados ?? []) {
    op.responses[String(estado)] ??= { description: '' };
  }
  for (const [estado, respuesta] of Object.entries(op.responses)) {
    const n = Number(estado);
    if (n < 200 || n >= 300) continue;
    respuesta.description ||= DESCRIPCION_EXITO[n] ?? 'OK';
    if (devuelve && n !== 204) {
      respuesta.content = {
        'application/json': {
          schema: { $ref: `#/components/schemas/${devuelve.esquema}` },
        },
      };
    }
  }

  const ordenados = [...codigos].sort();
  op['x-codigos-error'] = ordenados;
  const porEstado = new Map<number, CodigoError[]>();
  for (const c of ordenados) {
    const { status } = CATALOGO_ERRORES[c];
    porEstado.set(status, [...(porEstado.get(status) ?? []), c]);
  }
  for (const [status, lista] of [...porEstado].sort(([a], [b]) => a - b)) {
    op.responses[String(status)] = {
      description: lista.map(describir).join('. '),
      content: {
        'application/problem+json': {
          schema: { $ref: '#/components/schemas/Problema' },
        },
      },
    };
  }
}

function sumarArchivos(op: Operacion) {
  const archivos = op['x-archivos'];
  delete op['x-archivos'];
  if (!archivos?.length) return;
  const cuerpo = op.requestBody as
    { content?: Record<string, { schema?: EsquemaObjeto }> } | undefined;
  const multipart = cuerpo?.content?.['multipart/form-data'];
  if (!multipart?.schema) return;
  const esquema = multipart.schema;
  // El esquema de Zod es estricto con los campos de texto; el archivo llega aparte.
  delete (esquema as Record<string, unknown>).additionalProperties;
  esquema.properties ??= {};
  for (const a of archivos) {
    esquema.properties[a.campo] = {
      type: 'string',
      format: 'binary',
      description: a.descripcion,
    };
    if (a.requerido) esquema.required = [...(esquema.required ?? []), a.campo];
  }
}
