import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { responderAlta } from '../../common/idempotencia.js';
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import { IdPipe } from '../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { Requiere } from '../permisos/requiere.js';
import { CatalogoService } from './catalogo.service.js';
import {
  type AltaItem,
  type AltaRubro,
  altaItem,
  altaRubro,
  type EdicionItem,
  type EdicionRubro,
  edicionItem,
  edicionRubro,
  type FiltroItems,
  filtroItems,
} from './esquemas.js';
import * as respuestas from './respuestas.js';

const id = new IdPipe();
const RECURSO = 'catalogo-trabajos-plantillas';

@ApiTags('catalogo')
@Controller()
export class CatalogoController {
  constructor(private readonly catalogo: CatalogoService) {}

  @Get('rubros')
  @Requiere(RECURSO, 'LEER')
  @Devuelve(respuestas.rubros)
  @ApiOperation({ summary: 'Rubros del catálogo, por orden (CA-1.2)' })
  rubros() {
    return this.catalogo.rubros();
  }

  @Post('rubros')
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.rubro, [200])
  @Errores('RUBRO_DUPLICADO', 'ID_EN_USO')
  @ApiOperation({ summary: 'Crea un rubro con su etapa por defecto (CA-1.2)' })
  async crearRubro(
    @Body({ schema: altaRubro }) d: AltaRubro,
    @Actual() u: UsuarioActual,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(res, await this.catalogo.crearRubro(d, u));
  }

  @Patch('rubros/:id')
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.rubro)
  @Errores('NO_ENCONTRADO', 'RUBRO_DUPLICADO')
  @ApiOperation({ summary: 'Edita nombre, etapa u orden del rubro' })
  editarRubro(
    @Param('id', id) rubroId: string,
    @Body({ schema: edicionRubro }) cambios: EdicionRubro,
    @Actual() u: UsuarioActual,
  ) {
    return this.catalogo.editarRubro(rubroId, cambios, u);
  }

  @Get('items-catalogo')
  @Requiere(RECURSO, 'LEER')
  @Devuelve(respuestas.itemsCatalogo)
  @ApiOperation({
    summary:
      'Busca ítems por descripción o rubro; los inactivos solo con incluirInactivos (CA-1.4)',
  })
  items(@Query({ schema: filtroItems }) f: FiltroItems) {
    return this.catalogo.items(f);
  }

  @Get('items-catalogo/:id')
  @Requiere(RECURSO, 'LEER')
  @Devuelve(respuestas.itemCatalogo)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Ítem del catálogo con su margen' })
  item(@Param('id', id) itemId: string) {
    return this.catalogo.item(itemId);
  }

  @Post('items-catalogo')
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.itemCatalogo, [200])
  @Errores('NO_ENCONTRADO', 'ID_EN_USO')
  @ApiOperation({
    summary:
      'Crea un ítem con costo y precio de MO y materiales; devuelve el margen (CA-1.1, CA-1.3)',
  })
  async crearItem(
    @Body({ schema: altaItem }) d: AltaItem,
    @Actual() u: UsuarioActual,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(res, await this.catalogo.crearItem(d, u));
  }

  @Patch('items-catalogo/:id')
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.itemCatalogo)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Edita un ítem; no cambia presupuestos ya armados' })
  editarItem(
    @Param('id', id) itemId: string,
    @Body({ schema: edicionItem }) cambios: EdicionItem,
    @Actual() u: UsuarioActual,
  ) {
    return this.catalogo.editarItem(itemId, cambios, u);
  }

  @Post('items-catalogo/:id/inactivar')
  @HttpCode(200)
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.itemCatalogo)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'Deja de ofrecer el ítem; no se borra (CA-1.4)' })
  inactivar(@Param('id', id) itemId: string, @Actual() u: UsuarioActual) {
    return this.catalogo.cambiarEstado(itemId, 'INACTIVO', u);
  }

  @Post('items-catalogo/:id/reactivar')
  @HttpCode(200)
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.itemCatalogo)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'Vuelve a ofrecer un ítem inactivo' })
  reactivar(@Param('id', id) itemId: string, @Actual() u: UsuarioActual) {
    return this.catalogo.cambiarEstado(itemId, 'ACTIVO', u);
  }
}
