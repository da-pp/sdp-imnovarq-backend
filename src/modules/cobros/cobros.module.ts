import { Module } from '@nestjs/common';
import { CuotasService } from './cuotas/cuotas.service.js';
import {
  AVANCE_CERTIFICADO,
  AvanceCertificadoNulo,
  HITOS,
  HitosNulos,
} from './puertos/puertos.js';

/**
 * Spec 004: cobros, cuotas y recibos. Los hitos del cronograma (006) y el
 * avance certificado (007) llegan por puertos con implementación nula.
 */
@Module({
  providers: [
    CuotasService,
    { provide: HITOS, useClass: HitosNulos },
    { provide: AVANCE_CERTIFICADO, useClass: AvanceCertificadoNulo },
  ],
  exports: [CuotasService],
})
export class CobrosModule {}
