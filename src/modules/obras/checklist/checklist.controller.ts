import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { responderAlta } from '../../../common/idempotencia.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import {
  type ArchivoSubido,
  ChecklistService,
  TAMANO_MAXIMO_FOTO,
} from './checklist.service.js';
import * as e from './esquemas.js';

const id = new IdPipe();

const binario = {
  description: 'La foto, con su tipo (Content-Type)',
  content: { 'image/*': { schema: { type: 'string', format: 'binary' } } },
};

@ApiTags('obras')
@Controller('obras/:id/checklist')
export class ChecklistController {
  constructor(private readonly checklist: ChecklistService) {}

  @Get()
  @Requiere('checklist-cliente', 'LEER')
  @Devuelve(respuestas.checklist)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary: 'El checklist de datos del cliente de la obra (RF-4)',
  })
  listar(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.checklist.listar(u, obraId);
  }

  @Post()
  @Requiere('checklist-cliente', 'EDITAR')
  @Devuelve(respuestas.itemChecklist, [201, 200])
  @Errores('NO_ENCONTRADO', 'ID_EN_USO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'La Arquitecta agrega un ítem (CA-4.1). 200 si es el reintento del mismo id',
  })
  async alta(
    @Param('id', id) obraId: string,
    @Body({ schema: e.altaItem }) d: e.AltaItem,
    @Actual() u: UsuarioActual,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(res, await this.checklist.alta(u, obraId, d));
  }

  @Patch(':item')
  @Requiere('checklist-cliente', 'EDITAR')
  @Devuelve(respuestas.itemChecklist)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'La Arquitecta edita un ítem (CA-4.1)' })
  editar(
    @Param('id', id) obraId: string,
    @Param('item', id) itemId: string,
    @Body({ schema: e.edicionItem }) d: e.EdicionItem,
    @Actual() u: UsuarioActual,
  ) {
    return this.checklist.editar(u, obraId, itemId, d);
  }

  @Delete(':item')
  @HttpCode(204)
  @Requiere('checklist-cliente', 'EDITAR')
  @ApiNoContentResponse({ description: 'Ítem quitado' })
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'La Arquitecta quita un ítem (CA-4.1)' })
  async quitar(
    @Param('id', id) obraId: string,
    @Param('item', id) itemId: string,
    @Actual() u: UsuarioActual,
  ) {
    await this.checklist.quitar(u, obraId, itemId);
  }

  @Patch(':item/completar')
  @Requiere('checklist-cliente', 'EDITAR')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('foto', {
      limits: { fileSize: TAMANO_MAXIMO_FOTO + 1, files: 1 },
    }),
  )
  @Devuelve(respuestas.itemChecklist)
  @Errores('NO_ENCONTRADO', 'ARCHIVO_INVALIDO', 'TRANSICION_INVALIDA')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        medidas: { type: 'string', example: '70 × 65 × 180 cm' },
        modelo: { type: 'string', example: 'Whirlpool WRM45' },
        foto: {
          type: 'string',
          format: 'binary',
          description: 'Opcional: una imagen de hasta 10 MB',
        },
      },
    },
  })
  @ApiOperation({
    summary:
      'El cliente completa medidas y modelo, con foto opcional (CA-4.2); al menos uno de los dos',
  })
  completar(
    @Param('id', id) obraId: string,
    @Param('item', id) itemId: string,
    @Body({ schema: e.completado }) d: e.Completado,
    @UploadedFile() foto: ArchivoSubido | undefined,
    @Actual() u: UsuarioActual,
  ) {
    return this.checklist.completar(u, obraId, itemId, d, foto);
  }

  @Get(':item/foto')
  @Requiere('checklist-cliente', 'LEER')
  @ApiOkResponse(binario)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'La foto que cargó el cliente' })
  async foto(
    @Param('id', id) obraId: string,
    @Param('item', id) itemId: string,
    @Actual() u: UsuarioActual,
  ) {
    const { contenido, mime } = await this.checklist.foto(u, obraId, itemId);
    return new StreamableFile(contenido, {
      type: mime,
      length: contenido.length,
    });
  }
}
