import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import {
  type ArchivoSubido,
  TAMANO_MAXIMO_COMPROBANTE,
} from '../../cobros/comprobantes/comprobantes.service.js';
import { CancelacionObras } from './cancelacion.service.js';
import { LiquidacionObras } from './liquidacion.service.js';

const id = new IdPipe();

export const cancelacion = z.strictObject({
  version: z.number().int().min(0),
  motivo: z.string().trim().min(1).max(1000),
});
export const confirmacion = z.strictObject({ moneda: z.enum(['ARS', 'USD']) });
/** T036: campos del formulario multipart de la devolución. */
export const devolucion = z.object({
  moneda: z.enum(['ARS', 'USD']),
  medio: z.enum(['TRANSFERENCIA', 'EFECTIVO']),
  fecha: z.iso.date(),
});

@ApiTags('obras')
@Controller('obras')
export class CancelacionController {
  constructor(
    private readonly cancelacion: CancelacionObras,
    private readonly liquidaciones: LiquidacionObras,
  ) {}

  @Post(':id/cancelar')
  @HttpCode(200)
  @Requiere('obra-ficha-tecnica', 'EDITAR')
  @Devuelve(respuestas.obra)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA', 'OBRA_MODIFICADA')
  @ApiOperation({
    summary:
      'Cancela la obra antes de finalizarla, con motivo (CA-7.1): cierra las tareas abiertas, avisa a todos y propone el saldo por moneda (CA-7.2)',
  })
  cancelar(
    @Param('id', id) obraId: string,
    @Body({ schema: cancelacion }) d: z.infer<typeof cancelacion>,
    @Actual() u: UsuarioActual,
  ) {
    return this.cancelacion.cancelar(u, obraId, d);
  }

  @Get(':id/liquidacion-cancelacion')
  @Requiere('plan-cuotas', 'LEER')
  @Devuelve(respuestas.liquidaciones)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'El saldo con el cliente por moneda de una obra cancelada (vacío si no se canceló)',
  })
  liquidacion(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.liquidaciones.ver(u, obraId);
  }

  @Post(':id/liquidacion-cancelacion/confirmar')
  @HttpCode(200)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(respuestas.liquidacion)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Administración confirma el saldo propuesto de una moneda (CA-7.2): si el cliente debe, se crea la cuota «Saldo por cancelación»; con saldo cero queda saldada (T036). Repetir no cambia nada',
  })
  confirmar(
    @Param('id', id) obraId: string,
    @Body({ schema: confirmacion }) d: z.infer<typeof confirmacion>,
    @Actual() u: UsuarioActual,
  ) {
    return this.liquidaciones.confirmar(u, obraId, d.moneda);
  }

  @Post(':id/liquidacion-cancelacion/devolucion')
  @Requiere('comprobantes-recibos', 'APROBAR')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('adjunto', {
      limits: { fileSize: TAMANO_MAXIMO_COMPROBANTE + 1, files: 1 },
    }),
  )
  @Devuelve(respuestas.liquidacion, [201])
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA', 'ARCHIVO_INVALIDO')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['moneda', 'medio', 'fecha', 'adjunto'],
      properties: {
        moneda: { type: 'string', enum: ['ARS', 'USD'] },
        medio: { type: 'string', enum: ['TRANSFERENCIA', 'EFECTIVO'] },
        fecha: { type: 'string', format: 'date' },
        adjunto: {
          type: 'string',
          format: 'binary',
          description:
            'Comprobante de la transferencia del estudio o recibo firmado: imagen o PDF, hasta 10 MB',
        },
      },
    },
  })
  @ApiOperation({
    summary:
      'Administración registra la devolución del saldo a favor del cliente, por el total: la liquidación queda saldada y se emite la constancia DEV-AAAA-NNNN (T036)',
  })
  devolver(
    @Param('id', id) obraId: string,
    @Body({ schema: devolucion }) d: z.infer<typeof devolucion>,
    @UploadedFile() adjunto: ArchivoSubido | undefined,
    @Actual() u: UsuarioActual,
  ) {
    return this.liquidaciones.devolver(u, obraId, d, adjunto);
  }
}

@ApiTags('obras')
@Controller('devoluciones')
export class DevolucionesController {
  constructor(private readonly liquidaciones: LiquidacionObras) {}

  @Get(':id/pdf')
  @Requiere('comprobantes-recibos', 'LEER')
  @ApiOkResponse({
    description: 'La constancia de devolución en PDF',
    content: {
      'application/pdf': { schema: { type: 'string', format: 'binary' } },
    },
  })
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Descarga la constancia de devolución (T036): el estudio y el cliente dueño',
  })
  async pdf(@Param('id', id) devolucionId: string, @Actual() u: UsuarioActual) {
    const { nombre, contenido } = await this.liquidaciones.pdf(u, devolucionId);
    return new StreamableFile(contenido, {
      type: 'application/pdf',
      length: contenido.length,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(nombre)}`,
    });
  }
}
