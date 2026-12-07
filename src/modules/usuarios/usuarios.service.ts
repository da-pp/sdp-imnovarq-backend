import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { ContextoPeticion } from '../../common/contexto.js';
import {
  ErrorNegocio,
  siOtraArquitectaActiva,
} from '../../common/errores/error-negocio.js';
import {
  LEGAJOS,
  type LegajosPort,
  NOTIFICADOR,
  type NotificadorPort,
  TAREAS_ABIERTAS,
  type TareasAbiertasPort,
} from '../../common/puertos.js';
import type { Usuario } from '../../generated/prisma/client.js';
import type { EstadoUsuario, Perfil } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import {
  type AccionAuditoria,
  AuditoriaService,
} from '../auditoria/auditoria.service.js';
import { DosfaService } from '../auth/dosfa.service.js';
import { RecuperacionService } from '../auth/recuperacion.service.js';
import { TokensService } from '../auth/tokens.service.js';
import { usuarioPublico } from './usuario-publico.js';

export type AccionEstado = 'bloquear' | 'desbloquear' | 'baja';

const TRANSICIONES: Record<
  AccionEstado,
  { desde: EstadoUsuario[]; hacia: EstadoUsuario; auditoria: AccionAuditoria }
> = {
  bloquear: {
    desde: ['ACTIVA', 'INVITADA'],
    hacia: 'BLOQUEADA',
    auditoria: 'USUARIO_BLOQUEO',
  },
  desbloquear: {
    desde: ['BLOQUEADA'],
    hacia: 'ACTIVA',
    auditoria: 'USUARIO_DESBLOQUEO',
  },
  baja: {
    desde: ['ACTIVA', 'INVITADA', 'BLOQUEADA'],
    hacia: 'BAJA',
    auditoria: 'USUARIO_BAJA',
  },
};

const esUuid = (id: string) => z.uuid().safeParse(id).success;

/** RF-1 y RF-6: cuentas internas gestionadas por Sis. */
@Injectable()
export class UsuariosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly recuperacion: RecuperacionService,
    private readonly tokens: TokensService,
    private readonly dosfa: DosfaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(LEGAJOS) private readonly legajos: LegajosPort,
    @Inject(TAREAS_ABIERTAS) private readonly tareas: TareasAbiertasPort,
  ) {}

  async listar(q: {
    limit: number;
    cursor?: string;
    perfil?: Perfil;
    estado?: EstadoUsuario;
  }) {
    const filas = await this.prisma.usuario.findMany({
      where: {
        perfil: q.perfil,
        estado: q.estado,
        ...(q.cursor ? { id: { lt: q.cursor } } : {}),
      },
      orderBy: { id: 'desc' },
      take: q.limit + 1,
    });
    const items = filas.slice(0, q.limit);
    return {
      items: items.map(usuarioPublico),
      siguienteCursor:
        filas.length > q.limit ? items[items.length - 1].id : null,
    };
  }

  /** CA-1.1 a CA-1.4: alta en estado Invitada, link de 72 h, legajo del contratista y auditoría. */
  async alta(
    datos: { nombre: string; apellido: string; email: string; perfil: Perfil },
    porId: string,
    contexto: ContextoPeticion,
  ) {
    const email = datos.email.toLowerCase();
    if (await this.prisma.usuario.findUnique({ where: { email } }))
      throw new ErrorNegocio('EMAIL_DUPLICADO');

    const { usuario, token } = await this.prisma
      .$transaction(async (tx) => {
        const usuario = await tx.usuario.create({
          data: { ...datos, email, estado: 'INVITADA', createdById: porId },
        });
        const token = await this.recuperacion.crearActivacion(usuario.id, tx);
        await this.auditoria.registrar(
          {
            accion: 'USUARIO_ALTA',
            usuarioId: porId,
            contexto,
            entidad: 'usuario',
            entidadId: usuario.id,
            detalle: { perfil: datos.perfil, email },
          },
          tx,
        );
        return { usuario, token };
      })
      .catch((e: unknown) => {
        // Alta simultánea con el mismo email: el índice único decide.
        if ((e as { code?: string }).code === 'P2002')
          throw new ErrorNegocio('EMAIL_DUPLICADO');
        throw e;
      });

    if (usuario.perfil === 'CONTRATISTA')
      await this.legajos.crearVacio(usuario.id);
    await this.notificador.enviar({
      tipo: 'INVITACION',
      para: usuario.email,
      datos: { token, nombre: usuario.nombre, perfil: usuario.perfil },
    });
    return usuarioPublico(usuario);
  }

  /** CA-6.1 a CA-6.4. */
  async cambiarEstado(
    id: string,
    accion: AccionEstado,
    porId: string,
    contexto: ContextoPeticion,
  ) {
    const usuario = await this.buscar(id);
    const t = TRANSICIONES[accion];
    if (!t.desde.includes(usuario.estado)) {
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        `No se puede ${accion} una cuenta ${usuario.estado}`,
      );
    }
    if (
      usuario.perfil === 'ARQUITECTA' &&
      usuario.estado === 'ACTIVA' &&
      t.hacia !== 'ACTIVA'
    ) {
      const otras = await this.prisma.usuario.count({
        where: { perfil: 'ARQUITECTA', estado: 'ACTIVA', id: { not: id } },
      });
      if (otras === 0) throw new ErrorNegocio('ULTIMA_ARQUITECTA');
    }
    if (accion === 'baja' && usuario.perfil === 'CONTRATISTA') {
      const tareas = await this.tareas.deContratista(id);
      if (tareas.length > 0) {
        throw new ErrorNegocio(
          'CONTRATISTA_CON_TAREAS',
          'Reasigná o cerrá sus tareas antes de darlo de baja',
          {
            tareas,
          },
        );
      }
    }

    const actualizado = await this.prisma
      .$transaction(async (tx) => {
        const u = await tx.usuario.update({
          where: { id },
          data: { estado: t.hacia },
        });
        await this.auditoria.registrar(
          {
            accion: t.auditoria,
            usuarioId: porId,
            contexto,
            entidad: 'usuario',
            entidadId: id,
            detalle: { antes: usuario.estado, despues: t.hacia },
          },
          tx,
        );
        return u;
      })
      .catch(siOtraArquitectaActiva);
    if (t.hacia !== 'ACTIVA') await this.tokens.revocarTodas(id);
    return usuarioPublico(actualizado);
  }

  async resetearDosfa(id: string, porId: string, contexto: ContextoPeticion) {
    return usuarioPublico(
      await this.dosfa.resetear(await this.buscar(id), porId, contexto),
    );
  }

  private async buscar(id: string): Promise<Usuario> {
    const usuario = esUuid(id)
      ? await this.prisma.usuario.findUnique({ where: { id } })
      : null;
    if (!usuario) throw new ErrorNegocio('NO_ENCONTRADO');
    return usuario;
  }
}
