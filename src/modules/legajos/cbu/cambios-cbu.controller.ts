import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { responderAlta } from '../../../common/idempotencia.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type FiltroCambiosCbu,
  filtroCambiosCbu,
  type RechazoCambioCbu,
  rechazoCambioCbu,
  type SolicitudCambioCbu,
  solicitudCambioCbu,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { CambiosCbuService } from './cambios-cbu.service.js';

const id = new IdPipe();

@ApiTags('legajos')
@Controller()
export class CambiosCbuController {
  constructor(private readonly cambios: CambiosCbuService) {}

  @Post('mi-legajo/cambios-cbu')
  @HttpCode(201)
  @Requiere('legajos', 'EDITAR')
  @Devuelve(r.cambioCbu, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'CAMBIO_CBU_PENDIENTE',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'El contratista pide cambiar su CBU o alias; queda pendiente de confirmación de Administración (CA-4.2, H9)',
  })
  async solicitar(
    @Body({ schema: solicitudCambioCbu }) cuerpo: SolicitudCambioCbu,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.cambios.solicitar(u, cuerpo, contexto),
    );
  }

  @Get('cambios-cbu')
  @Requiere('legajos', 'EDITAR')
  @Devuelve(r.cambiosCbu)
  @Errores('VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Cambios de CBU para Administración, con la cuenta anterior y la nueva (CA-4.2)',
  })
  listar(
    @Query({ schema: filtroCambiosCbu }) f: FiltroCambiosCbu,
    @Actual() u: UsuarioActual,
  ) {
    return this.cambios.listar(u, f);
  }

  @Post('cambios-cbu/:id/confirmar')
  @HttpCode(200)
  @Requiere('legajos', 'EDITAR')
  @Devuelve(r.cambioCbu)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary: 'Confirma el cambio de CBU y lo aplica al legajo (CA-4.2)',
  })
  confirmar(
    @Param('id', id) cambioId: string,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.cambios.confirmar(u, cambioId, contexto);
  }

  @Post('cambios-cbu/:id/rechazar')
  @HttpCode(200)
  @Requiere('legajos', 'EDITAR')
  @Devuelve(r.cambioCbu)
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'Rechaza el cambio de CBU con motivo; el legajo no cambia (CA-4.2)',
  })
  rechazar(
    @Param('id', id) cambioId: string,
    @Body({ schema: rechazoCambioCbu }) cuerpo: RechazoCambioCbu,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.cambios.rechazar(u, cambioId, cuerpo, contexto);
  }
}
