import { SetMetadata } from '@nestjs/common';
import type { AccionPermiso } from '../../generated/prisma/enums.js';
import type { SlugRecurso } from './matriz-base.js';

export const REQUIERE = 'requiere';
export type Requisito = { recurso: SlugRecurso; accion: AccionPermiso };

/** Exige el permiso de la matriz para el perfil del usuario (RF-9). */
export const Requiere = (recurso: SlugRecurso, accion: AccionPermiso) =>
  SetMetadata(REQUIERE, { recurso, accion } satisfies Requisito);
