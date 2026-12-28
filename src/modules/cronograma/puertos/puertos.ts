import { Injectable } from '@nestjs/common';
import type { EstadoTarea } from '../../tareas/dominio/estados.js';

// Spec 006 (T002): lo que el cronograma necesita de specs posteriores. Cada
// puerto tiene una implementación nula que no restringe nada (plan §6): sin
// entregas no se espera material, todo contratista está disponible y no hay
// ejecución registrada. 007, 009 y 010 reemplazan el provider por el real.

export const ENTREGAS_TAREA = 'EntregasTareaPort';
export const DISPONIBILIDAD_CONTRATISTA = 'DisponibilidadContratistaPort';
export const EJECUCION_TAREAS = 'EjecucionTareasPort';
export const ENTREGAS_ENCARGO = 'EntregasEncargoPort';

/** Día "AAAA-MM-DD", sin hora ni zona. */
export type Dia = string;

/** Entregas de materiales (spec 009; CA-4.1, CA-4.2). */
export interface EntregasTareaPort {
  /** Fecha de entrega de los materiales de cada tarea; sin entrada = sin restricción. */
  fechaEntrega(tareaIds: string[]): Promise<Map<string, Dia>>;
  /** Entregas de la semana, para el calendario de la Arquitecta (CA-6.5; 009 CA-6.1). */
  entregasEntre(desde: Dia, hasta: Dia): Promise<EntregaDeSemana[]>;
}

/** Una entrega en la semana de la Arquitecta (009 CA-6.1). */
export type EntregaDeSemana = {
  entregaId: string;
  obraId: string;
  obra: string;
  fecha: Dia;
  desde: string | null;
  hasta: string | null;
  estado: 'EN_TRANSITO' | 'RECIBIDO' | 'CON_FALTANTES';
  recibe: 'CONTRATISTA' | 'ENCARGADO' | 'CLIENTE' | 'ARQUITECTA';
  descripcion: string;
};

/** Hito de entrega de un encargo a terceros en el Gantt (spec 014, CA-2.2, CA-3.3). */
export type HitoEntregaEncargo = {
  encargoId: string;
  titulo: string;
  /** El día de recepción si llegó; si no, la fecha vigente. */
  fecha: Dia;
  entregado: boolean;
  /** Tareas de instalación: de partida más las vinculadas a mano. */
  tareaIds: string[];
};

/** Una entrega de encargo en la semana de la Arquitecta (spec 014, CA-3.2). */
export type EntregaEncargoDeSemana = {
  encargoId: string;
  obraId: string;
  obra: string;
  titulo: string;
  fecha: Dia;
  desde: string | null;
  hasta: string | null;
  entregado: boolean;
};

/** Entregas de encargos a terceros (spec 014; CA-2.2, CA-3.2, CA-3.3). */
export interface EntregasEncargoPort {
  /** Primer día posible de cada tarea de instalación (día siguiente a la entrega vigente); sin entrada = sin restricción. */
  primerDia(tareaIds: string[]): Promise<Map<string, Dia>>;
  /** Hitos de entrega de la obra: los encargos con fecha. */
  hitos(obraId: string): Promise<HitoEntregaEncargo[]>;
  /** Entregas de encargo de la semana de la Arquitecta. */
  entregasEntre(desde: Dia, hasta: Dia): Promise<EntregaEncargoDeSemana[]>;
  /**
   * Si el encargo puede mover el cronograma: tiene fecha de entrega vigente
   * (no "a confirmar"), su obra tiene cronograma y tiene tareas de
   * instalación (de partida o manuales). Si no, no hay nada que recalcular.
   */
  restringeCronograma(encargoId: string): Promise<boolean>;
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
  entregasEntre(): Promise<EntregaDeSemana[]> {
    return Promise.resolve([]);
  }
}

@Injectable()
export class EntregasEncargoNulo implements EntregasEncargoPort {
  primerDia(): Promise<Map<string, Dia>> {
    return Promise.resolve(new Map());
  }
  hitos(): Promise<HitoEntregaEncargo[]> {
    return Promise.resolve([]);
  }
  entregasEntre(): Promise<EntregaEncargoDeSemana[]> {
    return Promise.resolve([]);
  }
  restringeCronograma(): Promise<boolean> {
    return Promise.resolve(false);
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

/** Providers por defecto, para el módulo del cronograma. EJECUCION_TAREAS lo da la 007 (TareasPuertosModule), ENTREGAS_TAREA la 009 (MaterialesPuertosModule) y ENTREGAS_ENCARGO la 014 (EncargosPuertosModule). */
export const PUERTOS_CRONOGRAMA = [
  {
    provide: DISPONIBILIDAD_CONTRATISTA,
    useClass: DisponibilidadContratistaNulo,
  },
];
