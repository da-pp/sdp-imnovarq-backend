/**
 * Eventos del cronograma (plan 006 §6), por el outbox. Todos tienen
 * consumidor (regla de N-022) y clave propia, salvo los de avisos, que van
 * en orden por obra.
 */
export const EVENTOS_CRONOGRAMA = {
  hitoAprobado: 'cronograma.hito-aprobado',
  tareasMovidas: 'cronograma.tareas-movidas',
  finCambiado: 'cronograma.fin-cambiado',
  feriadosCambiados: 'cronograma.feriados-cambiados',
} as const;

/** Cola de BullMQ del cronograma: el barrido diario de alertas (RF-11). */
export const COLA_CRONOGRAMA = 'cronograma';

/** Cobros habilita la cuota del hito (CA-9.2). Clave `hito-<cuotaId>`. */
export type HitoAprobado = { obraId: string; hitoId: string; cuotaId: string };

/** A los contratistas afectados (CA-11.3). Clave `cronograma-<obraId>`. */
export type TareasMovidas = {
  obraId: string;
  tareas: {
    tareaId: string;
    contratistaId: string;
    titulo: string;
    inicio: string;
    fin: string;
  }[];
};

/** Al cliente, si cambia el fin estimado (CA-11.3, CA-7.3). Clave `cronograma-<obraId>`. */
export type FinCambiado = {
  obraId: string;
  finAnterior: string | null;
  finNuevo: string | null;
  motivo: string;
};

/** Recalcular las obras con turnos en esas fechas (CA-2.1). Clave `feriados`. */
export type FeriadosCambiados = { fechas: string[] };
