import { Injectable } from '@nestjs/common';

// Spec 009: lo que materiales necesita de specs posteriores. Implementación
// nula hasta que la spec dueña reemplace el provider.

export const APROBACION_COMPRA_CLIENTE = 'AprobacionCompraClientePort';

/**
 * 012 CA-2.4: una compra que paga el cliente y supera su umbral no se registra
 * sin su aprobación previa. Lanza un ErrorNegocio si falta; la nula no exige nada.
 */
export interface AprobacionCompraClientePort {
  exigirAprobacion(
    obraId: string,
    monto: string,
    moneda: 'ARS' | 'USD',
  ): Promise<void>;
}

@Injectable()
export class AprobacionCompraClienteNula implements AprobacionCompraClientePort {
  exigirAprobacion(): Promise<void> {
    return Promise.resolve();
  }
}

export const PUERTOS_MATERIALES = [
  { provide: APROBACION_COMPRA_CLIENTE, useClass: AprobacionCompraClienteNula },
];
