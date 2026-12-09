import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../common/idempotencia.js';
import type {
  ItemCatalogo,
  Prisma,
  Rubro,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { actor, type UsuarioActual } from '../auth/sesion-actual.js';
import { margenDe } from '../presupuestos/dominio/calculadora.js';
import { dec, sumar, texto } from '../presupuestos/dominio/decimal.js';
import type {
  AltaItem,
  AltaRubro,
  EdicionItem,
  EdicionRubro,
  FiltroItems,
} from './esquemas.js';

const MONTOS = ['costoMo', 'precioMo', 'costoMat', 'precioMat'] as const;

/** Decimal de Prisma o del pedido, con la escala de la columna. */
const fijo = (v: Prisma.Decimal | string | null | undefined, escala = 2) =>
  v == null ? null : texto(dec(v.toString()), escala);

/** Un nombre de rubro repetido (índice único) es 409 RUBRO_DUPLICADO. */
function siDuplicado(e: unknown): never {
  if ((e as { code?: string }).code === 'P2002')
    throw new ErrorNegocio('RUBRO_DUPLICADO');
  throw e;
}

export const itemPublico = (i: ItemCatalogo) => {
  const suma = (a: Prisma.Decimal, b: Prisma.Decimal) =>
    texto(sumar(dec(a.toString()), dec(b.toString())));
  return {
    id: i.id,
    rubroId: i.rubroId,
    descripcion: i.descripcion,
    unidad: i.unidad,
    costoMo: fijo(i.costoMo)!,
    precioMo: fijo(i.precioMo)!,
    costoMat: fijo(i.costoMat)!,
    precioMat: fijo(i.precioMat)!,
    rendimiento: fijo(i.rendimiento, 3),
    estado: i.estado,
    ...margenDe(suma(i.costoMo, i.costoMat), suma(i.precioMo, i.precioMat)),
    actualizadoEn: i.updatedAt,
  };
};

const rubroPublico = (r: Rubro) => ({
  id: r.id,
  nombre: r.nombre,
  etapaDefecto: r.etapaDefecto,
  orden: r.orden,
  actualizadoEn: r.updatedAt,
});

/** Catálogo de rubros e ítems (spec 003, RF-1). Solo la Arquitecta. */
@Injectable()
export class CatalogoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ── Rubros ──────────────────────────────────────────────────────────────

  async rubros() {
    const rs = await this.prisma.rubro.findMany({
      orderBy: [{ orden: 'asc' }, { nombre: 'asc' }],
    });
    return rs.map(rubroPublico);
  }

  crearRubro(d: AltaRubro, u: UsuarioActual) {
    const huella = (r: {
      nombre: string;
      etapaDefecto: string;
      orden?: number;
    }) => ({
      nombre: r.nombre,
      etapaDefecto: r.etapaDefecto,
      orden: r.orden ?? 0,
    });
    return altaIdempotente({
      id: d.id,
      buscar: (id) => this.prisma.rubro.findUnique({ where: { id } }),
      igual: (r) => mismoCuerpo(huella(d), huella(r)),
      publicar: rubroPublico,
      crear: () =>
        this.prisma
          .$transaction(async (tx) => {
            const r = await tx.rubro.create({
              data: { id: d.id, ...huella(d) },
            });
            await this.auditoria.registrar(
              {
                accion: 'RUBRO_CREADO',
                usuarioId: actor(u),
                entidad: 'rubro',
                entidadId: r.id,
              },
              tx,
            );
            return rubroPublico(r);
          })
          .catch(siDuplicado),
    });
  }

  async editarRubro(id: string, cambios: EdicionRubro, u: UsuarioActual) {
    await this.exigirRubro(id);
    return this.prisma
      .$transaction(async (tx) => {
        const r = await tx.rubro.update({ where: { id }, data: cambios });
        await this.auditoria.registrar(
          {
            accion: 'RUBRO_EDITADO',
            usuarioId: actor(u),
            entidad: 'rubro',
            entidadId: id,
            detalle: cambios,
          },
          tx,
        );
        return rubroPublico(r);
      })
      .catch(siDuplicado);
  }

  private async exigirRubro(id: string) {
    if (!(await this.prisma.rubro.findUnique({ where: { id } })))
      throw new ErrorNegocio('NO_ENCONTRADO');
  }

  // ── Ítems ───────────────────────────────────────────────────────────────

  async items(f: FiltroItems) {
    const is = await this.prisma.itemCatalogo.findMany({
      where: {
        ...(f.incluirInactivos ? {} : { estado: 'ACTIVO' }),
        ...(f.rubroId ? { rubroId: f.rubroId } : {}),
        ...(f.q
          ? { descripcion: { contains: f.q, mode: 'insensitive' as const } }
          : {}),
      },
      orderBy: [{ descripcion: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    return is.map(itemPublico);
  }

  async item(id: string) {
    return itemPublico(await this.cargarItem(id));
  }

  private async cargarItem(id: string) {
    const i = await this.prisma.itemCatalogo.findUnique({ where: { id } });
    if (!i) throw new ErrorNegocio('NO_ENCONTRADO');
    return i;
  }

  crearItem(d: AltaItem, u: UsuarioActual) {
    const huella = (
      x: Partial<Record<(typeof MONTOS)[number] | 'rendimiento', unknown>> & {
        rubroId: string;
        descripcion: string;
        unidad: string;
      },
    ) => ({
      rubroId: x.rubroId,
      descripcion: x.descripcion,
      unidad: x.unidad,
      ...Object.fromEntries(
        MONTOS.map((k) => [k, fijo(x[k] as string | Prisma.Decimal)]),
      ),
      rendimiento: fijo(x.rendimiento as string | null | undefined, 3),
    });
    return altaIdempotente({
      id: d.id,
      buscar: (id) => this.prisma.itemCatalogo.findUnique({ where: { id } }),
      igual: (r) => mismoCuerpo(huella(d), huella(r)),
      publicar: itemPublico,
      crear: async () => {
        await this.exigirRubro(d.rubroId);
        return this.prisma.$transaction(async (tx) => {
          const i = await tx.itemCatalogo.create({ data: d });
          await this.auditoria.registrar(
            {
              accion: 'ITEM_CATALOGO_CREADO',
              usuarioId: actor(u),
              entidad: 'item-catalogo',
              entidadId: i.id,
            },
            tx,
          );
          return itemPublico(i);
        });
      },
    });
  }

  async editarItem(id: string, cambios: EdicionItem, u: UsuarioActual) {
    await this.cargarItem(id);
    if (cambios.rubroId) await this.exigirRubro(cambios.rubroId);
    return this.prisma.$transaction(async (tx) => {
      const i = await tx.itemCatalogo.update({ where: { id }, data: cambios });
      await this.auditoria.registrar(
        {
          accion: 'ITEM_CATALOGO_EDITADO',
          usuarioId: actor(u),
          entidad: 'item-catalogo',
          entidadId: id,
          detalle: cambios,
        },
        tx,
      );
      return itemPublico(i);
    });
  }

  /** CA-1.4: inactivar en lugar de borrar; la transición es condicionada. */
  async cambiarEstado(
    id: string,
    estado: 'ACTIVO' | 'INACTIVO',
    u: UsuarioActual,
  ) {
    await this.cargarItem(id);
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.itemCatalogo.updateMany({
        where: { id, estado: estado === 'ACTIVO' ? 'INACTIVO' : 'ACTIVO' },
        data: { estado },
      });
      if (!count) throw new ErrorNegocio('TRANSICION_INVALIDA');
      await this.auditoria.registrar(
        {
          accion:
            estado === 'ACTIVO'
              ? 'ITEM_CATALOGO_REACTIVADO'
              : 'ITEM_CATALOGO_INACTIVADO',
          usuarioId: actor(u),
          entidad: 'item-catalogo',
          entidadId: id,
        },
        tx,
      );
      return itemPublico(
        await tx.itemCatalogo.findUniqueOrThrow({ where: { id } }),
      );
    });
  }
}
