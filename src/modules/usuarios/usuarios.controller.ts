import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Contexto, type ContextoPeticion } from '../../common/contexto.js';
import { actor, Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { Requiere } from '../permisos/requiere.js';
import { UsuariosService } from './usuarios.service.js';
import { protegerContacto } from '../../common/privacidad/enmascarar.js';
import type { UsuarioPublico } from './usuario-publico.js';

/** CA-1.5: lo que ve quien pide (Sis ve enmascarados a clientes y contactos). */
const para =
  (lector: UsuarioActual) =>
  (u: UsuarioPublico): UsuarioPublico =>
    protegerContacto(u, lector);
import { Devuelve, Errores } from '../../common/openapi/documentar.js';
import * as respuestas from './respuestas.js';

const PERFILES_INTERNOS = [
  'ARQUITECTA',
  'ADMINISTRACION',
  'DISENADOR',
  'CONTRATISTA',
] as const;

const alta = z.object({
  nombre: z.string().trim().min(1).max(100),
  apellido: z.string().trim().min(1).max(100),
  email: z.email().max(254),
  // Clientes y contactos se crean desde el presupuesto; Sis se crea por semilla.
  perfil: z.enum(PERFILES_INTERNOS),
});

const listado = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.uuid().optional(),
  perfil: z
    .enum([
      'ARQUITECTA',
      'DISENADOR',
      'CLIENTE',
      'CONTACTO',
      'ADMINISTRACION',
      'CONTRATISTA',
      'SISTEMA',
    ])
    .optional(),
  estado: z.enum(['INVITADA', 'ACTIVA', 'BLOQUEADA', 'BAJA']).optional(),
});

const transferencia = z.object({
  nuevaId: z.uuid(),
  saliente: z.enum(['BLOQUEADA', 'BAJA']),
});

/** RF-1 y RF-6. Solo Sis edita cuentas (regla de negocio 1). */
@ApiTags('usuarios')
@Controller('usuarios')
export class UsuariosController {
  constructor(private readonly usuarios: UsuariosService) {}

  @Get()
  @Requiere('cuentas-usuario', 'LEER')
  @Devuelve(respuestas.paginaUsuarios)
  @ApiOperation({
    summary: 'Lista las cuentas, de la más nueva a la más vieja',
  })
  async listar(
    @Query({ schema: listado }) q: z.infer<typeof listado>,
    @Actual() u: UsuarioActual,
  ) {
    const pagina = await this.usuarios.listar(q);
    return { ...pagina, items: pagina.items.map(para(u)) };
  }

  @Post()
  @Requiere('cuentas-usuario', 'EDITAR')
  @Devuelve(respuestas.usuario)
  @Errores('EMAIL_DUPLICADO')
  @ApiOperation({
    summary: 'Da de alta una cuenta interna en estado Invitada (RF-1)',
  })
  crear(
    @Body({ schema: alta }) datos: z.infer<typeof alta>,
    @Actual() u: UsuarioActual,
    @Contexto() contexto: ContextoPeticion,
  ) {
    return this.usuarios.alta(datos, actor(u), contexto);
  }

  @Post(':id/bloquear')
  @HttpCode(200)
  @Requiere('cuentas-usuario', 'EDITAR')
  @Devuelve(respuestas.usuario)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA', 'ULTIMA_ARQUITECTA')
  @ApiOperation({ summary: 'Bloquea la cuenta y cierra sus sesiones (CA-6.1)' })
  async bloquear(
    @Param('id') id: string,
    @Actual() u: UsuarioActual,
    @Contexto() c: ContextoPeticion,
  ) {
    return para(u)(
      await this.usuarios.cambiarEstado(id, 'bloquear', actor(u), c),
    );
  }

  @Post(':id/desbloquear')
  @HttpCode(200)
  @Requiere('cuentas-usuario', 'EDITAR')
  @Devuelve(respuestas.usuario)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA')
  @ApiOperation({ summary: 'Desbloquea la cuenta (CA-6.1)' })
  async desbloquear(
    @Param('id') id: string,
    @Actual() u: UsuarioActual,
    @Contexto() c: ContextoPeticion,
  ) {
    return para(u)(
      await this.usuarios.cambiarEstado(id, 'desbloquear', actor(u), c),
    );
  }

  @Post(':id/baja')
  @HttpCode(200)
  @Requiere('cuentas-usuario', 'EDITAR')
  @Devuelve(respuestas.usuario)
  @Errores(
    'NO_ENCONTRADO',
    'TRANSICION_INVALIDA',
    'ULTIMA_ARQUITECTA',
    'CONTRATISTA_CON_TAREAS',
  )
  @ApiOperation({
    summary: 'Baja lógica: conserva el registro (CA-6.2, CA-6.3, CA-6.4)',
  })
  async baja(
    @Param('id') id: string,
    @Actual() u: UsuarioActual,
    @Contexto() c: ContextoPeticion,
  ) {
    return para(u)(await this.usuarios.cambiarEstado(id, 'baja', actor(u), c));
  }

  @Post('transferir-arquitecta')
  @HttpCode(200)
  @Requiere('cuentas-usuario', 'EDITAR')
  @Devuelve(respuestas.transferencia)
  @Errores('NO_ENCONTRADO', 'TRANSICION_INVALIDA', 'ULTIMA_ARQUITECTA')
  @ApiOperation({
    summary:
      'Transfiere el rol de Arquitecta a otro usuario interno activo; la anterior queda bloqueada o de baja (CA-6.5)',
  })
  transferirArquitecta(
    @Body({ schema: transferencia }) datos: z.infer<typeof transferencia>,
    @Actual() u: UsuarioActual,
    @Contexto() c: ContextoPeticion,
  ) {
    return this.usuarios.transferirArquitecta(
      datos.nuevaId,
      datos.saliente,
      actor(u),
      c,
    );
  }

  @Post(':id/resetear-2fa')
  @HttpCode(200)
  @Requiere('cuentas-usuario', 'EDITAR')
  @Devuelve(respuestas.usuario)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary: 'Resetea el 2FA del usuario y le avisa por email (CA-4.3)',
  })
  async resetearDosfa(
    @Param('id') id: string,
    @Actual() u: UsuarioActual,
    @Contexto() c: ContextoPeticion,
  ) {
    return para(u)(await this.usuarios.resetearDosfa(id, actor(u), c));
  }
}
