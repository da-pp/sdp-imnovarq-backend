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
  RELOJ,
  type RelojPort,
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
import { GoogleCalendarService } from '../google-calendar/google-calendar.service.js';
import {
  expirarSolicitudesDe,
  rechazarPendientesDe,
} from '../soporte/expiracion.js';
import { usuarioPublico } from './usuario-publico.js';

export type AccionEstado = 'bloquear' | 'desbloquear' | 'baja';

/** CA-6.5: perfiles internos que pueden recibir el rol de Arquitecta. */
const PUEDEN_SER_ARQUITECTA: readonly Perfil[] = [
  'DISENADOR',
  'ADMINISTRACION',
];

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
    @Inject(RELOJ) private readonly reloj: RelojPort,
    private readonly google: GoogleCalendarService,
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

    // Regla 4 y CA-1.4 de la 010: legajo vacío para contratistas y diseñadores.
    if (usuario.perfil === 'CONTRATISTA' || usuario.perfil === 'DISENADOR')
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
        if (
          usuario.perfil === 'ARQUITECTA' &&
          usuario.estado === 'ACTIVA' &&
          t.hacia !== 'ACTIVA'
        ) {
          const otras = await tx.usuario.count({
            where: { perfil: 'ARQUITECTA', estado: 'ACTIVA', id: { not: id } },
          });
          if (otras === 0) throw new ErrorNegocio('ULTIMA_ARQUITECTA');
        }
        // T062: solo si nadie cambió la cuenta desde que la leímos; así un
        // doble clic no duplica la auditoría y una baja no se revierte.
        const { count } = await tx.usuario.updateMany({
          where: { id, estado: usuario.estado, perfil: usuario.perfil },
          data: { estado: t.hacia },
        });
        if (count !== 1) {
          throw new ErrorNegocio(
            'TRANSICION_INVALIDA',
            'La cuenta cambió mientras se procesaba el pedido',
          );
        }
        const u = await tx.usuario.findUniqueOrThrow({ where: { id } });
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
        // T059 y T061: una cuenta que deja de estar activa rechaza sus
        // solicitudes pendientes y cierra su modo soporte. T063: primero el
        // rechazo; así una aceptación que se confirma en el medio ya es visible
        // al buscar las aceptadas y también se cierra.
        if (t.hacia !== 'ACTIVA') {
          await rechazarPendientesDe(tx, this.auditoria, {
            cuentaId: id,
            autorId: porId,
            contexto,
          });
          await expirarSolicitudesDe(tx, this.auditoria, {
            cuentaId: id,
            autorId: porId,
            ahora: this.reloj.ahora(),
            contexto,
          });
          // T068: en la misma transacción; si falla, no se bloquea nada.
          await this.tokens.revocarTodas(id, tx);
        }
        // 010 CA-7.2: la baja revoca su credencial QR y las de sus ayudantes.
        if (t.hacia === 'BAJA' && usuario.perfil === 'CONTRATISTA')
          await this.legajos.alDarDeBaja(id, tx, porId);
        return u;
      })
      .catch(siOtraArquitectaActiva);
    return usuarioPublico(actualizado);
  }

  /**
   * CA-6.5 (T047): reemplaza a la Arquitecta en una transacción, así nunca hay
   * dos activas (índice único parcial) ni ninguna (CA-6.4).
   */
  async transferirArquitecta(
    nuevaId: string,
    saliente: 'BLOQUEADA' | 'BAJA',
    porId: string,
    contexto: ContextoPeticion,
  ) {
    const nueva = await this.buscar(nuevaId);
    const actual = await this.prisma.usuario.findFirst({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
    });
    if (!actual)
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'No hay una Arquitecta activa: dala de alta como cuenta nueva',
      );
    if (nueva.id === actual.id)
      throw new ErrorNegocio('TRANSICION_INVALIDA', 'Ya es la Arquitecta');
    if (!PUEDEN_SER_ARQUITECTA.includes(nueva.perfil))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'Solo un diseñador o alguien de administración puede pasar a Arquitecta',
      );
    if (nueva.estado !== 'ACTIVA')
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'La cuenta que recibe el rol tiene que estar activa',
      );

    const [anterior, entrante] = await this.prisma
      .$transaction(async (tx) => {
        // T069 · N26: las dos filas en un solo SELECT ordenado por id, el mismo
        // orden que usa el pedido de soporte; así no se traban entre sí.
        await tx.$queryRaw`SELECT 1 FROM usuarios WHERE id IN (${actual.id}::uuid, ${nueva.id}::uuid) ORDER BY id FOR UPDATE`;
        // Primero sale la actual: el índice único admite una sola activa.
        // T053: con condición de estado, por si otra operación cambió algo
        // entre la lectura y la transacción (otra transferencia, un bloqueo).
        const sale = await tx.usuario.updateMany({
          where: { id: actual.id, perfil: 'ARQUITECTA', estado: 'ACTIVA' },
          data: { estado: saliente },
        });
        const entra = await tx.usuario.updateMany({
          where: {
            id: nueva.id,
            perfil: { in: [...PUEDEN_SER_ARQUITECTA] },
            estado: 'ACTIVA',
          },
          // CA-6.5: conserva su 2FA si ya lo tenía; si no, lo configura al entrar.
          data: { perfil: 'ARQUITECTA' },
        });
        if (sale.count !== 1 || entra.count !== 1)
          throw new ErrorNegocio(
            'TRANSICION_INVALIDA',
            'Las cuentas cambiaron mientras se transfería el rol: volvé a intentarlo',
          );
        const a = await tx.usuario.findUniqueOrThrow({
          where: { id: actual.id },
        });
        const n = await tx.usuario.findUniqueOrThrow({
          where: { id: nueva.id },
        });
        await this.auditoria.registrar(
          {
            accion: 'ARQUITECTA_TRANSFERIDA',
            usuarioId: porId,
            contexto,
            entidad: 'usuario',
            entidadId: nueva.id,
            detalle: {
              anterior: actual.id,
              nueva: nueva.id,
              saliente,
              estadoAnterior: 'ACTIVA',
              perfilAnteriorDeLaNueva: nueva.perfil,
            },
          },
          tx,
        );
        // CA-4.9 (spec 002): la conexión con Google es de la persona, no del rol.
        await this.google.desconectar(
          actual.id,
          porId,
          contexto,
          'TRANSFERENCIA',
          tx,
        );
        // T059: la saliente deja de estar activa (T063: primero el rechazo).
        const ahora = this.reloj.ahora();
        await rechazarPendientesDe(tx, this.auditoria, {
          cuentaId: actual.id,
          autorId: porId,
          contexto,
        });
        await expirarSolicitudesDe(tx, this.auditoria, {
          cuentaId: actual.id,
          autorId: porId,
          ahora,
          contexto,
        });
        // T060 · N18: la nueva cambia de perfil; su consentimiento no la cubre.
        await expirarSolicitudesDe(tx, this.auditoria, {
          cuentaId: nueva.id,
          autorId: porId,
          ahora,
          contexto,
          comoObservada: 'PERFIL_CAMBIADO',
        });
        // La nueva vuelve a entrar con su perfil nuevo (y el 2FA obligatorio,
        // CA-4.1). T068: en la misma transacción, así ninguna sesión abierta
        // con el perfil anterior opera como Arquitecta.
        await this.tokens.revocarTodas(actual.id, tx);
        await this.tokens.revocarTodas(nueva.id, tx);
        return [a, n] as const;
      })
      .catch(siOtraArquitectaActiva);

    const nombreNueva = `${nueva.nombre} ${nueva.apellido}`;
    await this.notificador.enviar({
      tipo: 'ARQUITECTA_TRANSFERIDA',
      para: nueva.email,
      datos: { rol: 'ENTRANTE' },
    });
    await this.notificador.enviar({
      tipo: 'ARQUITECTA_TRANSFERIDA',
      para: actual.email,
      datos: { rol: 'SALIENTE', nueva: nombreNueva },
    });
    return {
      anterior: usuarioPublico(anterior),
      nueva: usuarioPublico(entrante),
    };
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
