import { Controller, Get, Param, Query, StreamableFile } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as r from '../respuestas.js';
import { GaleriaObra } from './galeria.service.js';

const id = new IdPipe();
const filtroEtapa = z.uuid().optional();
const limite = z.coerce.number().int().min(1).max(200).default(60);
const cursor = z.uuid().optional();

const imagen = {
  description: 'La foto publicada, sin EXIF (o su miniatura WebP)',
  content: { 'image/*': { schema: { type: 'string', format: 'binary' } } },
};

@ApiTags('tareas')
@Controller('obras/:id/galeria')
export class GaleriaController {
  constructor(private readonly galeria: GaleriaObra) {}

  @Get()
  @Requiere('evidencias', 'LEER')
  @Devuelve(r.galeria)
  @ApiQuery({ name: 'etapaId', required: false })
  @ApiQuery({
    name: 'limite',
    required: false,
    description: 'Fotos por página (1 a 200, 60 por defecto)',
  })
  @ApiQuery({
    name: 'antesDe',
    required: false,
    description: 'Id de la última foto recibida: devuelve las siguientes',
  })
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO', 'VALIDACION')
  @ApiOperation({
    summary:
      'Galería de la obra: fotos publicadas, más recientes primero, filtrables por etapa y paginadas; sin tarea, monto ni ubicación (RF-10)',
  })
  listar(
    @Param('id', id) obraId: string,
    @Query('etapaId', { schema: filtroEtapa })
    etapaId: z.infer<typeof filtroEtapa>,
    @Query('limite', { schema: limite }) n: z.infer<typeof limite>,
    @Query('antesDe', { schema: cursor }) antesDe: z.infer<typeof cursor>,
    @Actual() u: UsuarioActual,
  ) {
    return this.galeria.listar(u, obraId, { etapaId, limite: n, antesDe });
  }

  @Get('etapas')
  @Requiere('evidencias', 'LEER')
  @Devuelve(r.etapasDeGaleria)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Etapas de la obra con fotos publicadas, para filtrar la galería (CA-10.1)',
  })
  etapas(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.galeria.etapas(u, obraId);
  }

  @Get('contratistas/:usuarioId/foto')
  @Requiere('evidencias', 'LEER')
  @ApiOkResponse(imagen)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Foto de perfil del legajo de un contratista con fotos publicadas en la obra (CA-10.2, 010 CA-5.3)',
  })
  async fotoContratista(
    @Param('id', id) obraId: string,
    @Param('usuarioId', id) usuarioId: string,
    @Actual() u: UsuarioActual,
  ) {
    const { contenido, mime } = await this.galeria.fotoContratista(
      u,
      obraId,
      usuarioId,
    );
    return new StreamableFile(contenido, {
      type: mime,
      length: contenido.length,
      disposition: 'inline',
    });
  }

  @Get(':fotoId')
  @Requiere('evidencias', 'LEER')
  @ApiOkResponse(imagen)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({ summary: 'Una foto publicada de la obra' })
  foto(
    @Param('id', id) obraId: string,
    @Param('fotoId', id) fotoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return this.enviar(u, obraId, fotoId, false);
  }

  @Get(':fotoId/miniatura')
  @Requiere('evidencias', 'LEER')
  @ApiOkResponse(imagen)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({ summary: 'Miniatura de una foto publicada' })
  miniatura(
    @Param('id', id) obraId: string,
    @Param('fotoId', id) fotoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return this.enviar(u, obraId, fotoId, true);
  }

  private async enviar(
    u: UsuarioActual,
    obraId: string,
    fotoId: string,
    miniatura: boolean,
  ) {
    const { contenido, mime } = await this.galeria.foto(
      u,
      obraId,
      fotoId,
      miniatura,
    );
    return new StreamableFile(contenido, {
      type: mime,
      length: contenido.length,
      disposition: 'inline',
    });
  }
}
