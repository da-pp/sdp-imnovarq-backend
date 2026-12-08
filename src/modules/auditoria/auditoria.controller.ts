import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { Actual, type UsuarioActual } from '../auth/sesion-actual.js';
import { Requiere } from '../permisos/requiere.js';
import { Devuelve } from '../../common/openapi/documentar.js';
import { paginaAuditoria } from './respuestas.js';

const filtros = z.object({
  usuarioId: z.uuid().optional(),
  accion: z.string().trim().min(1).max(60).optional(),
  entidad: z.string().trim().min(1).max(60).optional(),
  entidadId: z.string().trim().min(1).max(100).optional(),
  obraId: z.uuid().optional(),
  desde: z.iso.datetime({ offset: true }).optional(),
  hasta: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).optional(),
});

const PREFIJO_ARQUITECTA = 'PERMISO_';

const codificar = (r: { fecha: Date; id: string }) =>
  Buffer.from(`${r.fecha.toISOString()}|${r.id}`).toString('base64url');

function decodificar(cursor: string): { fecha: Date; id: string } {
  const [fecha, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const f = new Date(fecha);
  if (!id || Number.isNaN(f.getTime()) || !z.uuid().safeParse(id).success) {
    throw new ErrorNegocio('VALIDACION', 'cursor inválido');
  }
  return { fecha: f, id };
}

/** RF-10: consulta de la auditoría. No hay rutas de escritura (CA-10.3). */
@ApiTags('auditoria')
@Controller('auditoria')
export class AuditoriaController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Requiere('auditoria', 'LEER')
  @Devuelve(paginaAuditoria)
  @ApiOperation({
    summary:
      'Registros de auditoría con filtros, de lo más nuevo a lo más viejo (CA-10.2)',
  })
  async listar(
    @Query({ schema: filtros }) q: z.infer<typeof filtros>,
    @Actual() u: UsuarioActual,
  ) {
    const where: Prisma.RegistroAuditoriaWhereInput = {
      usuarioId: q.usuarioId,
      entidad: q.entidad,
      entidadId: q.entidadId,
      obraId: q.obraId,
      accion: q.accion,
      fecha:
        q.desde || q.hasta
          ? {
              gte: q.desde && new Date(q.desde),
              lte: q.hasta && new Date(q.hasta),
            }
          : undefined,
    };
    // La Arquitecta solo ve los cambios de permisos (CA-9.3).
    if (u.perfil === 'ARQUITECTA') {
      if (q.accion && !q.accion.startsWith(PREFIJO_ARQUITECTA))
        throw new ErrorNegocio('SIN_PERMISO');
      where.accion = q.accion ?? { startsWith: PREFIJO_ARQUITECTA };
    }
    const condiciones: Prisma.RegistroAuditoriaWhereInput[] = [where];
    if (q.cursor) {
      const c = decodificar(q.cursor);
      condiciones.push({
        OR: [{ fecha: { lt: c.fecha } }, { fecha: c.fecha, id: { lt: c.id } }],
      });
    }
    const filas = await this.prisma.registroAuditoria.findMany({
      where: { AND: condiciones },
      orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
    });
    const items = filas.slice(0, q.limit);
    return {
      items,
      siguienteCursor:
        filas.length > q.limit ? codificar(items[items.length - 1]) : null,
    };
  }
}
