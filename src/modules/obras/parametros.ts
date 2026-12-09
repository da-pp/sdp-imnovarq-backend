import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';

/** Parámetros de obras (N-015); pasan a parámetros del estudio con la spec 020. */
@Injectable()
export class ParametrosObras {
  constructor(private readonly config: ConfigService) {}

  /** CA-2.1: meses de garantía si el presupuesto no los fija. */
  get garantiaMeses(): number {
    return tipar(this.config).get('OBRAS_GARANTIA_MESES', { infer: true });
  }

  /** CA-4.1: días que tiene el cliente para completar el checklist. */
  get diasChecklist(): number {
    return tipar(this.config).get('OBRAS_CHECKLIST_DIAS', { infer: true });
  }
}
