import type { Response } from 'express';
import { z } from 'zod';
import { ErrorNegocio } from './errores/error-negocio.js';

/**
 * Altas con id generado en el cliente (Constitución VI, T033).
 *
 * El cliente manda el `id` (UUID) en el cuerpo y lo reutiliza en los
 * reintentos. Repetir el alta con el mismo id y el mismo cuerpo devuelve el
 * recurso existente (200); con otro cuerpo, 409 `ID_EN_USO`.
 *
 * No se usa `@nestjs/idempotency`: trabaja con la cabecera `Idempotency-Key` y
 * un almacén de respuestas aparte, y acá la garantía la da la clave primaria
 * del propio registro. Dos pedidos simultáneos con el mismo id no pueden crear
 * dos filas: el segundo INSERT choca con la clave primaria (su transacción se
 * descarta entera) y recién entonces se lee el registro ganador.
 *
 * «Mismo cuerpo» se decide comparando los campos del alta con los valores
 * guardados en el registro, normalizados igual de los dos lados (ver
 * `mismoCuerpo`). Es simple y no necesita guardar una huella del pedido; la
 * consecuencia es que si el registro se editó después del alta, repetir el
 * alta original ya no coincide y es 409 (el cliente debe tomarlo como «ya
 * creado y modificado»). Los campos que no se guardan (por ejemplo
 * `enviarConfirmacion` de la cita) no se comparan.
 */
export const idDelCliente = z
  .uuid()
  .optional()
  .describe(
    'Id generado en el cliente (UUID). Con el mismo id y el mismo cuerpo, el alta devuelve el recurso existente (200); con otro cuerpo, 409 ID_EN_USO',
  );

export type ResultadoAlta<T> = { recurso: T; existente: boolean };

/** undefined = null, fechas en ISO y claves ordenadas (jsonb no conserva el orden). */
function normalizar(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(normalizar);
  if (typeof v === 'object')
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, normalizar((v as Record<string, unknown>)[k])]),
    );
  return v;
}

/**
 * Compara el alta pedida con el registro guardado, ya proyectados a los mismos
 * campos y con los decimales en el mismo formato (eso lo hace cada módulo).
 */
export function mismoCuerpo(pedido: object, guardado: object): boolean {
  return (
    JSON.stringify(normalizar(pedido)) === JSON.stringify(normalizar(guardado))
  );
}

/**
 * Alta idempotente. `crear` hace el alta de siempre (con su transacción); si
 * el id ya existe, o si `crear` falla porque otro pedido lo usó mientras
 * tanto, se resuelve con el registro existente. Los permisos se validan antes
 * de llamar: este helper puede devolver el registro existente.
 */
export async function altaIdempotente<R, T>(o: {
  id: string | undefined;
  buscar: (id: string) => Promise<R | null>;
  igual: (registro: R) => boolean;
  publicar: (registro: R) => T | Promise<T>;
  crear: () => Promise<T>;
}): Promise<ResultadoAlta<T>> {
  const existente = async (): Promise<ResultadoAlta<T> | null> => {
    if (!o.id) return null;
    const r = await o.buscar(o.id);
    if (!r) return null;
    if (!o.igual(r)) throw new ErrorNegocio('ID_EN_USO');
    return { recurso: await o.publicar(r), existente: true };
  };
  const previo = await existente();
  if (previo) return previo;
  try {
    return { recurso: await o.crear(), existente: false };
  } catch (e) {
    // Carrera: otro pedido con el mismo id ganó entre la lectura y el INSERT.
    const ganador = await existente();
    if (ganador) return ganador;
    throw e;
  }
}

/** 201 si se creó; 200 si ya existía con el mismo cuerpo. */
export function responderAlta<T>(res: Response, r: ResultadoAlta<T>): T {
  if (r.existente) res.status(200);
  return r.recurso;
}
