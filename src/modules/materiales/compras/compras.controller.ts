import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Readable } from 'node:stream';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import {
  Binario,
  Devuelve,
  Errores,
} from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type CambioComprobante,
  cambioComprobante,
  type FiltroCompras,
  filtroCompras,
  type NuevaCompra,
  nuevaCompra,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { ComprasMaterial } from './compras.service.js';

const id = new IdPipe();

@ApiTags('materiales')
@Controller()
export class ComprasController {
  constructor(private readonly compras: ComprasMaterial) {}

  @Post('obras/:id/compras')
  @HttpCode(201)
  @Requiere('pedidos-material', 'APROBAR')
  @Devuelve(r.compraConEntrega, [201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'PEDIDO_MODIFICADO',
    'PEDIDOS_DE_OTRA_OBRA',
    'FRANJA_FUERA_DE_REGLAMENTO',
    'COMPROBANTE_INVALIDO',
    'CONFLICTO',
  )
  @ApiOperation({
    summary:
      'Registra la compra de pedidos aprobados y programa su entrega (CA-3.1 a 3.4)',
  })
  registrar(
    @Param('id', id) obraId: string,
    @Body({ schema: nuevaCompra }) cuerpo: NuevaCompra,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.compras.registrar(u, obraId, cuerpo, contexto);
  }

  @Put('materiales/compras/:cid/comprobante')
  @Requiere('pedidos-material', 'APROBAR')
  @Devuelve(r.compraConEntrega)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'COMPROBANTE_INVALIDO',
    'CONFLICTO',
  )
  @ApiOperation({
    summary: 'Suma o reemplaza el comprobante de la compra (CA-3.6)',
  })
  cambiarComprobante(
    @Param('cid', id) cid: string,
    @Body({ schema: cambioComprobante }) cuerpo: CambioComprobante,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.compras.cambiarComprobante(u, cid, cuerpo, contexto);
  }

  @Get('compras')
  @Requiere('pedidos-material', 'LEER')
  @Devuelve(r.compras)
  @Errores('VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Compras de materiales en lectura, por obra, moneda y fechas (CA-3.5)',
  })
  listar(
    @Query({ schema: filtroCompras }) f: FiltroCompras,
    @Actual() u: UsuarioActual,
  ) {
    return this.compras.listar(u, f);
  }

  @Get('materiales/compras/:cid/comprobante')
  @Requiere('pedidos-material', 'LEER')
  @Binario('application/octet-stream')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({ summary: 'Comprobante de la compra (CA-3.6)' })
  async comprobante(@Param('cid', id) cid: string, @Actual() u: UsuarioActual) {
    const a = await this.compras.comprobante(u, cid);
    return new StreamableFile(a.stream as Readable, {
      type: a.mime,
      length: a.archivo.bytes,
      disposition: 'inline',
    });
  }
}
