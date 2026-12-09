import { Inject, Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import type { PermisoContacto } from '../../../generated/prisma/enums.js';
import type {
  ContactoAdicional,
  Usuario,
} from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { RecuperacionService } from '../../auth/recuperacion.service.js';
import { TokensService } from '../../auth/tokens.service.js';

const publico = (v: ContactoAdicional & { usuario: Usuario }) => ({
  id: v.id,
  usuarioId: v.usuarioId,
  clienteId: v.clienteId,
  nombre: v.usuario.nombre,
  apellido: v.usuario.apellido,
  relacion: v.relacion,
  permiso: v.permiso,
  estado: v.usuario.estado,
});

/**
 * Gestión de los contactos adicionales desde la ficha (RF-3). Qué ve y qué
 * hace cada permiso es de 001/RF-8 (PermisosGuard y alcance/contacto.ts).
 */
@Injectable()
export class ContactosAdicionalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly recuperacion: RecuperacionService,
    private readonly tokens: TokensService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  /** CA-3.1, CA-3.2 y CA-3.4: alta con invitación, solo para clientes Activos. */
  async agregar(
    clienteId: string,
    datos: {
      nombre: string;
      apellido: string;
      email: string;
      relacion: string;
      permiso: PermisoContacto;
    },
    actorId: string,
    contexto?: ContextoPeticion,
  ) {
    const email = datos.email.toLowerCase();
    const { vinculo, invitacion } = await this.prisma
      .$transaction(async (tx) => {
        // La ficha no cambia de estado mientras se agrega el contacto.
        const [ficha] = await tx.$queryRaw<{ estado: string }[]>`
          SELECT estado::text FROM clientes WHERE id = ${clienteId}::uuid FOR SHARE`;
        if (!ficha) throw new ErrorNegocio('NO_ENCONTRADO');
        if (ficha.estado !== 'ACTIVO')
          throw new ErrorNegocio('CLIENTE_NO_ACTIVO');

        let usuario = await tx.usuario.findUnique({ where: { email } });
        if (usuario && usuario.perfil !== 'CONTACTO')
          throw new ErrorNegocio('CUENTA_EXISTENTE');
        usuario ??= await tx.usuario.create({
          data: {
            email,
            nombre: datos.nombre,
            apellido: datos.apellido,
            perfil: 'CONTACTO',
            estado: 'INVITADA',
            createdById: actorId,
          },
        });
        const vinculo = await tx.contactoAdicional.create({
          data: {
            usuarioId: usuario.id,
            clienteId,
            relacion: datos.relacion,
            permiso: datos.permiso,
          },
          include: { usuario: true },
        });
        // Quien todavía no activó su acceso recibe un link nuevo.
        const invitacion =
          usuario.estado === 'INVITADA'
            ? await this.recuperacion.crearActivacion(usuario.id, tx)
            : null;
        await this.auditoria.registrar(
          {
            accion: 'CONTACTO_ADICIONAL_ALTA',
            usuarioId: actorId,
            contexto,
            entidad: 'contacto-adicional',
            entidadId: vinculo.id,
            detalle: {
              clienteId,
              contactoId: usuario.id,
              relacion: datos.relacion,
              permiso: datos.permiso,
            },
          },
          tx,
        );
        return { vinculo, invitacion };
      })
      .catch((e: unknown) => {
        // Mismo contacto y cliente con un vínculo ACTIVO (también en carrera):
        // decide el índice único parcial. Uno revocado no impide volver a invitar.
        if ((e as { code?: string }).code === 'P2002')
          throw new ErrorNegocio(
            'CONFLICTO',
            'La persona ya es contacto de este cliente',
          );
        throw e;
      });

    if (invitacion)
      await this.notificador.enviar({
        tipo: 'INVITACION',
        para: email,
        datos: {
          token: invitacion,
          nombre: vinculo.usuario.nombre,
          perfil: 'CONTACTO',
        },
      });
    return publico(vinculo);
  }

  /** CA-3.3: cambiar el permiso, condicionado al leído y auditado. */
  async cambiarPermiso(
    id: string,
    permiso: PermisoContacto,
    actorId: string,
    contexto?: ContextoPeticion,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const actual = await tx.contactoAdicional.findUnique({ where: { id } });
      // Un vínculo revocado es historial: no se edita (H21).
      if (actual?.estado !== 'ACTIVO') throw new ErrorNegocio('NO_ENCONTRADO');
      if (actual.permiso !== permiso) {
        const { count } = await tx.contactoAdicional.updateMany({
          where: { id, permiso: actual.permiso, estado: 'ACTIVO' },
          data: { permiso },
        });
        if (count !== 1)
          throw new ErrorNegocio(
            'CONFLICTO',
            'El permiso cambió mientras se procesaba el pedido',
          );
        await this.auditoria.registrar(
          {
            accion: 'CONTACTO_ADICIONAL_PERMISO',
            usuarioId: actorId,
            contexto,
            entidad: 'contacto-adicional',
            entidadId: id,
            detalle: {
              clienteId: actual.clienteId,
              antes: actual.permiso,
              despues: permiso,
            },
          },
          tx,
        );
      }
      return publico(
        await tx.contactoAdicional.findUniqueOrThrow({
          where: { id },
          include: { usuario: true },
        }),
      );
    });
  }

  /**
   * CA-3.3: revocar pasa el vínculo a REVOCADO con la fecha y quién lo hizo
   * (H21: no se borra, queda como historial) y cierra las sesiones del
   * contacto en la misma transacción: si no se pueden cerrar, no se revoca
   * (como T068 de la 001). La transición está condicionada a ACTIVO: con dos
   * revocaciones simultáneas una gana y la otra es 404.
   */
  async revocar(id: string, actorId: string, contexto?: ContextoPeticion) {
    await this.prisma.$transaction(async (tx) => {
      const actual = await tx.contactoAdicional.findUnique({ where: { id } });
      if (actual?.estado !== 'ACTIVO') throw new ErrorNegocio('NO_ENCONTRADO');
      const { count } = await tx.contactoAdicional.updateMany({
        where: { id, estado: 'ACTIVO' },
        data: {
          estado: 'REVOCADO',
          revocadoEn: new Date(),
          revocadoPorId: actorId,
        },
      });
      if (count !== 1) throw new ErrorNegocio('NO_ENCONTRADO');
      await this.tokens.revocarTodas(actual.usuarioId, tx);
      await this.auditoria.registrar(
        {
          accion: 'CONTACTO_ADICIONAL_REVOCADO',
          usuarioId: actorId,
          contexto,
          entidad: 'contacto-adicional',
          entidadId: id,
          detalle: {
            clienteId: actual.clienteId,
            contactoId: actual.usuarioId,
            permiso: actual.permiso,
          },
        },
        tx,
      );
    });
  }
}
