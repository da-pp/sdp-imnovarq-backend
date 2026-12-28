import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Archivo } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { carpetaDeCliente } from '../../archivos/archivos.service.js';
import { sinMetadatos } from '../../archivos/imagenes.js';
import { RegistroEntidadesArchivo } from '../../archivos/registro.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { ParametrosEncargos } from '../../encargos/parametros.js';
import { exigirTipo } from '../carga.js';

export const ENTIDAD_PLANO_PARTIDA = 'partida-plano';

const TIPOS = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

const esUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

/** Las imágenes se recomprimen sin EXIF ni ubicación; el PDF queda como llegó. */
const normalizar = (c: Buffer, mime: string) =>
  mime === 'application/pdf' ? Promise.resolve(c) : sinMetadatos(c, mime);

/**
 * Plano de referencia de la partida por tus (spec 014, N-072, plan §6.2):
 * `entidadId` = partida; solo la Arquitecta, con el presupuesto ENCARGO en
 * Borrador (enviado: 409 PRESUPUESTO_NO_EDITABLE). Imagen sin EXIF o PDF, en
 * la carpeta del cliente. Al terminar, `partidas.plano_key` toma la clave del
 * archivo y reemplaza la anterior (el archivo anterior no se borra: otra
 * versión puede compartirlo). El tamaño máximo es el de encargos (N-073).
 */
@Injectable()
export class RegistroArchivosPresupuestos implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly parametros: ParametrosEncargos,
    private readonly auditoria: AuditoriaService,
  ) {}

  onModuleInit(): void {
    this.registro.registrar({
      entidad: ENTIDAD_PLANO_PARTIDA,
      requiere: { recurso: 'presupuesto-costos', accion: 'EDITAR' },
      tamanoMaximo: this.parametros.archivoMaxBytes,
      idDelCliente: true,
      tipos: TIPOS,
      normalizar,
      carpeta: async (partidaId) =>
        carpetaDeCliente((await this.partida(partidaId)).presupuesto.clienteId),
      autorizar: (u, partidaId) => this.autorizar(u, partidaId),
      alTerminar: (a) => this.guardar(a),
    });
  }

  private async partida(partidaId: string) {
    const q = esUuid(partidaId)
      ? await this.prisma.partida.findUnique({
          where: { id: partidaId },
          select: {
            presupuestoId: true,
            presupuesto: {
              select: { clienteId: true, estado: true, tipo: true },
            },
          },
        })
      : null;
    if (!q) throw new ErrorNegocio('NO_ENCONTRADO');
    return q;
  }

  private async autorizar(u: UsuarioActual, partidaId: string) {
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    const q = await this.partida(partidaId);
    if (q.presupuesto.estado !== 'BORRADOR')
      throw new ErrorNegocio('PRESUPUESTO_NO_EDITABLE');
    exigirTipo(q.presupuesto.tipo, 'ENCARGO');
  }

  /** Con el presupuesto bloqueado y todavía en Borrador. */
  private async guardar(a: Archivo) {
    await this.prisma.$transaction(async (tx) => {
      const [fila] = await tx.$queryRaw<{ estado: string }[]>`
        SELECT p.estado::text FROM presupuestos p
        JOIN partidas q ON q.presupuesto_id = p.id
        WHERE q.id = ${a.entidadId}::uuid FOR UPDATE OF p`;
      if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
      if (fila.estado !== 'BORRADOR')
        throw new ErrorNegocio('PRESUPUESTO_NO_EDITABLE');
      const anterior = await tx.partida.findUniqueOrThrow({
        where: { id: a.entidadId },
        select: { planoKey: true, presupuestoId: true },
      });
      await tx.partida.update({
        where: { id: a.entidadId },
        data: { planoKey: a.storageKey },
      });
      await this.auditoria.registrar(
        {
          accion: 'PARTIDA_PLANO_CARGADO',
          usuarioId: a.subidoPorId,
          entidad: 'partida',
          entidadId: a.entidadId,
          detalle: {
            presupuestoId: anterior.presupuestoId,
            archivoId: a.id,
            reemplaza: anterior.planoKey,
          },
        },
        tx,
      );
    });
  }
}
