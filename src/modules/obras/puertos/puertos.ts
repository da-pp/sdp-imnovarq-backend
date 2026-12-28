import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { Moneda } from '../../../generated/prisma/enums.js';
import { tipar } from '../../../config/configuracion.module.js';

// Spec 005 (T002): lo que la obra necesita de specs posteriores. Cada puerto
// tiene una implementación segura por defecto (plan §9): las condiciones de
// inicio quedan "no cumplidas" y los montos en cero. 006, 007, 008, 009, 014 y
// 017 reemplazan el provider por el real.

export const DOCUMENTOS = 'DocumentosPort';
export const CRONOGRAMA_ARMADO = 'CronogramaArmadoPort';
export const TAREAS_ASIGNADAS = 'TareasAsignadasPort';
export const DISENO_CERRADO = 'DisenoCerradoPort';
export const COMPROMETIDO = 'ComprometidoPort';
export const CUENTA_CLIENTE = 'CuentaClientePort';
export const INCIDENCIAS_OBRA = 'IncidenciasObraPort';

/** Documentos de la obra (spec 017; CA-1.2). */
export interface DocumentosPort {
  /** Crea las carpetas fijas y archiva presupuesto, constancia de aceptación y comprobante de la seña. */
  alCrearObra(datos: {
    obraId: string;
    presupuestoId: string;
    cuotaSenaId: string;
  }): Promise<void>;
  /** 008 CA-6.4: archiva los planos y renders de un ambiente aprobado. */
  alAprobarDiseno(datos: {
    obraId: string;
    ambienteId: string;
    versionId: string;
    archivoIds: string[];
  }): Promise<void>;
}

/** Cronograma armado (spec 006; CA-5.1). */
export interface CronogramaArmadoPort {
  armado(obraId: string): Promise<boolean>;
}

/** Tareas y contratistas (spec 007; CA-3.2, CA-5.1, CA-7.2, RF-8). */
export interface TareasAsignadasPort {
  /** Todas las tareas tienen contratista y la aceptaron. */
  todasAsignadasYAceptadas(obraId: string): Promise<boolean>;
  /** Cierra como canceladas las tareas abiertas; devuelve cuántas. */
  cancelarAbiertas(obraId: string): Promise<number>;
  /** Contratistas con tareas en la obra (el equipo resultante). */
  contratistas(obraId: string): Promise<string[]>;
  /** Obras donde el contratista tiene tareas (visibilidad). */
  obrasDeContratista(usuarioId: string): Promise<string[]>;
}

/** Diseño aprobado por el cliente (spec 008; CA-5.1). */
export interface DisenoCerradoPort {
  aprobado(obraId: string): Promise<boolean>;
}

/** Montos por moneda para la liquidación de cancelación (CA-7.2). Decimales como texto. */
export type MontosObra = {
  /** Tareas aprobadas valuadas a precio de presupuesto (007). */
  ejecutado: string;
  /** Compras y encargos ya comprometidos (009, 014). */
  comprometido: string;
  /** Gastos del cliente (014). */
  gastos: string;
};

export interface ComprometidoPort {
  montos(obraId: string, moneda: Moneda): Promise<MontosObra>;
}

/**
 * Cuenta del cliente (spec 012, N-053): lo da GastosClientePuertosModule. La
 * cancelación suma `aLiquidar` al campo `gastos` de cada moneda, también en
 * las monedas que solo tienen cuenta (CA-7.2).
 */
export interface CuentaClientePort {
  /**
   * CA-7.2: positivo, el cliente debe; negativo, el estudio devuelve. Sin
   * cuentas, {}. La cancelación lo lee con su transacción, después de
   * bloquear la obra (T019).
   */
  aLiquidar(
    obraId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<Partial<Record<Moneda, string>>>;
  /** CA-7.1 (019): saldo cero y nada pendiente en todas las monedas. */
  liquidada(obraId: string): Promise<boolean>;
}

/**
 * Incidencias de obra (spec 015, plan §6.4): lo da IncidenciasPuertosModule
 * (`IncidenciasObraReal`), sin implementación nula.
 */
export interface IncidenciasObraPort {
  /** Tablero (005 CA-8.4, 015 CA-2.3): incidencias no cerradas, en total. */
  abiertas(): Promise<number>;
}

/** Sin módulo de documentos: no hay carpetas que crear todavía (N-014). */
@Injectable()
export class DocumentosNulo implements DocumentosPort {
  alCrearObra(): Promise<void> {
    return Promise.resolve();
  }
  alAprobarDiseno(): Promise<void> {
    return Promise.resolve();
  }
}

/**
 * Condiciones de specs futuras: no cumplidas, salvo con
 * OBRAS_SIMULAR_CONDICIONES en desarrollo (el entorno lo rechaza en producción).
 */
@Injectable()
export class CondicionesSimulables {
  constructor(private readonly config: ConfigService) {}

  protected get simular(): boolean {
    return tipar(this.config).get('OBRAS_SIMULAR_CONDICIONES', {
      infer: true,
    });
  }
}

@Injectable()
export class CronogramaArmadoNulo
  extends CondicionesSimulables
  implements CronogramaArmadoPort
{
  armado(): Promise<boolean> {
    return Promise.resolve(this.simular);
  }
}

@Injectable()
export class TareasAsignadasNulo
  extends CondicionesSimulables
  implements TareasAsignadasPort
{
  todasAsignadasYAceptadas(): Promise<boolean> {
    return Promise.resolve(this.simular);
  }
  cancelarAbiertas(): Promise<number> {
    return Promise.resolve(0);
  }
  contratistas(): Promise<string[]> {
    return Promise.resolve([]);
  }
  obrasDeContratista(): Promise<string[]> {
    return Promise.resolve([]);
  }
}

const CERO = '0.00';

@Injectable()
export class ComprometidoNulo implements ComprometidoPort {
  montos(): Promise<MontosObra> {
    return Promise.resolve({
      ejecutado: CERO,
      comprometido: CERO,
      gastos: CERO,
    });
  }
}

/**
 * Providers por defecto, para el módulo de obras. DISENO_CERRADO lo da la 008
 * (DisenoPuertosModule); CRONOGRAMA_ARMADO y
 * TAREAS_ASIGNADAS los da la 006 (CronogramaPuertosModule); COMPROMETIDO, la
 * 007 (TareasPuertosModule); CUENTA_CLIENTE, la 012 (GastosClientePuertosModule);
 * INCIDENCIAS_OBRA, la 015 (IncidenciasPuertosModule).
 */
export const PUERTOS_OBRAS = [
  { provide: DOCUMENTOS, useClass: DocumentosNulo },
];
