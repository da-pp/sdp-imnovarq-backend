import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { Contexto, type ContextoPeticion } from '../../../common/contexto.js';
import {
  Binario,
  Devuelve,
  Errores,
} from '../../../common/openapi/documentar.js';
import {
  Actual,
  Publico,
  SesionOpcional,
  type UsuarioActual,
} from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { archivoEnLinea } from '../../legajos/descarga.js';
import { PartidasPendientesService } from '../../presupuestos/partidas/partidas-pendientes.service.js';
import { PlanosPartidaService } from '../../presupuestos/partidas/planos.service.js';
import { AceptacionService } from './aceptacion.service.js';
import * as e from './esquemas.js';
import { PublicoService } from './publico.service.js';
import * as respuestas from './respuestas.js';

@ApiTags('publico')
@Controller('publico/presupuestos')
export class PublicoPresupuestosController {
  constructor(
    private readonly publico: PublicoService,
    private readonly aceptacion: AceptacionService,
    private readonly pendientes: PartidasPendientesService,
    private readonly planos: PlanosPartidaService,
  ) {}

  @Get(':token')
  @Publico()
  @Devuelve(respuestas.presupuestoPublico)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Versión cliente por el link; registra la apertura y la primera lo pasa a Visto (CA-13.1, CA-14.1)',
  })
  ver(@Param('token') token: string, @Contexto() c: ContextoPeticion) {
    return this.publico.ver(token, c.ip);
  }

  @Get(':token/partidas/:partidaId/plano')
  @Publico()
  @Binario(
    'application/octet-stream',
    'Plano de la partida: imagen sin EXIF o PDF',
  )
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Plano de referencia de la partida por el link, sin cuenta (003 CA-7.1, spec 014 N-072)',
  })
  async plano(
    @Param('token') token: string,
    @Param('partidaId') partidaId: string,
  ) {
    const p = await this.publico.porToken(token);
    if (!/^[0-9a-f-]{36}$/i.test(partidaId))
      throw new ErrorNegocio('NO_ENCONTRADO');
    return archivoEnLinea(await this.planos.abrir(p.id, partidaId));
  }

  @Post(':token/aceptar')
  @HttpCode(200)
  @SesionOpcional()
  @Devuelve(respuestas.aceptado)
  @Errores(
    'NO_ENCONTRADO',
    'TERMINOS_REQUERIDOS',
    'SIN_PARTIDAS_ACEPTADAS',
    'SESION_REQUERIDA',
    'PERMISO_INSUFICIENTE',
    'PRESUPUESTO_VENCIDO',
    'PRESUPUESTO_ANULADO',
    'VERSION_REEMPLAZADA',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'Acepta con términos; un encargo, las partidas tildadas. Si la ficha tiene cuenta, exige la sesión del cliente o de un contacto con permiso Completo (CA-15.1, CA-15.2, D-024)',
  })
  aceptar(
    @Param('token') token: string,
    @Body({ schema: e.aceptacion }) d: e.Aceptacion,
    @Contexto() c: ContextoPeticion,
    @Actual() u?: UsuarioActual,
  ) {
    return this.aceptacion.aceptar(token, d, c, u);
  }

  @Post(':token/partidas/aceptar')
  @HttpCode(200)
  @Requiere('presupuesto-cliente', 'APROBAR')
  @Devuelve(respuestas.aceptado)
  @Errores(
    'NO_ENCONTRADO',
    'TERMINOS_REQUERIDOS',
    'SIN_PARTIDAS_ACEPTADAS',
    'PERMISO_INSUFICIENTE',
    'PARTIDA_VENCIDA',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'Desde el link y con sesión, acepta partidas pendientes y vigentes de un encargo aceptado en parte (CA-19.1)',
  })
  async aceptarPendientes(
    @Param('token') token: string,
    @Body({ schema: e.aceptacion }) d: e.Aceptacion,
    @Contexto() c: ContextoPeticion,
    @Actual() u: UsuarioActual,
  ) {
    const p = await this.publico.porToken(token);
    return this.pendientes.aceptar(p.id, d, c, u);
  }

  @Post(':token/pedir-cambios')
  @HttpCode(200)
  @SesionOpcional()
  @Devuelve(respuestas.respuestaCliente)
  @Errores(
    'NO_ENCONTRADO',
    'SESION_REQUERIDA',
    'PERMISO_INSUFICIENTE',
    'PRESUPUESTO_VENCIDO',
    'PRESUPUESTO_ANULADO',
    'VERSION_REEMPLAZADA',
    'TRANSICION_INVALIDA',
  )
  @ApiOperation({
    summary:
      'Pide cambios con un comentario: pasa a Cambios solicitados y avisa a la Arquitecta (CA-16.1, CA-16.2)',
  })
  pedirCambios(
    @Param('token') token: string,
    @Body({ schema: e.pedidoCambios }) d: e.PedidoCambios,
    @Actual() u?: UsuarioActual,
  ) {
    return this.publico.pedirCambios(token, d.comentario, u);
  }

  @Post(':token/pedir-actualizacion')
  @HttpCode(200)
  @Publico()
  @Devuelve(respuestas.respuestaCliente)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'Desde un presupuesto vencido, pide a la Arquitecta una versión actualizada (CA-17.2)',
  })
  pedirActualizacion(@Param('token') token: string) {
    return this.publico.pedirActualizacion(token);
  }

  @Get(':token/pdf')
  @Publico()
  @Binario('application/pdf', 'El PDF del presupuesto')
  @Errores('NO_ENCONTRADO', 'PRESUPUESTO_ANULADO')
  @ApiOperation({ summary: 'PDF de la versión, sin costos (CA-14.4)' })
  async pdf(@Param('token') token: string) {
    const d = await this.publico.pdf(token);
    return new StreamableFile(d.contenido, {
      type: 'application/pdf',
      disposition: `attachment; filename="${d.nombre}"`,
    });
  }
}
