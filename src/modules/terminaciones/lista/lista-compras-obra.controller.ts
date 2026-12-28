import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as r from '../respuestas.js';
import { ListaComprasService } from './lista.service.js';

const id = new IdPipe();

@ApiTags('terminaciones')
@Controller()
export class ListaComprasObraController {
  constructor(private readonly lista: ListaComprasService) {}

  @Get('obras/:obraId/lista-compras')
  @Requiere('catalogo-estudio-ventas', 'LEER')
  @Devuelve(r.listaCompras)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Lista de compras de la obra: pedidos aprobados de la 009, elecciones con su venta del catálogo y compras directas, cada uno Por comprar, Comprado o Entregado; solo la Arquitecta (CA-6.1, H8, N-061)',
  })
  ver(@Param('obraId', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.lista.lista(u, obraId);
  }
}
