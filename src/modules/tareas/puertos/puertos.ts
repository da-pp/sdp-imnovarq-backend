import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
// La 010 define la habilitación y sus motivos (plan 010 §6.4); solo tipos.
import type { Habilitacion } from '../../legajos/dominio/habilitacion.js';

export type {
  Habilitacion,
  MotivoNoHabilitado,
} from '../../legajos/dominio/habilitacion.js';

// Spec 007 (T002): lo que la ejecución de tareas necesita de otras specs
// (spec §9). Cada puerto tenía una implementación nula que no restringe nada;
// la 009 (materiales) y la 010 (habilitación) ya dan el provider real. La 015
// reemplazó el puerto nulo de incidencias por BLOQUEO_TAREAS, que cumple tareas.

export const HABILITACION_CONTRATISTA = 'HabilitacionContratistaPort';
export const MATERIALES_TAREA = 'MaterialesTareaPort';

/**
 * Legajo completo y documentación vigente (regla 7, CA-2.2) y gremio (CA-2.1):
 * spec 010 (`HabilitacionContratistaReal`, LegajosPuertosModule).
 */
export interface HabilitacionContratistaPort {
  /** `fecha` "AAAA-MM-DD": la habilitación tiene que cubrir hoy y el inicio de la tarea. */
  habilitado(usuarioId: string, fecha: string): Promise<Habilitacion>;
  /**
   * Contratistas del gremio del rubro, más los que todavía no tienen gremios
   * (010 H4); null = la tarea no tiene rubro (todos los activos).
   */
  delGremio(rubroId: string | null): Promise<Set<string> | null>;
  /** En lote (Gantt y candidatos): una entrada por cada id pedido. */
  habilitados(
    usuarioIds: readonly string[],
    fecha: string,
  ): Promise<Map<string, Habilitacion>>;
}

/** Pedidos y entregas de materiales (CA-3.2, CA-4.1): spec 009. */
export interface MaterialesTareaPort {
  /** Desde la 009, regla 2. `tx`: dentro de la transición del inicio (R1). */
  entregados(tareaId: string, tx?: Prisma.TransactionClient): Promise<boolean>;
}

/**
 * Spec 015 (plan §6.4, regla 4): la incidencia `Bloqueo de tarea` bloquea y
 * desbloquea la tarea dentro de su propia transacción. Lo implementa
 * `BloqueoTareasReal` en TareasPuertosModule.
 */
export const BLOQUEO_TAREAS = 'BloqueoTareasPort';

export interface BloqueoTareasPort {
  /** 015 CA-4.1 y CA-4.3: EN_CURSO → BLOQUEADA (obra EN_CURSO); 409 TRANSICION_INVALIDA si no. */
  bloquear(
    tx: Prisma.TransactionClient,
    d: {
      tareaId: string;
      incidenciaId: string;
      motivo: string;
      usuarioId: string;
    },
  ): Promise<void>;
  /** 015 CA-4.2: cierra el bloqueo de esa incidencia; false si ya no estaba (reasignada o cancelada, H6). */
  desbloquear(
    tx: Prisma.TransactionClient,
    d: { incidenciaId: string; usuarioId: string; comentario: string | null },
  ): Promise<boolean>;
}

@Injectable()
export class MaterialesTareaNulo implements MaterialesTareaPort {
  entregados(): Promise<boolean> {
    return Promise.resolve(true);
  }
}
