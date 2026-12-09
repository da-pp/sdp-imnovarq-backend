import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import { InicioObras } from './inicio.service.js';

const id = new IdPipe();

/** La version leída de la obra: un cambio ajeno en el medio da OBRA_MODIFICADA. */
export const conVersion = z.strictObject({ version: z.number().int().min(0) });

@ApiTags('obras')
@Controller('obras')
export class InicioController {
  constructor(private readonly inicio: InicioObras) {}

  @Get(':id/condiciones-inicio')
  @Requiere('obra-ficha-tecnica', 'LEER')
  @Devuelve(respuestas.condicionesInicio)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Las condiciones para iniciar, con su estado y la pantalla donde se resuelve cada una (CA-5.1, CA-5.2)',
  })
  condiciones(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.inicio.condiciones(u, obraId);
  }

  @Post(':id/iniciar')
  @HttpCode(200)
  @Requiere('obra-ficha-tecnica', 'EDITAR')
  @Devuelve(respuestas.obra)
  @Errores(
    'NO_ENCONTRADO',
    'CONDICIONES_INICIO_INCUMPLIDAS',
    'TRANSICION_INVALIDA',
    'OBRA_MODIFICADA',
  )
  @ApiOperation({
    summary:
      'Inicia la obra si se cumplen todas las condiciones (CONDICIONES_INICIO_INCUMPLIDAS trae la lista); avisa a cliente, diseñador y contratistas (CA-5.3)',
  })
  iniciar(
    @Param('id', id) obraId: string,
    @Body({ schema: conVersion }) b: z.infer<typeof conVersion>,
    @Actual() u: UsuarioActual,
  ) {
    return this.inicio.iniciar(u, obraId, b.version);
  }
}
