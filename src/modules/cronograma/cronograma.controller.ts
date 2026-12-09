import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import { IdPipe } from '../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { Requiere } from '../permisos/requiere.js';
import { loteDeCambios, type LoteDeCambios } from './cambios/esquemas.js';
import { CronogramaService } from './cronograma.service.js';
import { GeneracionCronograma } from './generacion/generacion.service.js';
import * as respuestas from './respuestas.js';

const id = new IdPipe();

@ApiTags('cronograma')
@Controller('obras/:id/cronograma')
export class CronogramaController {
  constructor(
    private readonly cronograma: CronogramaService,
    private readonly generacion: GeneracionCronograma,
  ) {}

  @Get()
  @Requiere('cronograma-gantt', 'LEER')
  @Devuelve(respuestas.cronograma)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'El Gantt de la obra: tareas por etapa, dependencias, ruta crítica, conflictos y desvío contra la línea base (RF-6)',
  })
  ver(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.cronograma.ver(u, obraId);
  }

  @Post('cambios')
  @HttpCode(200)
  @Requiere('cronograma-gantt', 'EDITAR')
  @Devuelve(respuestas.cronograma)
  @Errores(
    'NO_ENCONTRADO',
    'CRONOGRAMA_MODIFICADO',
    'DEPENDENCIA_CIRCULAR',
    'DEPENDENCIA_ENTRE_OBRAS',
    'CONFLICTO_CONTRATISTA',
    'TAREA_SIN_TURNOS',
    'TRANSICION_INVALIDA',
    'CUOTA_NO_VINCULABLE',
    'HITO_YA_APROBADO',
    'VALIDACION',
  )
  @ApiOperation({
    summary:
      'Aplica un lote de cambios y recalcula la obra (RF-1 a RF-6, CA-8.2); con simular, valida y devuelve el resultado sin guardar (CA-6.2)',
  })
  cambiar(
    @Param('id', id) obraId: string,
    @Body({ schema: loteDeCambios }) lote: LoteDeCambios,
    @Actual() u: UsuarioActual,
  ) {
    return this.cronograma.cambiar(u, obraId, lote);
  }

  @Post('generar')
  @HttpCode(200)
  @Requiere('cronograma-gantt', 'EDITAR')
  @Devuelve(respuestas.cronograma)
  @Errores('NO_ENCONTRADO', 'CRONOGRAMA_YA_GENERADO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'Genera la propuesta de cronograma de una obra que no lo tiene (obras previas a la 006; RF-1)',
  })
  async generar(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    await this.generacion.aPedido(u, obraId);
    return this.cronograma.ver(u, obraId);
  }
}
