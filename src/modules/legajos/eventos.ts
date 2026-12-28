/**
 * Eventos de legajos (plan 010 §6.6), por el outbox. Payloads solo con ids
 * (regla 5): nada de DNI, CUIT, CBU ni alias. Clave `legajo-<legajoId>` para
 * que vayan en orden por legajo. Consumidor: `legajos-avisos` (email, regla 7).
 */
export const EVENTOS_LEGAJOS = {
  vencimiento: 'legajos.vencimiento',
  cbuSolicitado: 'legajos.cbu-solicitado',
  cbuResuelto: 'legajos.cbu-resuelto',
} as const;

export const claveLegajo = (legajoId: string) => `legajo-${legajoId}`;

/** Momento del aviso de vencimiento de un documento (CA-3.1, CA-3.2). */
export type CuandoVence = 'D30' | 'D15' | 'DIA' | 'VENCIDO';

export type EventoVencimiento = {
  documentoId: string;
  cuando: CuandoVence;
};

export type EventoCbuSolicitado = {
  cambioId: string;
  legajoId: string;
};

export type EventoCbuResuelto = {
  cambioId: string;
  legajoId: string;
  resultado: 'CONFIRMADO' | 'RECHAZADO';
};
