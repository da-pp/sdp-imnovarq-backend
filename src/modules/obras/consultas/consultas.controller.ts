import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as respuestas from '../respuestas.js';
import { ConsultasObras } from './consultas.service.js';

const id = new IdPipe();

export const filtroObras = z.strictObject({
  estado: z
    .enum([
      'PENDIENTE_DE_INICIO',
      'EN_CURSO',
      'SUSPENDIDA',
      'FINALIZADA',
      'EN_GARANTIA',
      'CERRADA',
      'CANCELADA',
    ])
    .optional(),
});

@ApiTags('obras')
@Controller()
export class ConsultasController {
  constructor(private readonly consultas: ConsultasObras) {}

  @Get('obras')
  @Requiere('obra-ficha-tecnica', 'LEER')
  @Devuelve(respuestas.listaObras)
  @ApiOperation({
    summary:
      'Las obras que el perfil alcanza, por estado y por fecha estimada de fin (CA-8.3)',
  })
  lista(
    @Query({ schema: filtroObras }) q: z.infer<typeof filtroObras>,
    @Actual() u: UsuarioActual,
  ) {
    return this.consultas.lista(u, q.estado);
  }

  @Get('obras/:id')
  @Requiere('obra-ficha-tecnica', 'LEER')
  @Devuelve(respuestas.carpetaObra)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'La carpeta de la obra: datos, pestañas del perfil y resumen (CA-8.1, CA-8.2)',
  })
  carpeta(@Param('id', id) obraId: string, @Actual() u: UsuarioActual) {
    return this.consultas.carpeta(u, obraId);
  }

  @Get('totales-obras-iniciadas')
  @Requiere('presupuesto-cliente', 'LEER')
  @Devuelve(respuestas.totalesIniciadas)
  @ApiOperation({
    summary:
      'Sis (y la Arquitecta): total del presupuesto de las obras iniciadas, por moneda; nada más de las obras (spec 005 §3)',
  })
  totalesIniciadas(@Actual() u: UsuarioActual) {
    return this.consultas.totalesIniciadas(u);
  }

  @Get('dashboard')
  @Requiere('dashboard-global', 'LEER')
  @Devuelve(respuestas.dashboard)
  @ApiOperation({
    summary:
      'Tablero global de la Arquitecta: obras por estado, atrasos, incidencias y cobros vencidos (CA-8.4)',
  })
  dashboard() {
    return this.consultas.dashboard();
  }
}
