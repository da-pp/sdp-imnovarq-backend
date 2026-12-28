import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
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
  type CambioResponsable,
  cambioResponsable,
  type NuevaAmpliacion,
  nuevaAmpliacion,
  type NuevoFondo,
  nuevoFondo,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { FondosService } from './fondos.service.js';

const id = new IdPipe();

@ApiTags('caja-chica')
@Controller()
export class FondosController {
  constructor(private readonly fondos: FondosService) {}

  @Get('caja-chica')
  @Requiere('caja-chica', 'LEER')
  @Devuelve(r.fondos)
  @Errores('SIN_PERMISO')
  @ApiOperation({
    summary:
      'Fondos de caja chica con su saldo por obra: Arquitecta y Administración, todos; el responsable, los suyos (CA-4.2)',
  })
  listar(@Actual() u: UsuarioActual) {
    return this.fondos.listar(u);
  }

  @Get('caja-chica/responsables-posibles')
  @Requiere('caja-chica', 'EDITAR')
  @Devuelve(r.responsablesPosibles)
  @Errores('SIN_PERMISO')
  @ApiOperation({
    summary:
      'Arquitectas, Administración y Diseñadores con cuenta activa, para asignar un fondo (regla 6)',
  })
  responsablesPosibles(@Actual() u: UsuarioActual) {
    return this.fondos.responsablesPosibles(u);
  }

  @Post('caja-chica/fondos')
  @HttpCode(201)
  @Requiere('caja-chica', 'EDITAR')
  @Devuelve(r.rendicion, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'FONDO_EXISTENTE',
    'TRANSICION_INVALIDA',
    'RESPONSABLE_INVALIDO',
    'COMPROBANTE_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary:
      'Asigna el fondo de caja chica de una obra con responsable, monto, fecha y comprobante (CA-1.1); si ya tiene uno, 409 con detalle.fondoId (CA-1.3)',
  })
  async asignar(
    @Body({ schema: nuevoFondo }) cuerpo: NuevoFondo,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(res, await this.fondos.asignar(u, cuerpo, contexto));
  }

  @Post('caja-chica/fondos/:id/ampliaciones')
  @HttpCode(201)
  @Requiere('caja-chica', 'EDITAR')
  @Devuelve(r.ampliacionRegistrada, [200, 201])
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'TRANSICION_INVALIDA',
    'COMPROBANTE_INVALIDO',
    'ID_EN_USO',
  )
  @ApiOperation({
    summary: 'Amplía el fondo con monto, fecha y comprobante (CA-1.2)',
  })
  async ampliar(
    @Param('id', id) fondoId: string,
    @Body({ schema: nuevaAmpliacion }) cuerpo: NuevaAmpliacion,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
    @Res({ passthrough: true }) res: Response,
  ) {
    return responderAlta(
      res,
      await this.fondos.ampliar(u, fondoId, cuerpo, contexto),
    );
  }

  @Patch('caja-chica/fondos/:id')
  @Requiere('caja-chica', 'EDITAR')
  @Devuelve(r.rendicion)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'FONDO_MODIFICADO',
    'RESPONSABLE_INVALIDO',
  )
  @ApiOperation({
    summary:
      'Cambia el responsable del fondo, en cualquier estado de la obra (H3)',
  })
  cambiarResponsable(
    @Param('id', id) fondoId: string,
    @Body({ schema: cambioResponsable }) cuerpo: CambioResponsable,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.fondos.cambiarResponsable(u, fondoId, cuerpo, contexto);
  }

  @Get('obras/:obraId/caja-chica')
  @Requiere('caja-chica', 'LEER')
  @Devuelve(r.rendicion)
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Rendición del fondo de la obra: resumen, ampliaciones, gastos, reintegros y acciones permitidas (CA-5.1, CA-5.2)',
  })
  rendicion(@Param('obraId', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.fondos.rendicion(u, obraId);
  }

  @Get('obras/:obraId/caja-chica/rendicion.csv')
  @Requiere('caja-chica', 'LEER')
  @Header('Cache-Control', 'no-store')
  @Binario('text/csv', 'Rendición en CSV (`;`, coma decimal, BOM UTF-8)')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Rendición del fondo de la obra en CSV, una fila por movimiento con saldo acumulado y totales (CA-5.1, H16)',
  })
  async csv(@Param('obraId', id) obraId: string, @Actual() u: UsuarioActual) {
    const d = await this.fondos.csv(u, obraId);
    return new StreamableFile(Buffer.from(d.contenido, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${d.nombre}"`,
    });
  }

  @Get('caja-chica/fondos/:id/comprobante')
  @Requiere('caja-chica', 'LEER')
  @Binario('application/octet-stream')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary: 'Comprobante de entrega del fondo, con el alcance del fondo',
  })
  async comprobanteFondo(
    @Param('id', id) fondoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(await this.fondos.comprobanteFondo(u, fondoId));
  }

  @Get('caja-chica/ampliaciones/:id/comprobante')
  @Requiere('caja-chica', 'LEER')
  @Binario('application/octet-stream')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary: 'Comprobante de una ampliación, con el alcance del fondo',
  })
  async comprobanteAmpliacion(
    @Param('id', id) ampliacionId: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(
      await this.fondos.comprobanteAmpliacion(u, ampliacionId),
    );
  }

  @Get('caja-chica/reintegros/:id/comprobante')
  @Requiere('caja-chica', 'LEER')
  @Binario('application/octet-stream')
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary: 'Comprobante de un reintegro, con el alcance del fondo',
  })
  async comprobanteReintegro(
    @Param('id', id) reintegroId: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(
      await this.fondos.comprobanteReintegro(u, reintegroId),
    );
  }
}
