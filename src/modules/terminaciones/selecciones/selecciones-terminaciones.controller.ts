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
  type Compra,
  compra,
  type ConMotivo,
  conMotivo,
  type Eleccion,
  eleccion,
  type FiltroFoto,
  filtroFoto,
  type NuevaSeleccion,
  nuevaSeleccion,
  type NuevoComentario,
  nuevoComentario,
  type Prorroga,
  prorroga,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { SeleccionesService } from './selecciones.service.js';

const id = new IdPipe();

@ApiTags('terminaciones')
@Controller()
export class SeleccionesTerminacionesController {
  constructor(private readonly selecciones: SeleccionesService) {}

  @Get('obras/:obraId/terminaciones')
  @Requiere('catalogo-estudio-ventas', 'LEER')
  @Devuelve(r.terminacionesObra)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Selecciones y visitas de compras de la obra con la proyección del rol: la Arquitecta, el Diseñador sin precios ni visitas y el cliente sin costo ni margen (plan §6.3)',
  })
  vista(@Param('obraId', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.selecciones.vista(u, obraId);
  }

  @Post('obras/:obraId/selecciones')
  @HttpCode(201)
  @Requiere('catalogo-estudio-ventas', 'EDITAR')
  @Devuelve(r.seleccionArquitecta, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'ARCHIVO_INVALIDO',
    'PRODUCTO_INACTIVO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta crea una selección con fecha límite y de 2 a 4 opciones (libres o del catálogo, con el precio congelado) y se avisa al titular (CA-1.1, CA-1.2, CA-4.1); idempotente',
  })
  async crear(
    @Param('obraId', id) obraId: string,
    @Body({ schema: nuevaSeleccion }) cuerpo: NuevaSeleccion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.selecciones.crear(u, obraId, cuerpo, contexto),
    );
  }

  @Get('selecciones/:id')
  @Requiere('catalogo-estudio-ventas', 'LEER')
  @Devuelve(r.seleccion)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Selección con sus opciones y comentarios, con el alcance de la obra y la proyección del rol (plan §6.7)',
  })
  detalle(@Param('id', id) seleccionId: string, @Actual() u: UsuarioActual) {
    return this.selecciones.detalle(u, seleccionId);
  }

  @Patch('selecciones/:id/fecha-limite')
  @Requiere('catalogo-estudio-ventas', 'EDITAR')
  @Devuelve(r.seleccionArquitecta)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'SELECCION_MODIFICADA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta prorroga la fecha límite de una selección abierta; vuelve a armar el recordatorio y el aviso de vencida (H12)',
  })
  prorrogar(
    @Param('id', id) seleccionId: string,
    @Body({ schema: prorroga }) cuerpo: Prorroga,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.selecciones.prorrogar(u, seleccionId, cuerpo, contexto);
  }

  @Post('selecciones/:id/cancelar')
  @HttpCode(200)
  @Requiere('catalogo-estudio-ventas', 'EDITAR')
  @Devuelve(r.seleccionArquitecta)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'SELECCION_MODIFICADA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta cancela una selección abierta con motivo; es final (H3)',
  })
  cancelar(
    @Param('id', id) seleccionId: string,
    @Body({ schema: conMotivo }) cuerpo: ConMotivo,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.selecciones.cancelar(u, seleccionId, cuerpo, contexto);
  }

  @Post('selecciones/:id/elegir')
  @HttpCode(200)
  @Requiere('catalogo-estudio-ventas', 'APROBAR')
  @Devuelve(r.seleccionCliente)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PERMISO_INSUFICIENTE',
    'TRANSICION_INVALIDA',
    'SELECCION_MODIFICADA',
    'OPCION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'El titular o un contacto Completo elige una opción, también con la selección vencida; si es del catálogo nace la venta para pagar (CA-2.1, CA-4.2, H4)',
  })
  elegir(
    @Param('id', id) seleccionId: string,
    @Body({ schema: eleccion }) cuerpo: Eleccion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.selecciones.elegir(u, seleccionId, cuerpo, contexto);
  }

  @Post('selecciones/:id/reabrir')
  @HttpCode(200)
  @Requiere('catalogo-estudio-ventas', 'EDITAR')
  @Devuelve(r.seleccionArquitecta)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'SELECCION_MODIFICADA',
    'VENTA_CON_COBRO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta reabre con motivo una selección elegida con la compra Por comprar; anula la venta del catálogo si no tiene pagos (H5)',
  })
  reabrir(
    @Param('id', id) seleccionId: string,
    @Body({ schema: conMotivo }) cuerpo: ConMotivo,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.selecciones.reabrir(u, seleccionId, cuerpo, contexto);
  }

  @Post('selecciones/:id/comentarios')
  @HttpCode(201)
  @Requiere('catalogo-estudio-ventas', 'LEER')
  @Devuelve(r.comentario, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PERMISO_INSUFICIENTE',
    'TRANSICION_INVALIDA',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'La Arquitecta, el titular o un contacto Completo comenta una selección abierta o elegida; avisa por email a la otra parte (CA-2.1, H16); idempotente',
  })
  async comentar(
    @Param('id', id) seleccionId: string,
    @Body({ schema: nuevoComentario }) cuerpo: NuevoComentario,
    @Actual() u: UsuarioActual,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.selecciones.comentar(u, seleccionId, cuerpo),
    );
  }

  @Post('selecciones/:id/compra')
  @HttpCode(200)
  @Requiere('catalogo-estudio-ventas', 'EDITAR')
  @Devuelve(r.seleccionArquitecta)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'SELECCION_MODIFICADA',
  )
  @ApiOperation({
    summary:
      'La Arquitecta marca la compra de la elección (Comprado o Entregado, solo hacia adelante) con la vía; no crea compras de la 009 ni gastos de la 012 (CA-2.3, CA-2.4, H9)',
  })
  marcarCompra(
    @Param('id', id) seleccionId: string,
    @Body({ schema: compra }) cuerpo: Compra,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.selecciones.marcarCompra(u, seleccionId, cuerpo, contexto);
  }

  @Get('opciones-seleccion/:id/fotos/:archivoId')
  @Requiere('catalogo-estudio-ventas', 'LEER')
  @Binario('image/*', 'Foto sin EXIF o su miniatura WebP')
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Foto propia de la opción o del producto ofrecido (o su miniatura WebP con ?miniatura=true), con el alcance de la obra (CA-4.1)',
  })
  async foto(
    @Param('id', id) opcionId: string,
    @Param('archivoId', id) archivoId: string,
    @Query({ schema: filtroFoto }) q: FiltroFoto,
    @Actual() u: UsuarioActual,
  ) {
    const a = await this.selecciones.foto(u, opcionId, archivoId, q.miniatura);
    // La miniatura no mide lo que el original: va sin Content-Length.
    return q.miniatura
      ? new StreamableFile(a.stream as Readable, {
          type: a.mime,
          disposition: 'inline',
        })
      : archivoEnLinea(a);
  }
}
