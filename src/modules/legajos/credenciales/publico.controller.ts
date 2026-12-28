import { Controller, Get, Param, Res, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  Binario,
  Devuelve,
  Errores,
} from '../../../common/openapi/documentar.js';
import { Publico } from '../../auth/sesion-actual.js';
import { CredencialesService } from './credenciales.service.js';
import * as r from './esquemas.js';

/** Ni el navegador ni un proxy guardan la respuesta, tampoco el 404 (H12). */
const sinCache = (res: Response) => res.setHeader('Cache-Control', 'no-store');

/**
 * Página pública del QR (CA-7.1): sin sesión, con el limitador global. El
 * token se valida contra su hash y nunca se registra.
 */
@ApiTags('publico')
@Controller('publico/credenciales')
export class PublicoCredencialesController {
  constructor(private readonly credenciales: CredencialesService) {}

  @Get(':token')
  @Publico()
  @Devuelve(r.credencialPublica)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Verifica una credencial: nombre, gremios, habilitado hoy y si hay foto; inválida o revocada da 404 (CA-7.1, CA-7.2)',
  })
  ver(
    @Param('token') token: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    sinCache(res);
    return this.credenciales.publica(token);
  }

  @Get(':token/foto')
  @Publico()
  @Binario('image/*', 'La foto de la persona')
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Foto de la credencial (CA-7.1)' })
  async foto(
    @Param('token') token: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    sinCache(res);
    const { contenido, mime } = await this.credenciales.fotoPublica(token);
    return new StreamableFile(contenido, {
      type: mime,
      length: contenido.length,
      disposition: 'inline',
    });
  }
}
