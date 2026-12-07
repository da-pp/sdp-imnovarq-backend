import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CODIGOS_ERROR, type CodigoError } from './codigos.js';

export class ErrorDeCampo {
  @ApiProperty({ example: 'email' })
  campo: string;

  @ApiProperty({ example: 'Invalid email address' })
  mensaje: string;
}

/** Cuerpo de error RFC 9457 (`application/problem+json`) con código de negocio. */
export interface CuerpoProblema {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  codigo: CodigoError;
  errores?: { campo: string; mensaje: string }[];
  [extension: string]: unknown;
}

/** Esquema OpenAPI de CuerpoProblema. */
export class Problema {
  @ApiProperty({ example: 'urn:innovarq:error:VALIDACION' })
  type: string;

  @ApiProperty({ example: 'Datos inválidos' })
  title: string;

  @ApiProperty({ example: 400 })
  status: number;

  @ApiPropertyOptional()
  detail?: string;

  @ApiPropertyOptional({ example: '/api/v1/usuarios' })
  instance?: string;

  @ApiProperty({ enum: CODIGOS_ERROR, enumName: 'CodigoError' })
  codigo: CodigoError;

  @ApiPropertyOptional({ type: [ErrorDeCampo] })
  errores?: ErrorDeCampo[];
}
