import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { responderAlta } from '../../../common/idempotencia.js';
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

const binario = {
  description: 'El archivo, con su tipo (Content-Type) y nombre',
  content: { '*/*': { schema: { type: 'string', format: 'binary' } } },
};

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

  @Post(':id/validar')
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(respuestas.pagoRegistrado, [201, 200])
  @Errores(
    'NO_ENCONTRADO',
    'MONTO_INSUFICIENTE',
    'CUOTA_MODIFICADA',
    'COMPROBANTE_YA_REVISADO',
    'TRANSICION_INVALIDA',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Valida la cuota con lo recibido, que debe cubrir el total: registra el pago y emite el recibo (CA-2.2, CA-2.4). 200 si es el reintento del mismo id',
  })
  async validar(
    @Param('id', id) cuotaId: string,
    @Body({ schema: e.validacion }) v: e.Validacion,
    @Actual() u: UsuarioActual,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(res, await this.comprobantes.validar(u, cuotaId, v));
  }
}

@ApiTags('cobros')
@Controller('comprobantes')
export class RevisionComprobantesController {
  constructor(private readonly comprobantes: ComprobantesService) {}

  @Get()
  @Requiere('comprobantes-recibos', 'LEER')
  @Devuelve(respuestas.comprobantesParaRevisar)
  @ApiOperation({
    summary:
      'Comprobantes con su cliente, obra y cuota (CA-2.1); el cliente ve solo los suyos',
  })
  listar(@Query({ schema: e.filtro }) f: e.Filtro, @Actual() u: UsuarioActual) {
    return this.comprobantes.listar(u, f);
  }

  @Get(':id/archivo')
  @Requiere('comprobantes-recibos', 'LEER')
  @ApiOkResponse(binario)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'El archivo del comprobante, para el visor' })
  async archivo(
    @Param('id', id) comprobanteId: string,
    @Actual() u: UsuarioActual,
  ) {
    const { archivo, contenido, mime } = await this.comprobantes.archivo(
      u,
      comprobanteId,
    );
    return new StreamableFile(contenido, {
      type: mime,
      length: contenido.length,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(archivo.nombre)}`,
    });
  }

  @Post(':id/rechazar')
  @HttpCode(200)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(respuestas.comprobante)
  @Errores('NO_ENCONTRADO', 'COMPROBANTE_YA_REVISADO')
  @ApiOperation({
    summary:
      'Rechaza el comprobante con motivo; se avisa al cliente y, sin otros por revisar, la cuota vuelve a Habilitada (CA-2.3)',
  })
  rechazar(
    @Param('id', id) comprobanteId: string,
    @Body({ schema: e.rechazo }) r: { motivo: string },
    @Actual() u: UsuarioActual,
  ) {
    return this.comprobantes.rechazar(u, comprobanteId, r.motivo);
  }
}
