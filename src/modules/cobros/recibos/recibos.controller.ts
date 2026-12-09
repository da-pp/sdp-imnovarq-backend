import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import { RecibosService } from './recibos.service.js';

const id = new IdPipe();
const filtro = z.strictObject({ cuotaId: z.uuid().optional() });
const anulacion = z.strictObject({ motivo: z.string().trim().min(1).max(500) });

@ApiTags('cobros')
@Controller('recibos')
export class RecibosController {
  constructor(private readonly recibos: RecibosService) {}

  @Get()
  @Requiere('comprobantes-recibos', 'LEER')
  @Devuelve(respuestas.recibos)
  @ApiOperation({
    summary:
      'Recibos, también los anulados (CA-5.3, CA-5.4); el cliente ve solo los suyos',
  })
  listar(
    @Query({ schema: filtro }) f: z.infer<typeof filtro>,
    @Actual() u: UsuarioActual,
  ) {
    return this.recibos.listar(u, f);
  }

  @Get(':id/pdf')
  @Requiere('comprobantes-recibos', 'LEER')
  @ApiOkResponse({
    description: 'El recibo en PDF',
    content: {
      'application/pdf': { schema: { type: 'string', format: 'binary' } },
    },
  })
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Descarga el recibo en PDF (CA-5.3)' })
  async pdf(@Param('id', id) reciboId: string, @Actual() u: UsuarioActual) {
    const { nombre, contenido } = await this.recibos.pdf(u, reciboId);
    return new StreamableFile(contenido, {
      type: 'application/pdf',
      length: contenido.length,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(nombre)}`,
    });
  }

  @Post(':id/anular')
  @HttpCode(200)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(respuestas.reciboAnulado)
  @Errores('NO_ENCONTRADO', 'RECIBO_ANULADO')
  @ApiOperation({
    summary:
      'Anula el recibo con motivo y emite otro por el mismo pago; el anulado queda visible (CA-5.4)',
  })
  anular(
    @Param('id', id) reciboId: string,
    @Body({ schema: anulacion }) a: z.infer<typeof anulacion>,
    @Actual() u: UsuarioActual,
  ) {
    return this.recibos.anular(u, reciboId, a.motivo);
  }
}
