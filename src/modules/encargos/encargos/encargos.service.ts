import { Inject, Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  CUOTAS_PRESUPUESTO,
  type CuotasPresupuestoPort,
} from '../../cobros/puertos/cuotas-presupuesto.js';
import {
  PROVEEDORES,
  type ProveedoresPort,
} from '../../proveedores/puertos/proveedores.js';
import { AccesoEncargos, exigirArquitecta, exigirLector } from '../acceso.js';
import type { CambioProveedor } from '../esquemas.js';
import { bloquearEncargo } from '../transiciones.js';
import {
  type EncargoCompleto,
  type Extras,
  INCLUDE_ENCARGO,
  type Plano,
  vistaPorRol,
} from '../vistas.js';

type Tx = Prisma.TransactionClient;

/**
 * Lectura de encargos por rol (plan §6.5, §6.8) con su resumen: cuotas,
 * cobrado y saldo por el puerto CUOTAS_PRESUPUESTO (cobros), proveedor por
 * PROVEEDORES, pagos al proveedor y margen. Y el cambio de proveedor de la
 * Arquitecta (H2), que no toca el presupuesto enviado.
 */
@Injectable()
export class EncargosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoEncargos,
    private readonly auditoria: AuditoriaService,
    @Inject(CUOTAS_PRESUPUESTO) private readonly cuotas: CuotasPresupuestoPort,
    @Inject(PROVEEDORES) private readonly proveedores: ProveedoresPort,
  ) {}

  /** Puertos y tablas ajenas que arman las vistas de varios encargos. */
  private async extras(
    u: UsuarioActual,
    es: EncargoCompleto[],
  ): Promise<Map<string, Extras>> {
    const [resumenes, proveedores, permisos] = await Promise.all([
      this.cuotas.resumen(es.map((e) => e.presupuestoId)),
      this.proveedores.nombres(
        es.flatMap((e) => (e.proveedorId ? [e.proveedorId] : [])),
      ),
      this.acceso.permisosDe(u),
    ]);
    const partidas = es.flatMap((e) => e.presupuesto.partidas);
    const claves = partidas.flatMap((q) => (q.planoKey ? [q.planoKey] : []));
    const archivos = claves.length
      ? await this.prisma.archivo.findMany({
          where: { storageKey: { in: claves } },
          select: { id: true, storageKey: true, nombre: true, mime: true },
        })
      : [];
    const planos = new Map<string, Plano>(
      archivos.map((a) => [
        a.storageKey,
        { archivoId: a.id, nombre: a.nombre, mime: a.mime },
      ]),
    );
    const tareas = partidas.length
      ? await this.prisma.tarea.findMany({
          where: { partidaId: { in: partidas.map((q) => q.id) } },
          select: {
            id: true,
            titulo: true,
            inicio: true,
            fin: true,
            partidaId: true,
          },
          orderBy: [{ orden: 'asc' }, { id: 'asc' }],
        })
      : [];
    return new Map(
      es.map((e) => {
        const propias = new Set(e.presupuesto.partidas.map((q) => q.id));
        return [
          e.id,
          {
            resumen: resumenes.get(e.presupuestoId) ?? {
              cuotas: [],
              total: [],
              cobrado: [],
            },
            proveedor: e.proveedorId
              ? (proveedores.get(e.proveedorId) ?? null)
              : null,
            planos,
            tareasPartida: tareas.filter(
              (t) => t.partidaId && propias.has(t.partidaId),
            ),
            permisos,
          },
        ];
      }),
    );
  }

  private async vista(u: UsuarioActual, id: string, db: Tx = this.prisma) {
    const r = exigirLector(u);
    const e = await db.encargo.findUniqueOrThrow({
      where: { id },
      include: INCLUDE_ENCARGO,
    });
    const x = await this.extras(u, [e]);
    return vistaPorRol(e, r, x.get(e.id)!);
  }

  /** GET /obras/:obraId/encargos: la obra y sus encargos con la vista del rol. */
  async deObra(u: UsuarioActual, obraId: string) {
    const r = exigirLector(u);
    const obra = await this.acceso.obra(u, obraId);
    const es = await this.prisma.encargo.findMany({
      where: { obraId },
      include: INCLUDE_ENCARGO,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const x = await this.extras(u, es);
    return {
      obra: { id: obra.id, nombre: obra.nombre, estado: obra.estado },
      encargos: es.map((e) => vistaPorRol(e, r, x.get(e.id)!)),
    };
  }

  /** GET /encargos/:id. */
  async detalle(u: UsuarioActual, encargoId: string) {
    const { encargoId: id } = await this.acceso.encargoConObra(u, encargoId);
    return this.vista(u, id);
  }

  /** H2: solo la Arquitecta, proveedor activo; el presupuesto no cambia. */
  async cambiarProveedor(
    u: UsuarioActual,
    encargoId: string,
    c: CambioProveedor,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const { encargoId: id, obra } = await this.acceso.encargoConObra(
      u,
      encargoId,
    );
    await this.prisma.$transaction(async (tx) => {
      const e = await bloquearEncargo(tx, id, c.version);
      const prov = await this.proveedores.exigirActivo(tx, c.proveedorId);
      await tx.encargo.update({
        where: { id },
        data: { proveedorId: prov.id, version: { increment: 1 } },
      });
      await this.auditoria.registrar(
        {
          accion: 'ENCARGO_PROVEEDOR_CAMBIADO',
          usuarioId: u.id,
          contexto,
          entidad: 'encargo',
          entidadId: id,
          obraId: obra.id,
          detalle: { antes: e.proveedorId, despues: prov.id },
        },
        tx,
      );
    });
    return this.vista(u, id);
  }
}
