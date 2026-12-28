import { Inject, Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { actor, type UsuarioActual } from '../../auth/sesion-actual.js';
import { cargar, COMPLETO, type PresupuestoCompleto } from '../carga.js';
import { copiarContenido } from '../copia.js';
import { PresupuestosService } from '../presupuestos.service.js';
import { resumenArquitecta } from '../vistas/arquitecta.js';
import { compararVersiones } from './comparar.js';

type Tx = Prisma.TransactionClient;

/** Una versión se reemplaza una sola vez (version_anterior_id único, plan §4.5). */
export function yaTieneNueva(e: unknown): never {
  if ((e as { code?: string }).code === 'P2002')
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      'Esta versión ya tiene una nueva',
    );
  throw e;
}

/** Estados desde los que se genera una versión nueva (CA-12.3, CA-16.3). */
export const REEMPLAZABLES = [
  'ENVIADO',
  'VISTO',
  'CAMBIOS_SOLICITADOS',
] as const;

/** Duplicar (RF-11), versiones (RF-16) y comparación (CA-11.2). */
@Injectable()
export class VersionesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly presupuestos: PresupuestosService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** CA-5.1, CA-11.1: copia a un borrador nuevo, con otro número. */
  async duplicar(id: string, clienteId: string | undefined, u: UsuarioActual) {
    return this.prisma.$transaction(async (tx) => {
      const o = await cargar(tx, id);
      const { presupuesto } = await this.presupuestos.crearEn(
        tx,
        {
          clienteId: clienteId ?? o.clienteId,
          tipo: o.tipo,
          moneda: o.moneda,
          objeto: o.objeto,
          direccion: o.direccion,
          origen: { tipo: 'DUPLICADO', presupuestoId: o.id },
        },
        u,
      );
      return this.presupuestos.vista(presupuesto.id, tx);
    });
  }

  /**
   * Copia editable con el mismo número y la versión siguiente. Una versión se
   * reemplaza una sola vez (version_anterior_id único, plan §4.5).
   */
  async nuevaVersion(id: string, u: UsuarioActual) {
    return this.prisma
      .$transaction(async (tx) => {
        const o = await this.tomarReemplazable(tx, id);
        const nueva = await this.crearVersion(tx, o);
        await this.auditoria.registrar(
          {
            accion: 'PRESUPUESTO_VERSION_NUEVA',
            usuarioId: actor(u),
            entidad: 'presupuesto',
            entidadId: nueva.id,
            detalle: { anterior: o.id, version: nueva.version },
          },
          tx,
        );
        return this.presupuestos.vista(nueva.id, tx);
      })
      .catch(yaTieneNueva);
  }

  /**
   * Versión siguiente en Borrador con el contenido de `o` (las partidas
   * indicadas, si se pasan). El llamador audita.
   */
  async crearVersion(
    tx: Tx,
    o: PresupuestoCompleto,
    c: { partidas?: string[] } = {},
  ) {
    const nueva = await tx.presupuesto.create({
      data: {
        numero: o.numero,
        version: o.version + 1,
        versionAnteriorId: o.id,
        clienteId: o.clienteId,
        obraId: o.obraId,
        relevamientoId: o.relevamientoId,
        // Spec 014 (plan §6.3): la versión nueva y la regeneración conservan el proveedor.
        proveedorId: o.proveedorId,
        tipo: o.tipo,
        moneda: o.moneda,
        objeto: o.objeto,
        direccion: o.direccion,
        vigenciaDias: o.vigenciaDias,
        pctImprevistos: o.pctImprevistos,
        discriminaIva: o.discriminaIva,
        variables: o.variables as Prisma.InputJsonValue,
      },
    });
    await copiarContenido(tx, o, nueva.id, c);
    return nueva;
  }

  private async tomarReemplazable(tx: Tx, id: string) {
    const [fila] = await tx.$queryRaw<{ estado: string }[]>`
      SELECT estado::text FROM presupuestos WHERE id = ${id}::uuid FOR UPDATE`;
    if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
    const o = await cargar(tx, id);
    if (
      !(REEMPLAZABLES as readonly string[]).includes(fila.estado) ||
      o.siguiente
    )
      throw new ErrorNegocio('TRANSICION_INVALIDA');
    return o;
  }

  /** Todas las versiones del mismo número, en orden (CA-16.4). */
  async versiones(id: string) {
    const p = await this.prisma.presupuesto.findUnique({
      where: { id },
      select: { numero: true },
    });
    if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
    const ps = await this.prisma.presupuesto.findMany({
      where: { numero: p.numero },
      include: COMPLETO,
      orderBy: { version: 'asc' },
    });
    return ps.map((x) => resumenArquitecta(x, this.reloj.ahora()));
  }

  async comparar(id: string, otroId: string) {
    const [a, b] = await Promise.all([
      cargar(this.prisma, id),
      cargar(this.prisma, otroId),
    ]);
    if (a.numero !== b.numero || a.id === b.id)
      throw new ErrorNegocio('NO_SON_VERSIONES');
    return compararVersiones(a, b);
  }
}
