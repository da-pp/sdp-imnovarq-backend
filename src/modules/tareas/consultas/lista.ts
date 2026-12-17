import { Controller, Get, Injectable, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import type { EstadoTarea } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import * as r from '../respuestas.js';

/** Administración solo ve lo que hay que pagar o ya se pagó (permisos.md). */
const DE_ADMINISTRACION: EstadoTarea[] = ['APROBADA', 'PAGADA'];

const dia = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

/** Plan §6: las tareas de una obra, para la Arquitecta y Administración. */
@Injectable()
export class ListaTareas {
  constructor(private readonly prisma: PrismaService) {}

  async deObra(u: UsuarioActual, obraId: string, estado?: EstadoTarea) {
    if (u.perfil !== 'ARQUITECTA' && u.perfil !== 'ADMINISTRACION')
      throw new ErrorNegocio('SIN_PERMISO');
    const obra = await this.prisma.obra.findUnique({
      where: { id: obraId },
      select: { id: true },
    });
    if (!obra) throw new ErrorNegocio('NO_ENCONTRADO');
    const permitidos =
      u.perfil === 'ADMINISTRACION' ? DE_ADMINISTRACION : undefined;
    if (estado && permitidos && !permitidos.includes(estado)) return [];
    const ts = await this.prisma.tarea.findMany({
      where: {
        obraId,
        estado: estado ?? (permitidos ? { in: permitidos } : undefined),
      },
      include: {
        contratistaPrevisto: {
          select: { id: true, nombre: true, apellido: true },
        },
        evidencias: {
          select: { ronda: true },
          orderBy: { ronda: 'desc' },
          take: 1,
        },
      },
      orderBy: [{ orden: 'asc' }, { id: 'asc' }],
    });
    return ts.map((t) => ({
      id: t.id,
      titulo: t.titulo,
      estado: t.estado,
      etapaId: t.etapaId,
      contratista: t.contratistaPrevisto,
      monto: t.montoContratista?.toFixed(2) ?? null,
      inicio: dia(t.inicio),
      fin: dia(t.fin),
      inicioReal: t.inicioReal?.toISOString() ?? null,
      aprobadaEn: t.aprobadaEn?.toISOString() ?? null,
      ronda: t.evidencias[0]?.ronda ?? 0,
    }));
  }
}

const id = new IdPipe();
const filtroEstado = r.estadoTarea.optional();

@ApiTags('tareas')
@Controller('obras/:id/tareas')
export class ListaTareasController {
  constructor(private readonly lista: ListaTareas) {}

  @Get()
  @Requiere('tareas', 'LEER')
  @Devuelve(r.tareasDeObra)
  @ApiQuery({ name: 'estado', required: false, enum: r.estadoTarea.options })
  @Errores('NO_ENCONTRADO', 'SIN_PERMISO')
  @ApiOperation({
    summary:
      'Tareas de la obra con estado, contratista, monto, fechas y ronda; Administración, solo aprobadas o pagadas (plan §6)',
  })
  listar(
    @Param('id', id) obraId: string,
    @Query('estado', { schema: filtroEstado })
    estado: z.infer<typeof filtroEstado>,
    @Actual() u: UsuarioActual,
  ) {
    return this.lista.deObra(u, obraId, estado);
  }
}
