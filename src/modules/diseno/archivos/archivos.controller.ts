import { Controller, Get, Param, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Readable } from 'node:stream';
import { Binario, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { DescargasDiseno } from './descargas.js';

const id = new IdPipe();

@ApiTags('diseno')
@Controller('diseno/versiones/:vid/archivos/:archivoId')
export class ArchivosDisenoController {
  constructor(private readonly descargas: DescargasDiseno) {}

  @Get()
  @Requiere('diseno', 'LEER')
  @Binario('application/octet-stream')
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Archivo de la versión o adjunto de su hilo: imagen y PDF en línea, modelos como descarga (CA-1.4)',
  })
  archivo(
    @Param('vid', id) vid: string,
    @Param('archivoId', id) archivoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return this.enviar(u, vid, archivoId, false);
  }

  @Get('miniatura')
  @Requiere('diseno', 'LEER')
  @Binario('image/webp')
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Miniatura de una imagen de la versión' })
  miniatura(
    @Param('vid', id) vid: string,
    @Param('archivoId', id) archivoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return this.enviar(u, vid, archivoId, true);
  }

  private async enviar(
    u: UsuarioActual,
    vid: string,
    archivoId: string,
    miniatura: boolean,
  ) {
    const r = await this.descargas.abrir(u, vid, archivoId, miniatura);
    return new StreamableFile(r.stream as Readable, {
      type: r.mime,
      ...(miniatura ? {} : { length: r.archivo.bytes }),
      disposition: r.disposicion,
    });
  }
}
