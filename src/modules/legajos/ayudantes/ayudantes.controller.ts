import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { responderAlta } from '../../../common/idempotencia.js';
import {
  Binario,
  Devuelve,
  Errores,
} from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type BajaAyudante,
  bajaAyudante,
  type EdicionAyudante,
  edicionAyudante,
  type NuevoAyudante,
  nuevoAyudante,
} from '../esquemas.js';
import { archivoEnLinea } from '../descarga.js';
import * as r from '../respuestas.js';
import { AyudantesService } from './ayudantes.service.js';

const id = new IdPipe();

@ApiTags('legajos')
@Controller('legajos/:id/ayudantes')
export class AyudantesController {
  constructor(private readonly ayudantes: AyudantesService) {}

  @Post()
  @HttpCode(201)
  @Requiere('legajos', 'EDITAR')
  @Devuelve(r.ayudante, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'COMPROBANTE_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Da de alta un ayudante del contratista, sin cuenta (CA-2.1, CA-2.2); su ART se carga como documento',
  })
  async alta(
    @Param('id', id) legajoId: string,
    @Body({ schema: nuevoAyudante }) cuerpo: NuevoAyudante,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.ayudantes.alta(u, legajoId, cuerpo, contexto),
    );
  }

  @Patch(':aid')
  @Requiere('legajos', 'EDITAR')
  @Devuelve(r.ayudante)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'AYUDANTE_MODIFICADO',
    'TRANSICION_INVALIDA',
    'COMPROBANTE_INVALIDO',
  )
  @ApiOperation({ summary: 'Edita nombre, DNI o foto del ayudante' })
  editar(
    @Param('id', id) legajoId: string,
    @Param('aid', id) aid: string,
    @Body({ schema: edicionAyudante }) cuerpo: EdicionAyudante,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.ayudantes.editar(u, legajoId, aid, cuerpo, contexto);
  }

  @Post(':aid/baja')
  @HttpCode(200)
  @Requiere('legajos', 'EDITAR')
  @Devuelve(r.ayudante)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'AYUDANTE_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({ summary: 'Da de baja al ayudante (final)' })
  baja(
    @Param('id', id) legajoId: string,
    @Param('aid', id) aid: string,
    @Body({ schema: bajaAyudante }) cuerpo: BajaAyudante,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.ayudantes.baja(u, legajoId, aid, cuerpo, contexto);
  }

  @Get(':aid/foto')
  @Requiere('legajos', 'LEER')
  @Binario('image/*')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({ summary: 'Foto del ayudante' })
  async foto(
    @Param('id', id) legajoId: string,
    @Param('aid', id) aid: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(await this.ayudantes.foto(u, legajoId, aid));
  }
}
