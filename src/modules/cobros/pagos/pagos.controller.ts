import {
  Body,
  Controller,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { responderAlta } from '../../../common/idempotencia.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type ArchivoSubido,
  TAMANO_MAXIMO_COMPROBANTE,
} from '../comprobantes/comprobantes.service.js';
import * as respuestas from '../respuestas.js';
import * as e from './esquemas.js';
import { PagosService } from './pagos.service.js';

@ApiTags('cobros')
@Controller('pagos')
export class PagosController {
  constructor(private readonly pagos: PagosService) {}

  @Post()
  @Requiere('comprobantes-recibos', 'APROBAR')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('adjunto', {
      limits: { fileSize: TAMANO_MAXIMO_COMPROBANTE + 1, files: 1 },
    }),
  )
  @Devuelve(respuestas.pagoRegistrado, [201, 200])
  @Errores(
    'NO_ENCONTRADO',
    'CUOTA_NO_HABILITADA',
    'MONTO_INSUFICIENTE',
    'ARCHIVO_INVALIDO',
    'TRANSICION_INVALIDA',
    'ID_EN_USO',
  )
  @ApiBody({
    schema: {
      type: 'object',
      required: [
        'cuotaId',
        'monto',
        'moneda',
        'medio',
        'fechaAcreditacion',
        'adjunto',
      ],
      properties: {
        id: { type: 'string', format: 'uuid' },
        cuotaId: { type: 'string', format: 'uuid' },
        monto: { type: 'string', example: '150000.00' },
        moneda: { type: 'string', enum: ['ARS', 'USD'] },
        medio: { type: 'string', enum: ['TRANSFERENCIA', 'EFECTIVO'] },
        fechaAcreditacion: { type: 'string', format: 'date' },
        adjunto: {
          type: 'string',
          format: 'binary',
          description:
            'Recibo firmado (efectivo) o comprobante (transferencia): imagen o PDF, hasta 10 MB',
        },
      },
    },
  })
  @ApiOperation({
    summary:
      'Registra un pago en efectivo o transferencia sin comprobante del cliente: queda validado y con recibo (CA-4.1, CA-4.2)',
  })
  async registrar(
    @Body({ schema: e.pagoManual }) d: e.PagoManual,
    @UploadedFile() adjunto: ArchivoSubido | undefined,
    @Actual() u: UsuarioActual,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(res, await this.pagos.registrar(u, d, adjunto));
  }
}
