import { Body, Controller, HttpCode, Param, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { responderAlta } from '../../../common/idempotencia.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { type NuevoReintegro, nuevoReintegro } from '../esquemas.js';
import * as r from '../respuestas.js';
import { ReintegrosService } from './reintegros.service.js';

const id = new IdPipe();

@ApiTags('caja-chica')
@Controller('caja-chica')
export class ReintegrosController {
  constructor(private readonly reintegros: ReintegrosService) {}

  @Post('fondos/:id/reintegros')
  @HttpCode(201)
  @Requiere('caja-chica', 'EDITAR')
  @Devuelve(r.reintegroRegistrado, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'GASTOS_DE_OTRO_FONDO',
    'COMPROBANTE_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Administración reintegra al fondo uno o varios gastos Aprobado por la suma exacta, con medio, fecha y comprobante, en cualquier estado de la obra (CA-4.1, CA-4.2, H6)',
  })
  async registrar(
    @Param('id', id) fondoId: string,
    @Body({ schema: nuevoReintegro }) cuerpo: NuevoReintegro,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.reintegros.registrar(u, fondoId, cuerpo, contexto),
    );
  }
}
