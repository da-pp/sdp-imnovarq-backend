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
import type { z } from 'zod';
import { Contexto, type ContextoPeticion } from '../../common/contexto.js';
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import { IdPipe } from '../../common/validacion/id.js';
import { actor, Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { Requiere } from '../permisos/requiere.js';
import { AlcanceClientes } from './alcance.js';
import { ClientesService, clientePublico } from './clientes.service.js';
import * as esquemas from './esquemas.js';
import * as respuestas from './respuestas.js';

const id = new IdPipe();

@ApiTags('clientes')
@Controller('clientes')
export class ClientesController {
  constructor(
    private readonly clientes: ClientesService,
    private readonly alcance: AlcanceClientes,
  ) {}

  @Post()
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.cliente)
  @Errores('CLIENTE_DUPLICADO')
  @ApiOperation({ summary: 'Alta de un cliente Potencial (CA-1.1 a CA-1.3)' })
  alta(
    @Body({ schema: esquemas.alta }) datos: esquemas.Alta,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.clientes.alta(datos, actor(u), contexto);
  }

  @Get('duplicados')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.duplicados)
  @ApiOperation({
    summary: 'Fichas vigentes con el mismo email o teléfono (CA-1.2)',
  })
  async duplicados(
    @Query({ schema: esquemas.duplicados })
    q: z.infer<typeof esquemas.duplicados>,
  ) {
    return { duplicados: await this.clientes.duplicados(q) };
  }

  @Get(':id')
  @Requiere('clientes-citas-relevamiento', 'LEER')
  @Devuelve(respuestas.cliente)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Ficha del cliente: completa para la Arquitecta, solo datos para Administración, la propia para el cliente y sus contactos',
  })
  async obtener(
    @Param('id', id) clienteId: string,
    @Actual() u: UsuarioActual,
  ) {
    await this.alcance.de(u, clienteId);
    return clientePublico(await this.clientes.buscar(clienteId));
  }

  @Patch(':id')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.cliente)
  @Errores('NO_ENCONTRADO', 'CLIENTE_DUPLICADO')
  @ApiOperation({ summary: 'Edita la ficha (auditado sin valores personales)' })
  editar(
    @Param('id', id) clienteId: string,
    @Body({ schema: esquemas.edicion }) cambios: esquemas.Edicion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.clientes.editar(clienteId, cambios, actor(u), contexto);
  }

  @Post(':id/inactivar')
  @HttpCode(200)
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.cliente)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'Marca el cliente Inactivo (CA-1.5)' })
  inactivar(
    @Param('id', id) clienteId: string,
    @Body({ schema: esquemas.inactivar })
    datos: z.infer<typeof esquemas.inactivar>,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.clientes.inactivar(clienteId, datos.motivo, actor(u), contexto);
  }

  @Post(':id/reactivar')
  @HttpCode(200)
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.cliente)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA', 'CLIENTE_DUPLICADO')
  @ApiOperation({
    summary: 'Reactiva: Activo si tiene cuenta, Potencial si no (CA-1.5)',
  })
  reactivar(
    @Param('id', id) clienteId: string,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.clientes.reactivar(clienteId, actor(u), contexto);
  }
}
