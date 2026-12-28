import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';

// Spec 007 (T002): lo que la ejecución de tareas necesita de specs que todavía
// no existen (spec §9). Cada puerto tiene una implementación nula que no
// restringe nada; 009, 010 y 015 reemplazan el provider por el real.

export const HABILITACION_CONTRATISTA = 'HabilitacionContratistaPort';
export const MATERIALES_TAREA = 'MaterialesTareaPort';
export const INCIDENCIAS_TAREA = 'IncidenciasTareaPort';

export type Habilitacion =
  | { ok: true; verificado: boolean }
  | { ok: false; verificado: true; motivo: 'ART_VENCIDA' | 'SEGURO_VENCIDO' };

/** ART y seguro vigentes (regla 7, CA-2.2) y gremio (CA-2.1): spec 010. */
export interface HabilitacionContratistaPort {
  /** `fecha` "AAAA-MM-DD": la habilitación tiene que cubrir el inicio de la tarea. */
  habilitado(usuarioId: string, fecha: string): Promise<Habilitacion>;
  /** Contratistas del gremio del rubro; null = sin gremios (todos los activos). */
  delGremio(rubroId: string | null): Promise<Set<string> | null>;
}

/** Pedidos y entregas de materiales (CA-3.2, CA-4.1): spec 009. */
export interface MaterialesTareaPort {
  /** Desde la 009, regla 2. `tx`: dentro de la transición del inicio (R1). */
  entregados(tareaId: string, tx?: Prisma.TransactionClient): Promise<boolean>;
}

/** Incidencias de bloqueo (CA-8.1, CA-8.2): spec 015. Hasta entonces, bloqueo manual (CA-8.3). */
export interface IncidenciasTareaPort {
  /** Incidencia de bloqueo abierta sobre la tarea, si la hay. */
  bloqueoAbierto(tareaId: string): Promise<{ incidenciaId: string } | null>;
}

@Injectable()
export class HabilitacionContratistaNula implements HabilitacionContratistaPort {
  habilitado(): Promise<Habilitacion> {
    return Promise.resolve({ ok: true, verificado: false });
  }
  delGremio(): Promise<Set<string> | null> {
    return Promise.resolve(null);
  }
}

@Injectable()
export class MaterialesTareaNulo implements MaterialesTareaPort {
  entregados(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

@Injectable()
export class IncidenciasTareaNulas implements IncidenciasTareaPort {
  bloqueoAbierto(): Promise<{ incidenciaId: string } | null> {
    return Promise.resolve(null);
  }
}

/** Providers por defecto del módulo de tareas. MATERIALES_TAREA lo da la 009 (MaterialesPuertosModule). */
export const PUERTOS_TAREAS = [
  {
    provide: HABILITACION_CONTRATISTA,
    useClass: HabilitacionContratistaNula,
  },
  { provide: INCIDENCIAS_TAREA, useClass: IncidenciasTareaNulas },
];
