import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { lineasBase } from '../respuestas.js';
import { LineaBaseService } from './linea-base.service.js';

const id = new IdPipe();
const alta = z.strictObject({ motivo: z.string().trim().min(3).max(500) });

@ApiTags('cronograma')
@Controller('obras/:id/cronograma/lineas-base')
export class LineaBaseController {
  constructor(private readonly lineas: LineaBaseService) {}

  @Get()
  @Requiere('cronograma-gantt', 'LEER')
  @Devuelve(lineasBase)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Historial de líneas base de la obra (RF-7)' })
  historial(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.lineas.historial(u, obraId);
  }

  @Post()
  @Requiere('cronograma-gantt', 'EDITAR')
  @Devuelve(lineasBase, [201])
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'Nueva línea base por un adicional aprobado, con motivo (CA-7.2); obra en curso',
  })
  alta(
    @Param('id', id) obraId: string,
    @Body({ schema: alta }) d: z.infer<typeof alta>,
    @Actual() u: UsuarioActual,
  ) {
    return this.lineas.alta(u, obraId, d.motivo);
  }
}
