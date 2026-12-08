import { Inject, Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import {
  NOTIFICADOR,
  RELOJ,
  type NotificadorPort,
  type RelojPort,
} from '../../common/puertos.js';
import type { ContextoPeticion } from '../../common/contexto.js';
import type {
  AccionPermiso,
  Perfil,
  PermisoContacto,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import {
  filasDePermisos,
  type FilaPermiso,
  type SlugRecurso,
} from './matriz-base.js';

const clave = (perfil: string, recurso: string, accion: string) =>
  `${perfil}|${recurso}|${accion}`;
const BASE = new Map(
  filasDePermisos().map((f) => [clave(f.perfil, f.recurso, f.accion), f]),
);

export type CambioPermiso = {
  perfil: Perfil;
  recurso: SlugRecurso;
  accion: AccionPermiso;
  permitido: boolean;
};

/**
 * Matriz vigente: la de base, con lo que Sis editó en la tabla `permisos`.
 * Las restricciones duras salen siempre del código, aunque la tabla diga otra cosa.
 */
@Injectable()
export class PermisosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  async matriz(): Promise<FilaPermiso[]> {
    const filas = new Map(BASE);
    for (const p of await this.prisma.permiso.findMany({
      where: { editable: true },
    })) {
      const base = BASE.get(clave(p.perfil, p.recurso, p.accion));
      if (base?.editable)
        filas.set(clave(p.perfil, p.recurso, p.accion), {
          ...base,
          permitido: p.permitido,
        });
    }
    return [...filas.values()];
  }

  /**
   * Permiso de un contacto adicional para el guard (RF-8). Si es contacto de
   * varios clientes rige el más amplio; cada módulo recorta por cliente con
   * `permisoDeContactoPara`. Sin cliente vinculado: null (no accede a nada).
   * Los vínculos revocados no cuentan (H21).
   */
  async permisoDeContacto(usuarioId: string): Promise<PermisoContacto | null> {
    const filas = await this.prisma.contactoAdicional.findMany({
      where: { usuarioId, estado: 'ACTIVO' },
      select: { permiso: true },
    });
    if (filas.length === 0) return null;
    return filas.some((f) => f.permiso === 'COMPLETO')
      ? 'COMPLETO'
      : 'SOLO_LECTURA';
  }

  /** Permiso del contacto sobre un cliente puntual (lo usan los módulos de la spec 002 en adelante). */
  async permisoDeContactoPara(
    usuarioId: string,
    clienteId: string,
  ): Promise<PermisoContacto | null> {
    // A lo sumo uno ACTIVO por contacto y cliente (índice único parcial).
    const fila = await this.prisma.contactoAdicional.findFirst({
      where: { usuarioId, clienteId, estado: 'ACTIVO' },
      select: { permiso: true },
    });
    return fila?.permiso ?? null;
  }

  /**
   * Sin caché: una lectura por clave única, así un cambio aplica en la
   * siguiente request en todas las instancias (CA-9.3).
   */
  async permite(
    perfil: Perfil,
    recurso: string,
    accion: AccionPermiso,
  ): Promise<boolean> {
    const base = BASE.get(clave(perfil, recurso, accion));
    if (!base) return false;
    if (!base.editable) return base.permitido;
    const fila = await this.prisma.permiso.findUnique({
      where: { perfil_recurso_accion: { perfil, recurso, accion } },
      select: { permitido: true },
    });
    return fila?.permitido ?? base.permitido;
  }

  /**
   * Aplica un lote de cambios de forma atómica (CA-9.1, CA-9.2), lo audita y
   * avisa de inmediato a la Arquitecta (CA-9.3, evento PermisoCambiado).
   */
  async cambiar(
    cambios: CambioPermiso[],
    porId: string,
    contexto: ContextoPeticion,
  ) {
    for (const c of cambios) {
      if (BASE.get(clave(c.perfil, c.recurso, c.accion))?.editable === false) {
        throw new ErrorNegocio(
          'PERMISO_NO_EDITABLE',
          `${c.perfil} · ${c.recurso} · ${c.accion} es una restricción de la Constitución`,
          { perfil: c.perfil, recurso: c.recurso, accion: c.accion },
        );
      }
    }

    const aplicados = await this.prisma.$transaction(async (tx) => {
      const hechos: (CambioPermiso & { antes: boolean; despues: boolean })[] =
        [];
      for (const c of cambios) {
        const where = {
          perfil_recurso_accion: {
            perfil: c.perfil,
            recurso: c.recurso,
            accion: c.accion,
          },
        };
        const actual = await tx.permiso.findUnique({ where });
        const antes =
          actual?.permitido ??
          BASE.get(clave(c.perfil, c.recurso, c.accion))!.permitido;
        if (antes === c.permitido) continue;
        await tx.permiso.upsert({
          where,
          create: {
            perfil: c.perfil,
            recurso: c.recurso,
            accion: c.accion,
            permitido: c.permitido,
            editable: true,
          },
          update: { permitido: c.permitido },
        });
        const cambio = {
          perfil: c.perfil,
          recurso: c.recurso,
          accion: c.accion,
          antes,
          despues: c.permitido,
        };
        await this.auditoria.registrar(
          {
            accion: 'PERMISO_CAMBIADO',
            usuarioId: porId,
            contexto,
            entidad: 'permiso',
            detalle: cambio,
          },
          tx,
        );
        hechos.push({ ...cambio, permitido: c.permitido });
      }
      return hechos;
    });

    if (aplicados.length > 0) {
      const arquitecta = await this.prisma.usuario.findFirst({
        where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
        select: { email: true },
      });
      const por = await this.prisma.usuario.findUnique({
        where: { id: porId },
        select: { nombre: true, apellido: true },
      });
      if (arquitecta) {
        await this.notificador.enviar({
          tipo: 'PERMISO_CAMBIADO',
          para: arquitecta.email,
          datos: {
            por: porId,
            porNombre: por ? `${por.nombre} ${por.apellido}` : undefined,
            fecha: this.reloj.ahora().toISOString(),
            cambios: aplicados.map(
              ({ perfil, recurso, accion, antes, despues }) => ({
                perfil,
                recurso,
                accion,
                antes,
                despues,
              }),
            ),
          },
        });
      }
    }
    return aplicados.map(({ permitido: _p, ...c }) => c);
  }
}
