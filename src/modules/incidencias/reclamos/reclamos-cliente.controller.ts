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
import {
  Binario,
  Devuelve,
  Errores,
} from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type FiltroFoto,
  filtroFoto,
  type NuevoReclamo,
  nuevoReclamo,
} from '../esquemas.js';
import { fotoEnLinea } from '../incidencias/descarga.js';
import * as r from '../respuestas.js';
import { ReclamosService } from './reclamos.service.js';

const id = new IdPipe();

@ApiTags('reclamos')
@Controller()
export class ReclamosClienteController {
  constructor(private readonly reclamos: ReclamosService) {}

  @Get('obras/:obraId/reclamos')
  @Requiere('reclamos-cliente', 'LEER')
  @Devuelve(r.reclamosDeObra)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Reclamos del lado del cliente e incidencias que la Arquitecta hizo visibles, con la vista reducida; solo el cliente y sus contactos (CA-6.1 a CA-6.5)',
  })
  listar(@Param('obraId', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.reclamos.deObra(u, obraId);
  }

  @Post('obras/:obraId/reclamos')
  @HttpCode(201)
  @Requiere('reclamos-cliente', 'EDITAR')
  @Devuelve(r.reclamoCliente, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'SIN_PERMISO',
    'VALIDACION',
    'TRANSICION_INVALIDA',
    'FOTO_REQUERIDA',
    'ARCHIVO_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'El titular o un contacto Completo hacen un reclamo con fotos (reclamo-foto); entra con criticidad Media y la Arquitecta la ajusta (CA-1.1, CA-1.3, CA-1.5)',
  })
  async abrir(
    @Param('obraId', id) obraId: string,
    @Body({ schema: nuevoReclamo }) cuerpo: NuevoReclamo,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.reclamos.abrir(u, obraId, cuerpo, contexto),
    );
  }

  @Get('reclamos/:id')
  @Requiere('reclamos-cliente', 'LEER')
  @Devuelve(r.reclamoCliente)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Un reclamo o una incidencia visible con la vista reducida: tipo, descripción, fotos, estado, fechas y comentarios visibles (CA-6.5)',
  })
  detalle(@Param('id', id) reclamoId: string, @Actual() u: UsuarioActual) {
    return this.reclamos.detalle(u, reclamoId);
  }

  @Get('reclamos/:id/fotos/:fotoId')
  @Requiere('reclamos-cliente', 'LEER')
  @Binario('image/jpeg', 'Foto sin EXIF (o su miniatura WebP)')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO', 'VALIDACION')
  @ApiOperation({
    summary:
      'Una foto de apertura o de resolución del reclamo o de la incidencia visible (CA-6.5)',
  })
  async foto(
    @Param('id', id) reclamoId: string,
    @Param('fotoId', id) fotoId: string,
    @Query({ schema: filtroFoto }) q: FiltroFoto,
    @Actual() u: UsuarioActual,
  ) {
    return fotoEnLinea(
      await this.reclamos.foto(u, reclamoId, fotoId, q.miniatura),
      q.miniatura,
    );
  }
}
