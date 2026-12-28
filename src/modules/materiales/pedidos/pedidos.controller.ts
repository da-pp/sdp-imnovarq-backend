import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import {
  type AprobacionPedido,
  aprobacionPedido,
  type EdicionPedido,
  edicionPedido,
  type FiltroMisPedidos,
  filtroMisPedidos,
  type NuevosPedidos,
  nuevosPedidos,
  type RechazoPedido,
  rechazoPedido,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { PedidosMaterial } from './pedidos.service.js';

const id = new IdPipe();

@ApiTags('materiales')
@Controller()
export class PedidosController {
  constructor(private readonly pedidos: PedidosMaterial) {}

  @Post('tareas/:id/pedidos-material')
  @HttpCode(201)
  @Requiere('pedidos-material', 'EDITAR')
  @Devuelve(r.pedidosCargados, [201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'CONFLICTO',
  )
  @ApiOperation({
    summary: 'El contratista pide más materiales después de aceptar (CA-1.1)',
  })
  cargar(
    @Param('id', id) tareaId: string,
    @Body({ schema: nuevosPedidos }) cuerpo: NuevosPedidos,
    @Actual() u: UsuarioActual,
  ) {
    return this.pedidos.cargar(u, tareaId, cuerpo);
  }

  @Get('tareas/:id/sugerencias-material')
  @Requiere('pedidos-material', 'LEER')
  @Devuelve(r.sugerencias)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary: 'Materiales sugeridos con los ítems de la tarea (CA-1.1)',
  })
  sugerencias(@Param('id', id) tareaId: string, @Actual() u: UsuarioActual) {
    return this.pedidos.sugerencias(u, tareaId);
  }

  @Get('mis-pedidos-material')
  @Requiere('pedidos-material', 'EDITAR')
  @Devuelve(r.pedidos)
  @Errores('NO_ENCONTRADO', 'VALIDACION')
  @ApiOperation({
    summary: 'Pedidos de una tarea del contratista, con su estado (CA-1.3)',
  })
  mios(
    @Query({ schema: filtroMisPedidos }) f: FiltroMisPedidos,
    @Actual() u: UsuarioActual,
  ) {
    return this.pedidos.mios(u, f.tareaId);
  }

  @Get('materiales/pendientes')
  @Requiere('pedidos-material', 'APROBAR')
  @Devuelve(r.pendientes)
  @ApiOperation({ summary: 'Pendientes de materiales por obra (CA-2.1)' })
  pendientes(@Actual() u: UsuarioActual) {
    return this.pedidos.pendientes(u);
  }

  @Patch('materiales/pedidos/:pid')
  @Requiere('pedidos-material', 'APROBAR')
  @Devuelve(r.pedido)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PEDIDO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary: 'La Arquitecta ajusta la cantidad de un pedido (CA-2.1)',
  })
  editar(
    @Param('pid', id) pid: string,
    @Body({ schema: edicionPedido }) cuerpo: EdicionPedido,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.pedidos.editar(u, pid, cuerpo, contexto);
  }

  @Post('materiales/pedidos/:pid/aprobar')
  @HttpCode(200)
  @Requiere('pedidos-material', 'APROBAR')
  @Devuelve(r.pedido)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PEDIDO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary: 'Aprueba el pedido: pasa a la lista de compras (CA-2.2)',
  })
  aprobar(
    @Param('pid', id) pid: string,
    @Body({ schema: aprobacionPedido }) cuerpo: AprobacionPedido,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.pedidos.aprobar(u, pid, cuerpo, contexto);
  }

  @Post('materiales/pedidos/:pid/rechazar')
  @HttpCode(200)
  @Requiere('pedidos-material', 'APROBAR')
  @Devuelve(r.pedido)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PEDIDO_MODIFICADO',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({ summary: 'Rechaza el pedido con un motivo (CA-2.2)' })
  rechazar(
    @Param('pid', id) pid: string,
    @Body({ schema: rechazoPedido }) cuerpo: RechazoPedido,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.pedidos.rechazar(u, pid, cuerpo, contexto);
  }
}

/** Pestaña Materiales de la obra (la amplían compras y entregas). */
@ApiTags('materiales')
@Controller('obras/:id/materiales')
export class MaterialesObraController {
  constructor(private readonly pedidos: PedidosMaterial) {}

  @Get()
  @Requiere('pedidos-material', 'LEER')
  @Devuelve(r.materialesDeObra)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Pedidos, lista de compras, compras y entregas de la obra; Administración ve solo compras y entregas (CA-3.5)',
  })
  deObra(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.pedidos.vistaDeObra(u, obraId);
  }
}
