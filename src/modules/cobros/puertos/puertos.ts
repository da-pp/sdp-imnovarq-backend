import { Injectable } from '@nestjs/common';

/** Tokens de inyección: las specs 006 y 007 reemplazan las implementaciones. */
export const HITOS = 'HitosPort';
export const AVANCE_CERTIFICADO = 'AvanceCertificadoPort';

/**
 * Hitos del cronograma (spec 006, CA-6.1): una cuota HITO_CRONOGRAMA se
 * habilita cuando la Arquitecta aprueba el hito vinculado a ella. La 006
 * avisa con un evento; el puerto sirve al barrido de respaldo.
 */
export interface HitosPort {
  /** El hito vinculado a la cuota está aprobado. */
  aprobado(cuotaId: string): Promise<boolean>;
}

/**
 * Avance certificado (spec 007, CA-9.1): tareas aprobadas ponderadas por su
 * monto en el presupuesto, en % con dos decimales ("37.50"). null = todavía
 * no hay datos para calcularlo.
 */
export interface AvanceCertificadoPort {
  avance(presupuestoId: string): Promise<string | null>;
}

/** Sin cronograma: ningún hito aprobado. */
@Injectable()
export class HitosNulos implements HitosPort {
  aprobado(_cuotaId: string): Promise<boolean> {
    return Promise.resolve(false);
  }
}

/** Sin tareas: el avance es desconocido. */
@Injectable()
export class AvanceCertificadoNulo implements AvanceCertificadoPort {
  avance(_presupuestoId: string): Promise<string | null> {
    return Promise.resolve(null);
  }
}
