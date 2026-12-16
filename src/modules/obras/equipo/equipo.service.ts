import { Inject, Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoObras } from '../acceso.js';
import {
  TAREAS_ASIGNADAS,
  type TareasAsignadasPort,
} from '../puertos/puertos.js';
import { vistaObra } from '../vistas.js';
import type { EdicionObra } from './esquemas.js';

/** Estados en los que la obra ya no se edita. */
const FINALES = ['CANCELADA', 'CERRADA'];

const persona = { id: true, nombre: true, apellido: true } as const;

/**
 * RF-3: el equipo. El diseñador es opcional (sin él, la obra es "sin
 * diseño"); los contratistas salen de sus tareas (007). Al asignar, aviso y
 * la obra entra en su alcance (CA-3.3).
 */
@Injectable()
export class EquipoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoObras,
    @Inject(TAREAS_ASIGNADAS) private readonly tareas: TareasAsignadasPort,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  async editar(u: UsuarioActual, obraId: string, datos: EdicionObra) {
    const antes = await this.acceso.obra(u, obraId);
    if (FINALES.includes(antes.estado))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'Una obra cancelada o cerrada no se edita',
      );
    let disenador: { email: string; nombre: string } | null = null;
    if (datos.disenadorId) {
      disenador = await this.prisma.usuario.findFirst({
        where: { id: datos.disenadorId, perfil: 'DISENADOR', estado: 'ACTIVA' },
        select: { email: true, nombre: true },
      });
      if (!disenador)
        throw new ErrorNegocio('VALIDACION', 'No es un diseñador activo', {
          errores: [
            { campo: 'disenadorId', mensaje: 'Elegí un diseñador activo' },
          ],
        });
    }
    // 008 (H7): sin diseñador la obra queda "sin diseño"; con versiones, no.
    if (
      datos.disenadorId === null &&
      antes.disenadorId &&
      (await this.prisma.versionDiseno.count({ where: { obraId } }))
    )
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'La obra ya tiene diseño en curso: cambiá de diseñador en lugar de quitarlo',
      );
    const obra = await this.prisma.obra.update({
      where: { id: obraId },
      data: {
        // Un cambio del equipo invalida un inicio con la versión vieja (la guarda
        // del diseño aprobado depende de tener diseñador).
        version: { increment: 1 },
        ...(datos.nombre !== undefined ? { nombre: datos.nombre } : {}),
        ...(datos.disenadorId !== undefined
          ? {
              disenadorId: datos.disenadorId,
              tieneDiseno: datos.disenadorId !== null,
            }
          : {}),
      },
    });
    if (disenador && antes.disenadorId !== obra.disenadorId)
      await this.notificador.enviar({
        tipo: 'OBRA_ASIGNADA',
        para: disenador.email,
        datos: {
          obraId,
          nombre: obra.nombre,
          rol: 'DISENADOR',
          destinatario: disenador.nombre,
        },
      });
    return vistaObra(obra);
  }

  async equipo(u: UsuarioActual, obraId: string) {
    const obra = await this.acceso.obra(u, obraId);
    const [disenador, ids] = await Promise.all([
      obra.disenadorId
        ? this.prisma.usuario.findUnique({
            where: { id: obra.disenadorId },
            select: persona,
          })
        : null,
      this.tareas.contratistas(obraId),
    ]);
    const contratistas = ids.length
      ? await this.prisma.usuario.findMany({
          where: { id: { in: ids } },
          select: persona,
          orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }],
        })
      : [];
    return { disenador, tieneDiseno: obra.tieneDiseno, contratistas };
  }
}
