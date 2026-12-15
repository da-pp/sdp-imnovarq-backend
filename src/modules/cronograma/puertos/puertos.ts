import { Injectable } from '@nestjs/common';
import type { EstadoTarea } from '../../tareas/dominio/estados.js';

// Spec 006 (T002): lo que el cronograma necesita de specs posteriores. Cada
// puerto tiene una implementación nula que no restringe nada (plan §6): sin
// entregas no se espera material, todo contratista está disponible y no hay
// ejecución registrada. 007, 009 y 010 reemplazan el provider por el real.

export const ENTREGAS_TAREA = 'EntregasTareaPort';
export const DISPONIBILIDAD_CONTRATISTA = 'DisponibilidadContratistaPort';
export const EJECUCION_TAREAS = 'EjecucionTareasPort';

/** Día "AAAA-MM-DD", sin hora ni zona. */
export type Dia = string;

/** Entregas de materiales (spec 009; CA-4.1, CA-4.2). */
export interface EntregasTareaPort {
  /** Fecha de entrega de los materiales de cada tarea; sin entrada = sin restricción. */
  fechaEntrega(tareaIds: string[]): Promise<Map<string, Dia>>;
  /** Entregas de la semana, para el calendario de la Arquitecta (CA-6.5). */
  entregasEntre(
    desde: Dia,
    hasta: Dia,
  ): Promise<{ obraId: string; fecha: Dia; descripcion: string }[]>;
}

/** Disponibilidad y legajo de contratistas (spec 010; RF-5). */
export interface DisponibilidadContratistaPort {
  disponible(usuarioId: string, fecha: Dia): Promise<boolean>;
}

/** Desde la 007, el estado de la tarea. */
export type EstadoEjecucion = EstadoTarea;

/** Ejecución de las tareas (spec 007; CA-6.1, CA-6.4, CA-8.3, CA-11.1). */
export interface EjecucionTareasPort {
  estados(tareaIds: string[]): Promise<Map<string, EstadoEjecucion>>;
  fechasReales(
    tareaIds: string[],
  ): Promise<Map<string, { inicio: Dia | null; fin: Dia | null }>>;
  /** % de avance certificado con dos decimales ("37.50"); null = sin datos. */
  avance(tareaIds: string[]): Promise<string | null>;
  /** El contratista aceptó la tarea: recién entonces ve la obra (plan 006, S3). */
  aceptadas(tareaIds: string[]): Promise<Set<string>>;
}

@Injectable()
export class EntregasTareaNulo implements EntregasTareaPort {
  fechaEntrega(): Promise<Map<string, Dia>> {
    return Promise.resolve(new Map());
  }
  entregasEntre(): Promise<
    { obraId: string; fecha: Dia; descripcion: string }[]
  > {
    return Promise.resolve([]);
  }
}

@Injectable()
export class DisponibilidadContratistaNulo implements DisponibilidadContratistaPort {
  disponible(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

@Injectable()
export class EjecucionTareasNulo implements EjecucionTareasPort {
  estados(): Promise<Map<string, EstadoEjecucion>> {
    return Promise.resolve(new Map());
  }
  fechasReales(): Promise<
    Map<string, { inicio: Dia | null; fin: Dia | null }>
  > {
    return Promise.resolve(new Map());
  }
  avance(): Promise<string | null> {
    return Promise.resolve(null);
  }
  aceptadas(): Promise<Set<string>> {
    return Promise.resolve(new Set());
  }
}

/** Providers por defecto, para el módulo del cronograma. EJECUCION_TAREAS lo da la 007 (TareasPuertosModule). */
export const PUERTOS_CRONOGRAMA = [
  { provide: ENTREGAS_TAREA, useClass: EntregasTareaNulo },
  {
    provide: DISPONIBILIDAD_CONTRATISTA,
    useClass: DisponibilidadContratistaNulo,
  },
];
