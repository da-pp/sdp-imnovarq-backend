import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';

/** Parámetros del diseño (como N-010); pasan a parámetros del estudio con la 020. */
@Injectable()
export class ParametrosDiseno {
  constructor(private readonly config: ConfigService) {}

  /** CA-1.1b: bytes por imagen, PDF o foto de referencia. */
  get imagenMaxBytes(): number {
    return tipar(this.config).get('DISENO_IMAGEN_MAX_BYTES', { infer: true });
  }

  /** CA-1.1b: bytes por modelo (DWG, DXF, SKP). */
  get modeloMaxBytes(): number {
    return tipar(this.config).get('DISENO_MODELO_MAX_BYTES', { infer: true });
  }

  /** CA-1.1b: archivos por versión. */
  get archivosPorVersion(): number {
    return tipar(this.config).get('DISENO_ARCHIVOS_POR_VERSION', {
      infer: true,
    });
  }

  /** CA-6.5: días corridos sin respuesta antes del recordatorio. */
  get diasRecordatorio(): number {
    return tipar(this.config).get('DISENO_DIAS_RECORDATORIO', { infer: true });
  }
}
