import { Inject, Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { aDia, aFecha } from '../../cronograma/dias.js';
import {
  esUuid,
  exigirAdministracion,
  exigirContratista,
  exigirFechaPasada,
  exigirVerComprobante,
  miradaDeLectura,
} from '../acceso.js';
import { exigirComprobante } from '../archivos/registro.js';
import type { FiltroAnticipos, NuevoAnticipo } from '../esquemas.js';
import {
  type AnticipoConDetalle,
  anticipoVista,
  INCLUDE_ANTICIPO,
  pesos,
} from '../vistas.js';

/**
 * Anticipos a contratistas (RF-9, plan §6.3): vinculados a una obra o a una
 * tarea, con comprobante; nacen con saldo = monto y los pagos lo descuentan.
 * No se editan ni se anulan (H20).
 */
@Injectable()
export class AnticiposService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly archivos: ArchivosService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** CA-9.1. Las reglas de obra y tarea responden 400 `VALIDACION`. */
  async registrar(
    u: UsuarioActual,
    a: NuevoAnticipo,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    exigirFechaPasada(a.fecha, this.reloj);
    await exigirContratista(this.prisma, a.contratistaId);
    const pedido = {
      contratistaId: a.contratistaId,
      obraId: a.obraId,
      tareaId: a.tareaId ?? null,
      monto: pesos(a.monto),
      medio: a.medio,
      fecha: a.fecha,
      comprobanteId: a.comprobanteId,
      nota: a.nota ?? null,
    };
    return altaIdempotente({
      id: a.id,
      buscar: (id) =>
        this.prisma.anticipo.findUnique({
          where: { id },
          include: INCLUDE_ANTICIPO,
        }),
      igual: (r: AnticipoConDetalle) =>
        mismoCuerpo(pedido, {
          contratistaId: r.contratistaId,
          obraId: r.obraId,
          tareaId: r.tareaId,
          monto: pesos(r.monto),
          medio: r.medio,
          fecha: aDia(r.fecha),
          comprobanteId: r.comprobanteArchivoId,
          nota: r.nota,
        }),
      publicar: anticipoVista,
      crear: async () => {
        const creado = await this.prisma.$transaction(async (tx) => {
          const obra = await tx.obra.findUnique({
            where: { id: a.obraId },
            select: { id: true },
          });
          if (!obra) throw new ErrorNegocio('NO_ENCONTRADO');
          const suyas = await tx.tarea.count({
            where: {
              obraId: a.obraId,
              contratistaPrevistoId: a.contratistaId,
              estado: { not: 'CANCELADA' },
            },
          });
          if (!suyas)
            throw new ErrorNegocio(
              'VALIDACION',
              'obraId: el contratista no tiene tareas en esta obra',
            );
          if (a.tareaId) {
            const t = await tx.tarea.findUnique({
              where: { id: a.tareaId },
              select: {
                obraId: true,
                contratistaPrevistoId: true,
                estado: true,
              },
            });
            if (
              !t ||
              t.obraId !== a.obraId ||
              t.contratistaPrevistoId !== a.contratistaId ||
              t.estado === 'PAGADA' ||
              t.estado === 'CANCELADA'
            )
              throw new ErrorNegocio(
                'VALIDACION',
                'tareaId: tiene que ser una tarea del contratista en esta obra, sin pagar ni cancelar',
              );
          }
          await exigirComprobante(tx, a.contratistaId, a.comprobanteId);
          const r = await tx.anticipo.create({
            data: {
              id: a.id,
              contratistaId: a.contratistaId,
              obraId: a.obraId,
              tareaId: a.tareaId ?? null,
              monto: pedido.monto,
              saldo: pedido.monto,
              medio: a.medio,
              fecha: aFecha(a.fecha),
              comprobanteArchivoId: a.comprobanteId,
              nota: a.nota ?? null,
              registradoPor: u.id,
            },
            include: INCLUDE_ANTICIPO,
          });
          await this.auditoria.registrar(
            {
              accion: 'ANTICIPO_REGISTRADO',
              usuarioId: u.id,
              contexto,
              entidad: 'anticipo',
              entidadId: r.id,
              obraId: a.obraId,
              detalle: {
                contratistaId: a.contratistaId,
                tareaId: pedido.tareaId,
                monto: pedido.monto,
                medio: a.medio,
                fecha: a.fecha,
              },
            },
            tx,
          );
          return r;
        });
        return anticipoVista(creado);
      },
    });
  }

  /** Administración y la Arquitecta, en lectura. */
  async listar(u: UsuarioActual, f: FiltroAnticipos) {
    miradaDeLectura(u);
    const as = await this.prisma.anticipo.findMany({
      where: {
        ...(f.contratistaId && { contratistaId: f.contratistaId }),
        ...(f.pendientes && { saldo: { gt: 0 } }),
      },
      include: INCLUDE_ANTICIPO,
      orderBy: [{ fecha: 'desc' }, { createdAt: 'desc' }],
    });
    return as.map(anticipoVista);
  }

  /** Administración, la Arquitecta y el titular. */
  async comprobante(u: UsuarioActual, id: string) {
    const a = esUuid(id)
      ? await this.prisma.anticipo.findUnique({ where: { id } })
      : null;
    if (!a) throw new ErrorNegocio('NO_ENCONTRADO');
    exigirVerComprobante(u, a.contratistaId);
    return this.archivos.abrir(a.comprobanteArchivoId);
  }
}
