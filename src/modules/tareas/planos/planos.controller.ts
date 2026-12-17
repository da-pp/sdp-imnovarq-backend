import {
  Controller,
  Delete,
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
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as r from '../respuestas.js';
import {
  type ArchivoSubido,
  PlanosTarea,
  TAMANO_MAXIMO_PLANO,
} from './planos.service.js';

const id = new IdPipe();

const binario = {
  description: 'El archivo, con su tipo (Content-Type) y nombre',
  content: { '*/*': { schema: { type: 'string', format: 'binary' } } },
};

@ApiTags('tareas')
@Controller('tareas')
export class PlanosController {
  constructor(private readonly planos: PlanosTarea) {}

  @Get(':id/planos')
  @Requiere('tareas', 'LEER')
  @Devuelve(r.planos)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Planos de la tarea (CA-1.2, CA-3.1)' })
  listar(@Param('id', id) tareaId: string, @Actual() u: UsuarioActual) {
    return this.planos.listar(u, tareaId);
  }

  @Post(':id/planos')
  @Requiere('tareas', 'EDITAR')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('archivo', {
      limits: { fileSize: TAMANO_MAXIMO_PLANO + 1, files: 1 },
    }),
  )
  @Devuelve(r.plano, [201])
  @Errores('NO_ENCONTRADO', 'ARCHIVO_INVALIDO', 'TRANSICION_INVALIDA')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['archivo'],
      properties: {
        archivo: {
          type: 'string',
          format: 'binary',
          description: 'Imagen o PDF, hasta 10 MB',
        },
      },
    },
  })
  @ApiOperation({ summary: 'Adjunta un plano a la tarea (CA-1.2)' })
  subir(
    @Param('id', id) tareaId: string,
    @UploadedFile() archivo: ArchivoSubido | undefined,
    @Actual() u: UsuarioActual,
  ) {
    return this.planos.subir(u, tareaId, archivo);
  }

  @Get(':id/planos/:archivoId')
  @Requiere('tareas', 'LEER')
  @ApiOkResponse(binario)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Un plano de la tarea' })
  async descargar(
    @Param('id', id) tareaId: string,
    @Param('archivoId', id) archivoId: string,
    @Actual() u: UsuarioActual,
  ) {
    const { archivo, contenido, mime } = await this.planos.descargar(
      u,
      tareaId,
      archivoId,
    );
    return new StreamableFile(contenido, {
      type: mime,
      length: contenido.length,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(archivo.nombre)}`,
    });
  }

  @Delete(':id/planos/:archivoId')
  @HttpCode(204)
  @Requiere('tareas', 'EDITAR')
  @ApiNoContentResponse({ description: 'Plano borrado' })
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'Borra un plano de la tarea' })
  async borrar(
    @Param('id', id) tareaId: string,
    @Param('archivoId', id) archivoId: string,
    @Actual() u: UsuarioActual,
  ) {
    await this.planos.borrar(u, tareaId, archivoId);
  }
}
