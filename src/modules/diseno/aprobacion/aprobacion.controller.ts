import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type Aprobacion,
  aprobacion,
  type Exclusion,
  exclusion,
  type Inclusion,
  inclusion,
  type Reapertura,
  reapertura,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { AprobacionDiseno } from './aprobacion.service.js';

const id = new IdPipe();

@ApiTags('diseno')
@Controller()
export class AprobacionController {
  constructor(private readonly aprobacion: AprobacionDiseno) {}

  @Post('diseno/versiones/:vid/aprobar')
  @HttpCode(200)
  @Requiere('diseno', 'APROBAR')
  @Devuelve(r.ambiente)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'DISENO_MODIFICADO',
    'AMBIENTE_CERRADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'El cliente aprueba la versión lista; queda la constancia y, si era el último ambiente, el diseño se cierra (CA-6.2 a 6.4)',
  })
  aprobar(
    @Param('vid', id) vid: string,
    @Body({ schema: aprobacion }) cuerpo: Aprobacion,
    @Actual() u: UsuarioActual,
    @Contexto() c: ContextoPeticion,
  ) {
    return this.aprobacion.aprobar(u, vid, cuerpo, c);
  }

  @Post('obras/:id/diseno/ambientes/excluir')
  @HttpCode(200)
  @Requiere('diseno', 'APROBAR')
  @Devuelve(r.ambiente)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'DISENO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary: 'La Arquitecta marca "Sin diseño" un ambiente sin versiones',
  })
  excluir(
    @Param('id', id) obraId: string,
    @Body({ schema: exclusion }) cuerpo: Exclusion,
    @Actual() u: UsuarioActual,
    @Contexto() c: ContextoPeticion,
  ) {
    return this.aprobacion.excluir(u, obraId, cuerpo, c);
  }

  @Post('obras/:id/diseno/ambientes/incluir')
  @HttpCode(200)
  @Requiere('diseno', 'APROBAR')
  @Devuelve(r.ambiente)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'DISENO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary: 'Vuelve a incluir un ambiente "Sin diseño" con el diseño abierto',
  })
  incluir(
    @Param('id', id) obraId: string,
    @Body({ schema: inclusion }) cuerpo: Inclusion,
    @Actual() u: UsuarioActual,
    @Contexto() c: ContextoPeticion,
  ) {
    return this.aprobacion.incluir(u, obraId, cuerpo, c);
  }

  @Post('obras/:id/diseno/ambientes/reabrir')
  @HttpCode(200)
  @Requiere('diseno', 'APROBAR')
  @Devuelve(r.ambiente)
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'La Arquitecta reabre un ambiente por un adicional aceptado; la aprobación anterior queda (RF-8)',
  })
  reabrir(
    @Param('id', id) obraId: string,
    @Body({ schema: reapertura }) cuerpo: Reapertura,
    @Actual() u: UsuarioActual,
    @Contexto() c: ContextoPeticion,
  ) {
    return this.aprobacion.reabrir(u, obraId, cuerpo, c);
  }
}
