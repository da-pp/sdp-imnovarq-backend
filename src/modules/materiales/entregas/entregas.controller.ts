import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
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
  type CancelacionEntrega,
  cancelacionEntrega,
  type CompraDirecta,
  compraDirecta,
  type HabilitacionInicio,
  habilitacionInicio,
  type Recepcion,
  recepcion,
  type Reprogramacion,
  reprogramacion,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { EntregasMaterial } from './entregas.service.js';

const id = new IdPipe();

const enviar = (a: {
  stream: unknown;
  mime: string;
  archivo: { bytes: number };
}) =>
  new StreamableFile(a.stream as Readable, {
    type: a.mime,
    length: a.archivo.bytes,
    disposition: 'inline',
  });

@ApiTags('materiales')
@Controller()
export class EntregasController {
  constructor(private readonly entregas: EntregasMaterial) {}

  @Get('mis-entregas')
  @Requiere('entregas', 'LEER')
  @Devuelve(r.entregas)
  @Errores('SIN_PERMISO')
  @ApiOperation({
    summary:
      'Entregas del contratista (sus tareas o donde recibe) o del cliente (sus compras directas y las que recibe), sin montos',
  })
  mias(@Actual() u: UsuarioActual) {
    return this.entregas.mias(u);
  }

  @Get('materiales/entregas/:eid')
  @Requiere('entregas', 'LEER')
  @Devuelve(r.entrega)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Detalle de la entrega, según quién mira' })
  detalle(@Param('eid', id) eid: string, @Actual() u: UsuarioActual) {
    return this.entregas.detalle(u, eid);
  }

  @Patch('materiales/entregas/:eid/programacion')
  @Requiere('entregas', 'EDITAR')
  @Devuelve(r.entrega)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'ENTREGA_MODIFICADA',
    'TRANSICION_INVALIDA',
    'FRANJA_FUERA_DE_REGLAMENTO',
  )
  @ApiOperation({
    summary:
      'Programa o reprograma la entrega; si se atrasa, el cronograma corre la tarea (CA-5.1, CA-6.3)',
  })
  reprogramar(
    @Param('eid', id) eid: string,
    @Body({ schema: reprogramacion }) cuerpo: Reprogramacion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.entregas.reprogramar(u, eid, cuerpo, contexto);
  }

  @Post('materiales/entregas/:eid/recibir')
  @HttpCode(200)
  @Requiere('entregas', 'EDITAR')
  @Devuelve(r.entrega)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'ENTREGA_MODIFICADA',
    'TRANSICION_INVALIDA',
    'FOTO_REQUERIDA',
  )
  @ApiOperation({
    summary:
      'Marca la entrega Recibido (con foto) o Con faltantes (CA-4.1 a 4.3)',
  })
  recibir(
    @Param('eid', id) eid: string,
    @Body({ schema: recepcion }) cuerpo: Recepcion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.entregas.recibir(u, eid, cuerpo, contexto);
  }

  @Post('materiales/entregas/:eid/puede-iniciar-igual')
  @HttpCode(200)
  @Requiere('entregas', 'EDITAR')
  @Devuelve(r.entrega)
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'La Arquitecta habilita el inicio de la tarea ante faltantes, con motivo (CA-4.4)',
  })
  puedeIniciarIgual(
    @Param('eid', id) eid: string,
    @Body({ schema: habilitacionInicio }) cuerpo: HabilitacionInicio,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.entregas.puedeIniciarIgual(u, eid, cuerpo, contexto);
  }

  @Post('materiales/entregas/:eid/cancelar')
  @HttpCode(200)
  @Requiere('entregas', 'EDITAR')
  @Devuelve(r.entrega)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'ENTREGA_MODIFICADA',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({ summary: 'Cancela una entrega en tránsito, con motivo' })
  cancelar(
    @Param('eid', id) eid: string,
    @Body({ schema: cancelacionEntrega }) cuerpo: CancelacionEntrega,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.entregas.cancelar(u, eid, cuerpo, contexto);
  }

  @Get('materiales/entregas/:eid/fotos/:archivoId')
  @Requiere('entregas', 'LEER')
  @Binario('image/jpeg')
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Foto de la recepción (sin ubicación)' })
  async foto(
    @Param('eid', id) eid: string,
    @Param('archivoId', id) archivoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return enviar(await this.entregas.foto(u, eid, archivoId));
  }

  @Get('materiales/entregas/:eid/factura')
  @Requiere('entregas', 'LEER')
  @Binario('application/octet-stream')
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Factura de la compra directa del cliente' })
  async factura(@Param('eid', id) eid: string, @Actual() u: UsuarioActual) {
    return enviar(await this.entregas.factura(u, eid));
  }

  @Post('obras/:id/compras-directas')
  @HttpCode(201)
  @Requiere('entregas', 'EDITAR')
  @Devuelve(r.entrega, [201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'FRANJA_FUERA_DE_REGLAMENTO',
    'COMPROBANTE_INVALIDO',
    'CONFLICTO',
  )
  @ApiOperation({
    summary:
      'El cliente registra una compra propia: solo se agenda la entrega (CA-7.1, CA-7.2)',
  })
  compraDirecta(
    @Param('id', id) obraId: string,
    @Body({ schema: compraDirecta }) cuerpo: CompraDirecta,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.entregas.compraDirecta(u, obraId, cuerpo, contexto);
  }

  @Get('obras/:id/contactos-entrega')
  @Requiere('entregas', 'LEER')
  @Devuelve(r.contactosEntrega)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary: 'Contactos externos que pueden recibir en la obra (CA-6.2)',
  })
  contactos(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.entregas.contactos(u, obraId);
  }
}
