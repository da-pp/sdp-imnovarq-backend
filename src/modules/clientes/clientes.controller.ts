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
import type { z } from 'zod';
import { Contexto, type ContextoPeticion } from '../../common/contexto.js';
import { responderAlta } from '../../common/idempotencia.js';
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import { IdPipe } from '../../common/validacion/id.js';
import { actor, Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { Requiere } from '../permisos/requiere.js';
import { AlcanceClientes } from './alcance.js';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { ClientesService } from './clientes.service.js';
import { FichaService } from './linea-de-tiempo/ficha.service.js';
import * as esquemas from './esquemas.js';
import * as respuestas from './respuestas.js';

const id = new IdPipe();

@ApiTags('clientes')
@Controller('clientes')
export class ClientesController {
  constructor(
    private readonly clientes: ClientesService,
    private readonly alcance: AlcanceClientes,
    private readonly fichas: FichaService,
  ) {}

  @Get()
  @Requiere('clientes-citas-relevamiento', 'LEER')
  @Devuelve(respuestas.paginaClientes)
  @ApiOperation({
    summary:
      'Busca clientes por nombre, email, teléfono o dirección; los inactivos solo filtrando por ese estado (CA-2.3)',
  })
  async listar(
    @Query({ schema: esquemas.listado }) q: z.infer<typeof esquemas.listado>,
    @Actual() u: UsuarioActual,
  ) {
    // El cliente y sus contactos no buscan entre todos: usan /clientes/mios.
    if ((await this.alcance.general(u)) === 'PROPIO')
      throw new ErrorNegocio('SIN_PERMISO');
    return this.fichas.listar(q);
  }

  @Get('mios')
  @Requiere('clientes-citas-relevamiento', 'LEER')
  @Devuelve(respuestas.paginaClientes)
  @ApiOperation({
    summary:
      'Las fichas propias: la del cliente o las de los clientes del contacto (001/RF-8)',
  })
  async mios(@Actual() u: UsuarioActual) {
    return this.fichas.varias(await this.alcance.propias(u));
  }

  @Post()
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.cliente, [200])
  @Errores('CLIENTE_DUPLICADO', 'ID_EN_USO')
  @ApiOperation({
    summary:
      'Alta de un cliente Potencial (CA-1.1 a CA-1.3); con el mismo id y los mismos datos devuelve la ficha existente (200)',
  })
  async alta(
    @Body({ schema: esquemas.alta }) datos: esquemas.Alta,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.clientes.alta(datos, actor(u), contexto),
    );
  }

  @Get('duplicados')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.duplicados)
  @ApiOperation({
    summary:
      'Fichas con el mismo email o teléfono, también las inactivas (con su estado) para reactivarlas en lugar de duplicar (CA-1.2)',
  })
  async duplicados(
    @Query({ schema: esquemas.duplicados })
    q: z.infer<typeof esquemas.duplicados>,
  ) {
    return {
      duplicados: await this.clientes.duplicados(q, undefined, undefined, true),
    };
  }

  @Get(':id')
  @Requiere('clientes-citas-relevamiento', 'LEER')
  @Devuelve(respuestas.fichaCliente)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Ficha del cliente: completa para la Arquitecta, solo datos para Administración, la propia para el cliente y sus contactos (CA-2.1)',
  })
  async obtener(
    @Param('id', id) clienteId: string,
    @Actual() u: UsuarioActual,
  ) {
    const nivel = await this.alcance.de(u, clienteId);
    await this.clientes.buscar(clienteId);
    return this.fichas.ficha(clienteId, nivel);
  }

  @Get(':id/linea-de-tiempo')
  @Requiere('clientes-citas-relevamiento', 'LEER')
  @Devuelve(respuestas.lineaDeTiempo)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary: 'Citas, relevamientos, presupuestos y obras por fecha (CA-2.1)',
  })
  async lineaDeTiempo(
    @Param('id', id) clienteId: string,
    @Actual() u: UsuarioActual,
  ) {
    const nivel = await this.alcance.de(u, clienteId);
    if (nivel === 'FICHA') throw new ErrorNegocio('SIN_PERMISO');
    await this.clientes.buscar(clienteId);
    return this.fichas.lineaDeTiempo(clienteId, nivel);
  }

  @Patch(':id')
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.cliente)
  @Errores('NO_ENCONTRADO', 'CLIENTE_DUPLICADO', 'CONTACTO_REQUERIDO')
  @ApiOperation({
    summary:
      'Edita la ficha (auditado sin valores personales); debe quedar un email o un teléfono (CA-1.1)',
  })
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
