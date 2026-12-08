import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { AumentosService } from './aumentos.service.js';
import * as e from './esquemas.js';
import * as respuestas from './respuestas.js';

const RECURSO = 'catalogo-trabajos-plantillas';

@ApiTags('catalogo')
@Controller()
export class AumentosController {
  constructor(private readonly aumentos: AumentosService) {}

  @Post('aumentos-masivos/vista-previa')
  @HttpCode(200)
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.vistaPrevia)
  @ApiOperation({
    summary:
      'Cuántos ítems cambian y ejemplos antes → después; no aplica nada (CA-2.2)',
  })
  vistaPrevia(@Body({ schema: e.aumento }) a: e.Aumento) {
    return this.aumentos.vistaPrevia(a);
  }

  @Post('aumentos-masivos')
  @Requiere(RECURSO, 'EDITAR')
  @Devuelve(respuestas.aumentoAplicado)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Aplica el porcentaje a los campos y rubros elegidos, al centavo; devuelve los borradores afectados (CA-2.1 a CA-2.4)',
  })
  aplicar(
    @Body({ schema: e.aumento }) a: e.Aumento,
    @Actual() u: UsuarioActual,
  ) {
    return this.aumentos.aplicar(a, u);
  }

  @Post('presupuestos/actualizar-precios')
  @HttpCode(200)
  @Requiere('presupuesto-costos', 'EDITAR')
  @Devuelve(respuestas.preciosActualizados)
  @Errores('NO_ENCONTRADO', 'PRESUPUESTO_NO_EDITABLE')
  @ApiOperation({
    summary:
      'Los borradores elegidos toman los precios vigentes del catálogo; los ítems libres no cambian (CA-2.4)',
  })
  actualizarPrecios(
    @Body({ schema: e.actualizarPrecios }) d: e.ActualizarPrecios,
    @Actual() u: UsuarioActual,
  ) {
    return this.aumentos.actualizarPrecios(d, u);
  }
}
