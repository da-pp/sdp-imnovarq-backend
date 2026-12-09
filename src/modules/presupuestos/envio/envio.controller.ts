import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  Binario,
  Devuelve,
  Errores,
} from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import { DocumentoService } from './documento.service.js';
import { EnvioService } from './envio.service.js';

const id = new IdPipe();

@ApiTags('presupuestos')
@Controller('presupuestos')
export class EnvioController {
  constructor(
    private readonly envio: EnvioService,
    private readonly documentos: DocumentoService,
  ) {}

  @Post(':id/enviar')
  @HttpCode(200)
  @Requiere('presupuesto-costos', 'EDITAR')
  @Devuelve(respuestas.envio)
  @Errores(
    'NO_ENCONTRADO',
    'TRANSICION_INVALIDA',
    'VERSION_ANTERIOR_ACEPTADA',
    'CLIENTE_INACTIVO',
    'PRESUPUESTO_VACIO',
    'PLAN_NO_SUMA_TOTAL',
    'SENA_REQUERIDA',
    'VARIABLES_SIN_VALOR',
  )
  @ApiOperation({
    summary:
      'Envía el borrador: congela la versión, fija el vencimiento, genera el PDF y manda el link al cliente (CA-12.1 a CA-12.4)',
  })
  enviar(@Param('id', id) presupuestoId: string, @Actual() u: UsuarioActual) {
    return this.envio.enviar(presupuestoId, u);
  }

  @Get(':id/pdf')
  @Requiere('presupuesto-costos', 'LEER')
  @Binario('application/pdf', 'El PDF del presupuesto')
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'PDF archivado de la versión enviada (vista Cliente); 404 mientras se genera',
  })
  async pdf(@Param('id', id) presupuestoId: string) {
    const d = await this.documentos.descargar(presupuestoId);
    return new StreamableFile(d.contenido, {
      type: 'application/pdf',
      disposition: `attachment; filename="${d.nombre}"`,
    });
  }
}
