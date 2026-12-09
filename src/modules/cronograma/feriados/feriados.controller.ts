import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  type PipeTransform,
  Post,
  Query,
} from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { feriado, feriados } from '../respuestas.js';
import { FeriadosService } from './feriados.service.js';

const dia = z.iso.date();
const descripcion = z.string().trim().min(2).max(200);
const alta = z.strictObject({ fecha: dia, descripcion });
const edicion = z
  .strictObject({ fecha: dia.optional(), descripcion: descripcion.optional() })
  .refine((d) => d.fecha || d.descripcion, 'Nada que cambiar');
const filtro = z.strictObject({
  anio: z.coerce.number().int().min(2000).max(2100).optional(),
});
/** Fecha de ruta: una que no es AAAA-MM-DD no existe (404). */
class DiaPipe implements PipeTransform<string, string> {
  transform(valor: string): string {
    if (!dia.safeParse(valor).success) throw new ErrorNegocio('NO_ENCONTRADO');
    return valor;
  }
}
const fechaParam = new DiaPipe();

@ApiTags('cronograma')
@Controller('feriados')
export class FeriadosController {
  constructor(private readonly feriados: FeriadosService) {}

  @Get()
  @Devuelve(feriados)
  @Errores('SIN_PERMISO')
  @ApiOperation({
    summary:
      'Feriados que saltea el cronograma (CA-2.1); lo lee todo el personal',
  })
  listar(
    @Query({ schema: filtro }) f: z.infer<typeof filtro>,
    @Actual() u: UsuarioActual,
  ) {
    return this.feriados.listar(u, f.anio);
  }

  @Post()
  @Requiere('configuracion', 'EDITAR')
  @Devuelve(feriado, [201])
  @Errores('FERIADO_DUPLICADO')
  @ApiOperation({
    summary:
      'Alta de un feriado (Sistema; auditado): recalcula las obras afectadas',
  })
  alta(
    @Body({ schema: alta }) d: z.infer<typeof alta>,
    @Actual() u: UsuarioActual,
  ) {
    return this.feriados.alta(u, d);
  }

  @Patch(':fecha')
  @Requiere('configuracion', 'EDITAR')
  @Devuelve(feriado)
  @Errores('NO_ENCONTRADO', 'FERIADO_DUPLICADO')
  @ApiOperation({
    summary: 'Cambia la descripción o el día de un feriado (Sistema; auditado)',
  })
  editar(
    @Param('fecha', fechaParam) fecha: string,
    @Body({ schema: edicion }) d: z.infer<typeof edicion>,
    @Actual() u: UsuarioActual,
  ) {
    return this.feriados.editar(u, fecha, d);
  }

  @Delete(':fecha')
  @HttpCode(204)
  @Requiere('configuracion', 'EDITAR')
  @Errores('NO_ENCONTRADO')
  @ApiOperation({ summary: 'Quita un feriado (Sistema; auditado)' })
  async baja(
    @Param('fecha', fechaParam) fecha: string,
    @Actual() u: UsuarioActual,
  ) {
    await this.feriados.baja(u, fecha);
  }
}
