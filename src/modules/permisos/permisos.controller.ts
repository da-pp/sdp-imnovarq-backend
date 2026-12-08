import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Contexto, type ContextoPeticion } from '../../common/contexto.js';
import { actor, Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { ACCIONES, MATRIZ_BASE, type SlugRecurso } from './matriz-base.js';
import { PermisosService } from './permisos.service.js';
import { Requiere } from './requiere.js';
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import * as respuestas from './respuestas.js';

const cambios = z
  .array(
    z.object({
      perfil: z.enum([
        'ARQUITECTA',
        'DISENADOR',
        'CLIENTE',
        'CONTACTO',
        'ADMINISTRACION',
        'CONTRATISTA',
        'SISTEMA',
      ]),
      recurso: z.enum(
        Object.keys(MATRIZ_BASE) as [SlugRecurso, ...SlugRecurso[]],
      ),
      accion: z.enum(ACCIONES),
      permitido: z.boolean(),
    }),
  )
  .min(1)
  .max(1000);

/** RF-9: matriz de permisos. La Arquitecta la ve; solo Sis la edita. */
@ApiTags('permisos')
@Controller('permisos')
export class PermisosController {
  constructor(private readonly permisos: PermisosService) {}

  @Get()
  @Requiere('configuracion', 'LEER')
  @Devuelve(respuestas.matrizPermisos)
  @ApiOperation({
    summary:
      'Matriz vigente, con las restricciones duras marcadas como no editables',
  })
  matriz() {
    return this.permisos.matriz();
  }

  @Put()
  @Requiere('configuracion', 'EDITAR')
  @Devuelve(respuestas.cambiosPermisos)
  @Errores('PERMISO_NO_EDITABLE')
  @ApiOperation({
    summary: 'Aplica un lote de cambios de forma atómica (CA-9.1, CA-9.2)',
  })
  async cambiar(
    @Body({ schema: cambios }) lote: z.infer<typeof cambios>,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return { cambios: await this.permisos.cambiar(lote, actor(u), contexto) };
  }
}
