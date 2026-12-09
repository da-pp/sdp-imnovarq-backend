import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import type { ContactoExterno } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { AlcanceClientes } from '../alcance.js';
import * as respuestas from '../respuestas.js';
import { exigirClienteVigente } from '../vigente.js';

const opcional = (max: number) => z.string().trim().min(1).max(max).optional();

const alta = z
  .strictObject({
    clienteId: z.uuid().optional(),
    obraId: z.uuid().optional(),
    nombre: z.string().trim().min(1).max(200),
    rol: opcional(100),
    telefono: opcional(30),
    email: z.email().max(254).optional(),
    notas: opcional(2000),
  })
  .refine((d) => d.clienteId || d.obraId, {
    message: 'hace falta un cliente o una obra',
    path: ['clienteId'],
  });

const filtro = z
  .object({ clienteId: z.uuid().optional(), obraId: z.uuid().optional() })
  .refine((d) => d.clienteId || d.obraId, 'hace falta un cliente o una obra');

const publico = (c: ContactoExterno) => ({
  id: c.id,
  clienteId: c.clienteId,
  obraId: c.obraId,
  nombre: c.nombre,
  rol: c.rol,
  telefono: c.telefono,
  email: c.email,
  notas: c.notas,
  createdAt: c.createdAt,
});

/**
 * RF-6: contactos sin usuario. No tienen cuenta ni credenciales: ninguna
 * ruta de autenticación los conoce (CA-6.2).
 */
@ApiTags('clientes')
@Controller('contactos-externos')
export class ContactosExternosController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceClientes,
  ) {}

  @Post()
  @Requiere('clientes-citas-relevamiento', 'EDITAR')
  @Devuelve(respuestas.contactoExterno)
  @Errores('NO_ENCONTRADO', 'CLIENTE_INACTIVO')
  @ApiOperation({
    summary:
      'Contacto sin acceso ligado a un cliente (no inactivo) o una obra (CA-6.1)',
  })
  async alta(@Body({ schema: alta }) datos: z.infer<typeof alta>) {
    const c = await this.prisma.$transaction(async (tx) => {
      if (datos.clienteId) await exigirClienteVigente(tx, datos.clienteId);
      return tx.contactoExterno.create({ data: datos });
    });
    return publico(c);
  }

  @Get()
  @Requiere('clientes-citas-relevamiento', 'LEER')
  @Devuelve(respuestas.listaContactosExternos)
  @ApiOperation({ summary: 'Contactos externos de un cliente o una obra' })
  async listar(
    @Query({ schema: filtro }) q: z.infer<typeof filtro>,
    @Actual() u: UsuarioActual,
  ) {
    if ((await this.alcance.general(u)) !== 'COMPLETO')
      throw new ErrorNegocio('SIN_PERMISO');
    const filas = await this.prisma.contactoExterno.findMany({
      where: { clienteId: q.clienteId, obraId: q.obraId },
      orderBy: { createdAt: 'asc' },
    });
    return { items: filas.map(publico) };
  }
}
