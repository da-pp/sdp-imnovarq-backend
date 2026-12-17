import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { type Entrega, entrega } from '../esquemas.js';
import * as r from '../respuestas.js';
import { EvidenciasTarea } from './evidencias.service.js';

const id = new IdPipe();

const imagen = {
  description: 'La foto sin EXIF (o su miniatura WebP)',
  content: { 'image/*': { schema: { type: 'string', format: 'binary' } } },
};

@ApiTags('tareas')
@Controller('tareas/:id')
export class EvidenciasController {
  constructor(private readonly evidencias: EvidenciasTarea) {}

  @Get('fotos')
  @Requiere('evidencias', 'LEER')
  @Devuelve(r.fotosDeTarea)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Fotos por ronda y las cargadas sin entregar; la ubicación, solo para la Arquitecta (CA-6.1, CA-6.6)',
  })
  listar(@Param('id', id) tareaId: string, @Actual() u: UsuarioActual) {
    return this.evidencias.listar(u, tareaId);
  }

  @Get('fotos/:fotoId')
  @Requiere('evidencias', 'LEER')
  @ApiOkResponse(imagen)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Una foto de la tarea' })
  foto(
    @Param('id', id) tareaId: string,
    @Param('fotoId', id) fotoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return this.enviar(u, tareaId, fotoId, false);
  }

  @Get('fotos/:fotoId/miniatura')
  @Requiere('evidencias', 'LEER')
  @ApiOkResponse(imagen)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Miniatura de una foto de la tarea' })
  miniatura(
    @Param('id', id) tareaId: string,
    @Param('fotoId', id) fotoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return this.enviar(u, tareaId, fotoId, true);
  }

  private async enviar(
    u: UsuarioActual,
    tareaId: string,
    fotoId: string,
    miniatura: boolean,
  ) {
    const { contenido, mime } = await this.evidencias.descargar(
      u,
      tareaId,
      fotoId,
      miniatura,
    );
    return new StreamableFile(contenido, {
      type: mime,
      length: contenido.length,
      disposition: 'inline',
    });
  }

  @Delete('fotos/:fotoId')
  @HttpCode(204)
  @Requiere('evidencias', 'EDITAR')
  @ApiNoContentResponse({ description: 'Foto borrada' })
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'Borra una foto todavía sin entregar' })
  async borrar(
    @Param('id', id) tareaId: string,
    @Param('fotoId', id) fotoId: string,
    @Actual() u: UsuarioActual,
  ) {
    await this.evidencias.borrar(u, tareaId, fotoId);
  }

  @Post('entregas')
  @HttpCode(200)
  @Requiere('evidencias', 'EDITAR')
  @Devuelve(r.entregada)
  @Errores(
    'NO_ENCONTRADO',
    'FOTO_REQUERIDA',
    'VALIDACION',
    'TRANSICION_INVALIDA',
    'TAREA_MODIFICADA',
  )
  @ApiOperation({
    summary:
      'Entrega la ronda n (o la corrección) con comentario y fotos; pasa a En revisión. Idempotente por id (CA-5.1, CA-5.2, CA-7.1)',
  })
  entregar(
    @Param('id', id) tareaId: string,
    @Body({ schema: entrega }) cuerpo: Entrega,
    @Actual() u: UsuarioActual,
  ) {
    return this.evidencias.entregar(u, tareaId, cuerpo);
  }
}
