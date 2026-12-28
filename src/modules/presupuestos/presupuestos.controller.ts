import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { responderAlta } from '../../common/idempotencia.js';
import { Contexto, type ContextoPeticion } from '../../common/contexto.js';
import { Binario, Devuelve, Errores } from '../../common/openapi/documentar.js';
import { archivoEnLinea } from '../legajos/descarga.js';
import { PlanosPartidaService } from './partidas/planos.service.js';
import { IdPipe } from '../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { Requiere } from '../permisos/requiere.js';
import { ContenidoService } from './contenido.service.js';
import * as e from './esquemas.js';
import { PresupuestosService } from './presupuestos.service.js';
import * as respuestas from './respuestas.js';
import { VistasService } from './vistas/vistas.service.js';

const id = new IdPipe();
const COSTOS = 'presupuesto-costos';

@ApiTags('presupuestos')
@Controller('presupuestos')
export class PresupuestosController {
  constructor(
    private readonly presupuestos: PresupuestosService,
    private readonly contenido: ContenidoService,
    private readonly vistas: VistasService,
    private readonly planos: PlanosPartidaService,
  ) {}

  @Post()
  @Requiere(COSTOS, 'EDITAR')
  @Devuelve(respuestas.presupuesto, [200])
  @Errores(
    'NO_ENCONTRADO',
    'CLIENTE_INACTIVO',
    'RELEVAMIENTO_DE_OTRO_CLIENTE',
    'PLANTILLA_INCOMPATIBLE',
    'TIPO_INCOMPATIBLE',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Crea un borrador en blanco, desde plantilla, duplicado o relevamiento (CA-5.1); numera PRE-AAAA-NNNN (CA-5.4)',
  })
  async crear(
    @Body({ schema: e.altaPresupuesto }) d: e.AltaPresupuesto,
    @Actual() u: UsuarioActual,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(res, await this.presupuestos.crear(d, u));
  }

  @Get()
  @Requiere('presupuesto-cliente', 'LEER')
  @Devuelve(respuestas.resumenesSegunPerfil)
  @ApiOperation({
    summary:
      'Presupuestos, por cliente o estado; el cliente y sus contactos, solo los suyos y sin borradores (plan §4.4)',
  })
  listar(
    @Query({ schema: e.filtroPresupuestos }) f: e.FiltroPresupuestos,
    @Actual() u: UsuarioActual,
  ) {
    return this.vistas.listar(f, u);
  }

  @Get(':id')
  @Requiere('presupuesto-cliente', 'LEER')
  @Devuelve(respuestas.presupuestoSegunPerfil)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Presupuesto según el perfil: la Arquitecta con costo y margen; el resto, la versión cliente (plan §4.4)',
  })
  ver(@Param('id', id) presupuestoId: string, @Actual() u: UsuarioActual) {
    return this.vistas.ver(presupuestoId, u);
  }

  @Patch(':id')
  @Requiere(COSTOS, 'EDITAR')
  @Devuelve(respuestas.presupuesto)
  @Errores('NO_ENCONTRADO', 'PRESUPUESTO_NO_EDITABLE', 'PRESUPUESTO_MODIFICADO')
  @ApiOperation({
    summary:
      'Edita el borrador; con actualizadoEn viejo, 409 PRESUPUESTO_MODIFICADO (plan §4.5)',
  })
  editar(
    @Param('id', id) presupuestoId: string,
    @Body({ schema: e.edicionPresupuesto }) c: e.EdicionPresupuesto,
  ) {
    return this.presupuestos.editar(presupuestoId, c);
  }

  @Post(':id/ambientes')
  @Requiere(COSTOS, 'EDITAR')
  @Devuelve(respuestas.ambientePresupuesto, [200])
  @Errores(
    'NO_ENCONTRADO',
    'PRESUPUESTO_NO_EDITABLE',
    'TIPO_INCOMPATIBLE',
    'ID_EN_USO',
  )
  @ApiOperation({ summary: 'Agrega un ambiente a una obra (CA-6.4)' })
  async agregarAmbiente(
    @Param('id', id) presupuestoId: string,
    @Body({ schema: e.altaAmbiente }) a: e.AltaAmbiente,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.contenido.agregarAmbiente(presupuestoId, a),
    );
  }

  @Delete(':id/ambientes/:ambienteId')
  @HttpCode(204)
  @Requiere(COSTOS, 'EDITAR')
  @Errores('NO_ENCONTRADO', 'PRESUPUESTO_NO_EDITABLE')
  @ApiOperation({ summary: 'Borra el ambiente con sus ítems' })
  async borrarAmbiente(
    @Param('id', id) presupuestoId: string,
    @Param('ambienteId', id) ambienteId: string,
  ) {
    await this.contenido.borrarAmbiente(presupuestoId, ambienteId);
  }

  @Post(':id/ambientes/:ambienteId/items')
  @Requiere(COSTOS, 'EDITAR')
  @Devuelve(respuestas.itemPresupuesto, [200])
  @Errores(
    'NO_ENCONTRADO',
    'PRESUPUESTO_NO_EDITABLE',
    'ITEM_INACTIVO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Agrega un ítem copiado del catálogo (CA-6.1) o libre, opcionalmente guardado en el catálogo (CA-6.2)',
  })
  async agregarItem(
    @Param('id', id) presupuestoId: string,
    @Param('ambienteId', id) ambienteId: string,
    @Body({ schema: e.altaItem }) datos: e.AltaItem,
    @Actual() u: UsuarioActual,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.contenido.agregarItem(presupuestoId, ambienteId, datos, u),
    );
  }

  @Patch(':id/items/:itemId')
  @Requiere(COSTOS, 'EDITAR')
  @Devuelve(respuestas.itemPresupuesto)
  @Errores('NO_ENCONTRADO', 'PRESUPUESTO_NO_EDITABLE')
  @ApiOperation({ summary: 'Ajusta el ítem solo en este presupuesto (CA-6.1)' })
  editarItem(
    @Param('id', id) presupuestoId: string,
    @Param('itemId', id) itemId: string,
    @Body({ schema: e.edicionItem }) c: e.EdicionItem,
  ) {
    return this.contenido.editarItem(presupuestoId, itemId, c);
  }

  @Delete(':id/items/:itemId')
  @HttpCode(204)
  @Requiere(COSTOS, 'EDITAR')
  @Errores('NO_ENCONTRADO', 'PRESUPUESTO_NO_EDITABLE')
  @ApiOperation({ summary: 'Borra un ítem' })
  async borrarItem(
    @Param('id', id) presupuestoId: string,
    @Param('itemId', id) itemId: string,
  ) {
    await this.contenido.borrarItem(presupuestoId, itemId);
  }

  @Put(':id/orden')
  @Requiere(COSTOS, 'EDITAR')
  @Devuelve(respuestas.presupuesto)
  @Errores('NO_ENCONTRADO', 'PRESUPUESTO_NO_EDITABLE', 'TIPO_INCOMPATIBLE')
  @ApiOperation({
    summary:
      'Reordena ambientes e ítems y mueve ítems de ambiente; incluye todos (CA-6.4)',
  })
  ordenar(
    @Param('id', id) presupuestoId: string,
    @Body({ schema: e.orden }) o: e.Orden,
  ) {
    return this.contenido.ordenar(presupuestoId, o);
  }

  @Post(':id/partidas')
  @Requiere(COSTOS, 'EDITAR')
  @Devuelve(respuestas.partida, [200])
  @Errores(
    'NO_ENCONTRADO',
    'PRESUPUESTO_NO_EDITABLE',
    'TIPO_INCOMPATIBLE',
    'ID_EN_USO',
  )
  @ApiOperation({ summary: 'Agrega una partida a un encargo (CA-7.1)' })
  async agregarPartida(
    @Param('id', id) presupuestoId: string,
    @Body({ schema: e.altaPartida }) a: e.AltaPartida,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.contenido.agregarPartida(presupuestoId, a),
    );
  }

  @Patch(':id/partidas/:partidaId')
  @Requiere(COSTOS, 'EDITAR')
  @Devuelve(respuestas.partida)
  @Errores('NO_ENCONTRADO', 'PRESUPUESTO_NO_EDITABLE')
  @ApiOperation({ summary: 'Edita una partida' })
  editarPartida(
    @Param('id', id) presupuestoId: string,
    @Param('partidaId', id) partidaId: string,
    @Body({ schema: e.edicionPartida }) c: e.EdicionPartida,
  ) {
    return this.contenido.editarPartida(presupuestoId, partidaId, c);
  }

  @Delete(':id/partidas/:partidaId')
  @HttpCode(204)
  @Requiere(COSTOS, 'EDITAR')
  @Errores('NO_ENCONTRADO', 'PRESUPUESTO_NO_EDITABLE')
  @ApiOperation({ summary: 'Borra una partida y renumera las siguientes' })
  async borrarPartida(
    @Param('id', id) presupuestoId: string,
    @Param('partidaId', id) partidaId: string,
  ) {
    await this.contenido.borrarPartida(presupuestoId, partidaId);
  }

  @Get(':id/partidas/:partidaId/plano')
  @Requiere('presupuesto-cliente', 'LEER')
  @Binario(
    'application/octet-stream',
    'Plano de la partida: imagen sin EXIF o PDF',
  )
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Plano de referencia de la partida (inline), con el alcance del presupuesto (spec 014, N-072)',
  })
  async plano(
    @Param('id', id) presupuestoId: string,
    @Param('partidaId', id) partidaId: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(
      await this.planos.descargar(u, presupuestoId, partidaId),
    );
  }

  @Delete(':id/partidas/:partidaId/plano')
  @HttpCode(204)
  @Requiere(COSTOS, 'EDITAR')
  @Errores('NO_ENCONTRADO', 'PRESUPUESTO_NO_EDITABLE')
  @ApiOperation({
    summary:
      'Quita el plano de la partida en Borrador; el archivo queda (spec 014, N-072)',
  })
  async quitarPlano(
    @Param('id', id) presupuestoId: string,
    @Param('partidaId', id) partidaId: string,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    await this.planos.quitar(u, presupuestoId, partidaId, contexto);
  }
}
