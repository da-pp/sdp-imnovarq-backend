import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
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
  type FiltroPagosVenta,
  filtroPagosVenta,
  type RechazoPagoVenta,
  rechazoPagoVenta,
  type ValidacionPagoVenta,
  validacionPagoVenta,
} from '../esquemas.js';
import * as r from '../respuestas.js';
import { PagosVentaService } from './pagos.service.js';
import { RecibosCatalogoEstudio } from './recibos.service.js';

const id = new IdPipe();

@ApiTags('catalogo-estudio')
@Controller('catalogo-estudio/pagos')
export class PagosVentaCatalogoController {
  constructor(
    private readonly pagos: PagosVentaService,
    private readonly recibos: RecibosCatalogoEstudio,
  ) {}

  @Get()
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(r.pagosVentaPanel)
  @Errores('VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Pagos de ventas del catálogo por estado (por defecto, los subidos), con la venta, la obra y el cliente, para Administración (plan §6.4)',
  })
  panel(
    @Query({ schema: filtroPagosVenta }) q: FiltroPagosVenta,
    @Actual() u: UsuarioActual,
  ) {
    return this.pagos.panel(u, q);
  }

  @Post(':id/validar')
  @HttpCode(200)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(r.pagoConVenta)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PAGO_VENTA_MODIFICADO',
    'COMPROBANTE_YA_REVISADO',
  )
  @ApiOperation({
    summary:
      'Administración valida el comprobante con la fecha de acreditación: emite el recibo REC (serie de la 004) y la venta pasa a Cobrada (CA-4.2)',
  })
  validar(
    @Param('id', id) pagoId: string,
    @Body({ schema: validacionPagoVenta }) cuerpo: ValidacionPagoVenta,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.pagos.validar(u, pagoId, cuerpo, contexto);
  }

  @Post(':id/rechazar')
  @HttpCode(200)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Devuelve(r.pagoConVenta)
  @Errores(
    'NO_ENCONTRADO',
    'VALIDACION',
    'SIN_PERMISO',
    'PAGO_VENTA_MODIFICADO',
    'COMPROBANTE_YA_REVISADO',
  )
  @ApiOperation({
    summary:
      'Administración rechaza el comprobante con motivo; la venta sigue Por cobrar y el cliente puede volver a subir (CA-4.2)',
  })
  rechazar(
    @Param('id', id) pagoId: string,
    @Body({ schema: rechazoPagoVenta }) cuerpo: RechazoPagoVenta,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.pagos.rechazar(u, pagoId, cuerpo, contexto);
  }

  @Get(':id/comprobante')
  @Requiere('catalogo-estudio-ventas', 'LEER')
  @Binario('application/octet-stream', 'Comprobante (imagen o PDF)')
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Comprobante del pago o adjunto del pago manual, con el alcance de la obra; el Diseñador no',
  })
  async comprobante(
    @Param('id', id) pagoId: string,
    @Actual() u: UsuarioActual,
  ) {
    return archivoEnLinea(await this.pagos.comprobante(u, pagoId));
  }

  @Get(':id/recibo')
  @Requiere('catalogo-estudio-ventas', 'LEER')
  @Binario('application/pdf', 'Recibo interno REC en PDF')
  @Errores('NO_ENCONTRADO', 'VALIDACION', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Recibo interno REC del pago validado, en PDF (archivado o armado en el momento), con el alcance de la obra; el Diseñador no',
  })
  async recibo(@Param('id', id) pagoId: string, @Actual() u: UsuarioActual) {
    const { nombre, contenido } = await this.recibos.pdf(
      await this.pagos.conRecibo(u, pagoId),
    );
    return new StreamableFile(contenido, {
      type: 'application/pdf',
      length: contenido.length,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(nombre)}`,
    });
  }
}
