import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import {
  type ArchivoSubido,
  ComprobantesService,
  TAMANO_MAXIMO_COMPROBANTE,
} from './comprobantes.service.js';
import * as e from './esquemas.js';

const id = new IdPipe();

@ApiTags('cobros')
@Controller('cuotas')
export class ComprobantesController {
  constructor(private readonly comprobantes: ComprobantesService) {}

  @Get(':id/datos-transferencia')
  @Requiere('comprobantes-recibos', 'LEER')
  @Devuelve(respuestas.datosTransferencia)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'La cuota y las cuentas del estudio en su moneda para transferir (CA-1.1)',
  })
  datosTransferencia(
    @Param('id', id) cuotaId: string,
    @Actual() u: UsuarioActual,
  ) {
    return this.comprobantes.datosTransferencia(u, cuotaId);
  }

  @Post(':id/comprobantes')
  @Requiere('comprobantes-recibos', 'EDITAR')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('archivo', {
      // Un byte más que el máximo: el servicio responde ARCHIVO_INVALIDO.
      limits: { fileSize: TAMANO_MAXIMO_COMPROBANTE + 1, files: 1 },
    }),
  )
  @Devuelve(respuestas.comprobante, [201])
  @Errores(
    'NO_ENCONTRADO',
    'CUOTA_NO_HABILITADA',
    'ARCHIVO_INVALIDO',
    'PERMISO_INSUFICIENTE',
    'TRANSICION_INVALIDA',
  )
  @ApiBody({
    schema: {
      type: 'object',
      required: ['archivo', 'monto', 'fecha'],
      properties: {
        archivo: {
          type: 'string',
          format: 'binary',
          description: 'Imagen o PDF, hasta 10 MB',
        },
        monto: { type: 'string', example: '150000.00' },
        fecha: { type: 'string', format: 'date' },
      },
    },
  })
  @ApiOperation({
    summary:
      'Sube el comprobante de una transferencia; uno por transferencia, sin pagos parciales (CA-1.2 a CA-1.4)',
  })
  subir(
    @Param('id', id) cuotaId: string,
    @Body({ schema: e.subida }) datos: e.Subida,
    @UploadedFile() archivo: ArchivoSubido | undefined,
    @Actual() u: UsuarioActual,
  ) {
    return this.comprobantes.subir(u, cuotaId, datos, archivo);
  }
}
