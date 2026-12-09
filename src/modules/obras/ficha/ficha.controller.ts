import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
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
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import * as e from './esquemas.js';
import {
  type ArchivoSubido,
  FichaService,
  TAMANO_MAXIMO_ADJUNTO,
} from './ficha.service.js';

const id = new IdPipe();

const binario = {
  description: 'El archivo, con su tipo (Content-Type) y nombre',
  content: { '*/*': { schema: { type: 'string', format: 'binary' } } },
};

@ApiTags('obras')
@Controller('obras')
export class FichaController {
  constructor(private readonly fichas: FichaService) {}

  @Get(':id/ficha-tecnica')
  @Requiere('obra-ficha-tecnica', 'LEER')
  @Devuelve(respuestas.fichaTecnica)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Ficha técnica de la obra (RF-2). El contratista recibe solo dirección, horarios y reglamento (FichaParaContratista); el cliente no la ve',
  })
  ver(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.fichas.ver(u, obraId);
  }

  @Patch(':id/ficha-tecnica')
  @Requiere('obra-ficha-tecnica', 'EDITAR')
  @Devuelve(respuestas.fichaTecnica)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Edita los campos enviados de la ficha (y la garantía); cada cambio queda en el historial (CA-2.1, CA-2.4)',
  })
  editar(
    @Param('id', id) obraId: string,
    @Body({ schema: e.edicionFicha }) datos: e.EdicionFicha,
    @Actual() u: UsuarioActual,
  ) {
    return this.fichas.editar(u, obraId, datos);
  }

  @Get(':id/ficha-tecnica/historial')
  @Requiere('obra-ficha-tecnica', 'LEER')
  @Devuelve(respuestas.historialFicha)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary: 'Cambios de la ficha, el más reciente primero (CA-2.4)',
  })
  historial(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.fichas.historial(u, obraId);
  }

  @Post(':id/ficha-tecnica/adjuntos')
  @Requiere('obra-ficha-tecnica', 'EDITAR')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('archivo', {
      limits: { fileSize: TAMANO_MAXIMO_ADJUNTO + 1, files: 1 },
    }),
  )
  @Devuelve(respuestas.archivoDeFicha, [201])
  @Errores('NO_ENCONTRADO', 'ARCHIVO_INVALIDO')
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
  @ApiOperation({ summary: 'Adjunta un archivo a la ficha técnica (CA-2.1)' })
  adjuntar(
    @Param('id', id) obraId: string,
    @UploadedFile() archivo: ArchivoSubido | undefined,
    @Actual() u: UsuarioActual,
  ) {
    return this.fichas.adjuntar(u, obraId, archivo);
  }

  @Get(':id/ficha-tecnica/archivos/:archivoId')
  @Requiere('obra-ficha-tecnica', 'LEER')
  @ApiOkResponse(binario)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary: 'Una foto del relevamiento o un adjunto de la ficha',
  })
  async archivo(
    @Param('id', id) obraId: string,
    @Param('archivoId', id) archivoId: string,
    @Actual() u: UsuarioActual,
  ) {
    const { archivo, contenido, mime } = await this.fichas.archivo(
      u,
      obraId,
      archivoId,
    );
    return new StreamableFile(contenido, {
      type: mime,
      length: contenido.length,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(archivo.nombre)}`,
    });
  }
}
