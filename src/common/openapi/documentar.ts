import { ApiBody, ApiExtension, ApiOkResponse } from '@nestjs/swagger';
import { z } from 'zod';
import type { CodigoError } from '../errores/codigos.js';

/**
 * Documentación de respuestas en OpenAPI (T038).
 *
 * Los esquemas de respuesta se escriben en Zod, como los de entrada, y se
 * publican con nombre en `components.schemas`. Cada ruta declara qué devuelve
 * (`@Devuelve`) y sus errores de negocio (`@Errores`); los errores comunes
 * (sesión, permiso, validación, límite de requests) los agrega
 * `completarDocumento` a partir de `@Publico()` y `@Requiere()`.
 */
const registro = z.registry<{ id: string; description?: string }>();

/** Registra un esquema de respuesta con nombre propio en el contrato. */
export function esquema<T extends z.ZodType>(
  id: string,
  schema: T,
  description?: string,
): T {
  registro.add(schema, { id, description });
  return schema;
}

/** Página con cursor: `{ items, siguienteCursor }`. */
export function pagina<T extends z.ZodType>(id: string, item: T) {
  return esquema(
    id,
    z.strictObject({
      items: z.array(item),
      siguienteCursor: z
        .string()
        .nullable()
        .describe('Cursor de la página siguiente; null si no hay más'),
    }),
  );
}

/** Los esquemas registrados, como `components.schemas` de OpenAPI 3.0. */
export function esquemasRegistrados(): Record<string, object> {
  const { schemas } = z.toJSONSchema(registro, {
    target: 'openapi-3.0',
    io: 'output',
    uri: (id) => `#/components/schemas/${id}`,
  });
  return Object.fromEntries(
    Object.entries(schemas).map(([id, s]) => {
      const {
        $schema: _s,
        $id: _i,
        id: _id,
        ...limpio
      } = s as Record<string, unknown>;
      return [id, limpio];
    }),
  );
}

const nombreDe = (schema: z.ZodType): string => {
  const id = registro.get(schema)?.id;
  if (!id) throw new Error('Esquema de respuesta sin registrar: usá esquema()');
  return id;
};

const ref = (schema: z.ZodType) => ({
  $ref: `#/components/schemas/${nombreDe(schema)}`,
});

export type Devolucion = { esquema: string; estados?: number[] };

/**
 * Cuerpo de la respuesta exitosa. `estados` agrega otros códigos 2xx con el
 * mismo cuerpo (por ejemplo, 201 cuando el login con Google crea la cuenta).
 */
export const Devuelve = (schema: z.ZodType, estados?: number[]) =>
  ApiExtension('x-devuelve', {
    esquema: nombreDe(schema),
    estados,
  } satisfies Devolucion);

/** Errores de negocio propios de la ruta (los comunes se agregan solos). */
export const Errores = (...codigos: CodigoError[]) =>
  ApiExtension('x-codigos-error', codigos);

/** Cuerpo de entrada validado a mano (no con `@Body({ schema })`). */
export const Recibe = (schema: z.ZodType) => ApiBody({ schema: ref(schema) });

/** Respuesta 200 que es un archivo binario del tipo indicado (descargas). */
export const Binario = (mime: string, description = 'El archivo') =>
  ApiOkResponse({
    description,
    content: { [mime]: { schema: { type: 'string', format: 'binary' } } },
  });

export type ArchivoDeFormulario = {
  campo: string;
  descripcion: string;
  requerido?: boolean;
};

/**
 * Campo de archivo de un cuerpo multipart validado con `@Body({ schema })`:
 * el esquema de Zod describe los campos de texto y Nest lo publica como
 * cuerpo, sin el archivo; `completarDocumento` lo suma.
 */
export const ArchivoEnFormulario = (archivo: ArchivoDeFormulario) =>
  ApiExtension('x-archivos', [archivo]);
