import {
  Controller,
  Delete,
  Get,
  Head,
  Param,
  Patch,
  Post,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiExcludeController,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Errores } from '../../common/openapi/documentar.js';
import { IdPipe } from '../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { Requiere } from '../permisos/requiere.js';
import { ArchivosService } from './archivos.service.js';
import { SubidasTus } from './subidas.js';

const id = new IdPipe();
const binario = {
  description:
    'El archivo, con su tipo (Content-Type) y nombre (Content-Disposition)',
  content: {
    '*/*': {
      schema: { type: 'string', format: 'binary' },
    },
  },
};

/** Descargas por la API, que valida el permiso (CA-5.3): nunca enlaces del almacenamiento. */
@ApiTags('archivos')
@Controller('archivos')
export class ArchivosController {
  constructor(private readonly archivos: ArchivosService) {}

  private async enviar(
    archivoId: string,
    u: UsuarioActual,
    miniatura: boolean,
  ) {
    const { archivo, contenido, mime } = await this.archivos.descargar(
      archivoId,
      u,
      miniatura,
    );
    return new StreamableFile(contenido, {
      type: mime,
      length: contenido.length,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(archivo.nombre)}`,
    });
  }

  @Get(':id')
  @Requiere('clientes-citas-relevamiento', 'LEER')
  @ApiOkResponse(binario)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Descarga un archivo' })
  descargar(@Param('id', id) archivoId: string, @Actual() u: UsuarioActual) {
    return this.enviar(archivoId, u, false);
  }

  @Get(':id/miniatura')
  @Requiere('clientes-citas-relevamiento', 'LEER')
  @ApiOkResponse(binario)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary: 'Miniatura WebP de una foto; 404 mientras se genera',
  })
  miniatura(@Param('id', id) archivoId: string, @Actual() u: UsuarioActual) {
    return this.enviar(archivoId, u, true);
  }
}

/**
 * Protocolo tus 1.0 (POST crea, HEAD consulta el offset, PATCH envía trozos,
 * DELETE cancela). Metadatos: entidad (ambiente | relevamiento), entidadId,
 * nombre y tipo. Fuera de OpenAPI: lo habla el cliente tus de la web.
 */
@ApiExcludeController()
@Controller('archivos/subidas')
export class SubidasController {
  constructor(private readonly subidas: SubidasTus) {}

  @Post()
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  crear(@Req() req: Request, @Res() res: Response) {
    return this.subidas.handle(req, res);
  }

  private async seguir(
    id: string,
    u: UsuarioActual,
    req: Request,
    res: Response,
  ) {
    await this.subidas.exigirDuenio(id, u);
    return this.subidas.handle(req, res);
  }

  @Head(':id')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  consultar(
    @Param('id') subidaId: string,
    @Actual() u: UsuarioActual,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.seguir(subidaId, u, req, res);
  }

  @Patch(':id')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  enviarTrozo(
    @Param('id') subidaId: string,
    @Actual() u: UsuarioActual,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.seguir(subidaId, u, req, res);
  }

  @Delete(':id')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  cancelar(
    @Param('id') subidaId: string,
    @Actual() u: UsuarioActual,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.seguir(subidaId, u, req, res);
  }
}
