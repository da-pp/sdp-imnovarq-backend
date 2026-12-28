import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { Readable } from 'node:stream';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { responderAlta } from '../../../common/idempotencia.js';
import {
  Binario,
  Devuelve,
  Errores,
} from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { archivoEnLinea } from '../../legajos/descarga.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type EdicionProducto,
  edicionProducto,
  type FiltroFoto,
  filtroFoto,
  type FiltroProductos,
  filtroProductos,
  type NuevoProducto,
  nuevoProducto,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { ProductosService } from './productos.service.js';

const id = new IdPipe();

@ApiTags('catalogo-estudio')
@Controller('catalogo-estudio/productos')
export class ProductosCatalogoEstudioController {
  constructor(private readonly productos: ProductosService) {}

  @Get()
  @Requiere('catalogo-estudio-ventas', 'LEER')
  @Devuelve(r.productos)
  @Errores('VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Productos del catálogo del estudio con costo y margen, por categoría, estado o nombre; solo la Arquitecta (CA-3.1, CA-3.2, H15)',
  })
  listar(
    @Query({ schema: filtroProductos }) q: FiltroProductos,
    @Actual() u: UsuarioActual,
  ) {
    return this.productos.listar(u, q);
  }

  @Post()
  @HttpCode(201)
  @Requiere('catalogo-estudio-ventas', 'EDITAR')
  @Devuelve(r.producto, [200, 201])
  @Errores('VALIDACION', 'SIN_PERMISO', 'ID_EN_USO')
  @ApiOperation({
    summary:
      'La Arquitecta da de alta un producto ACTIVO con precio de venta, costo y proveedor (CA-3.1); idempotente',
  })
  async crear(
    @Body({ schema: nuevoProducto }) cuerpo: NuevoProducto,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(res, await this.productos.crear(u, cuerpo, contexto));
  }

  @Patch(':id')
  @Requiere('catalogo-estudio-ventas', 'EDITAR')
  @Devuelve(r.producto)
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO', 'PRODUCTO_MODIFICADO')
  @ApiOperation({
    summary:
      'La Arquitecta edita, activa o inactiva el producto con versión; los cambios de precio y costo valen hacia adelante (N-064)',
  })
  editar(
    @Param('id', id) productoId: string,
    @Body({ schema: edicionProducto }) cuerpo: EdicionProducto,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.productos.editar(u, productoId, cuerpo, contexto);
  }

  @Delete(':id/fotos/:archivoId')
  @HttpCode(204)
  @Requiere('catalogo-estudio-ventas', 'EDITAR')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary: 'Quita la foto del producto; el archivo queda (H17)',
  })
  async quitarFoto(
    @Param('id', id) productoId: string,
    @Param('archivoId', id) archivoId: string,
    @Actual() u: UsuarioActual,
  ) {
    await this.productos.quitarFoto(u, productoId, archivoId);
  }

  @Get(':id/fotos/:archivoId')
  @Requiere('catalogo-estudio-ventas', 'LEER')
  @Binario('image/*', 'Foto sin EXIF o su miniatura WebP')
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Foto del producto (o su miniatura WebP con ?miniatura=true); solo la Arquitecta',
  })
  async foto(
    @Param('id', id) productoId: string,
    @Param('archivoId', id) archivoId: string,
    @Query({ schema: filtroFoto }) q: FiltroFoto,
    @Actual() u: UsuarioActual,
  ) {
    const a = await this.productos.foto(u, productoId, archivoId, q.miniatura);
    // La miniatura no mide lo que el original: va sin Content-Length.
    return q.miniatura
      ? new StreamableFile(a.stream as Readable, {
          type: a.mime,
          disposition: 'inline',
        })
      : archivoEnLinea(a);
  }
}
