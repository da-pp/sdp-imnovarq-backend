import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../common/idempotencia.js';
import type {
  AmbientePresupuesto,
  ItemPresupuesto,
  Partida,
  Prisma,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { actor, type UsuarioActual } from '../auth/sesion-actual.js';
import { exigirTipo, fijo, tomarBorrador } from './carga.js';
import { precioDeItem } from './dominio/calculadora.js';
import { texto } from './dominio/decimal.js';
import type {
  AltaAmbiente,
  AltaItem,
  AltaPartida,
  EdicionItem,
  EdicionPartida,
  Orden,
} from './esquemas.js';
import { PresupuestosService } from './presupuestos.service.js';

type Tx = Prisma.TransactionClient;

export function itemPublico(i: ItemPresupuesto) {
  const r = precioDeItem({
    rubroId: i.rubroId,
    cantidad: i.cantidad.toString(),
    costoMo: i.costoMo.toString(),
    precioMo: i.precioMo.toString(),
    costoMat: i.costoMat.toString(),
    precioMat: i.precioMat.toString(),
    matACargoCliente: i.matACargoCliente,
  });
  return {
    id: i.id,
    ambienteId: i.ambienteId,
    itemCatalogoId: i.itemCatalogoId,
    rubroId: i.rubroId,
    descripcion: i.descripcion,
    unidad: i.unidad,
    cantidad: fijo(i.cantidad, 3)!,
    costoMo: fijo(i.costoMo)!,
    precioMo: fijo(i.precioMo)!,
    costoMat: fijo(i.costoMat)!,
    precioMat: fijo(i.precioMat)!,
    rendimiento: fijo(i.rendimiento, 3),
    matACargoCliente: i.matACargoCliente,
    precio: texto(r.precio),
    costo: texto(r.costo),
    actualizadoEn: i.updatedAt,
  };
}

const ambientePublico = (a: AmbientePresupuesto, items: ItemPresupuesto[]) => ({
  id: a.id,
  nombre: a.nombre,
  orden: a.orden,
  items: items.map(itemPublico),
});

export const partidaPublica = (p: Partida) => ({
  id: p.id,
  numero: p.numero,
  titulo: p.titulo,
  vinietas: p.vinietas,
  incluye: p.incluye,
  noIncluye: p.noIncluye,
  costo: fijo(p.costo)!,
  precio: fijo(p.precio)!,
  estado: p.estado,
  venceEn: p.venceEn,
});

/** Un decimal del pedido con la escala de la columna, para comparar reintentos. */
const d = (v: string | undefined | null, escala = 2) =>
  v == null ? null : fijo(v, escala);

/** Contenido del borrador: ambientes e ítems (RF-6), partidas (RF-7), orden. */
@Injectable()
export class ContenidoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly presupuestos: PresupuestosService,
  ) {}

  // ── Ambientes ───────────────────────────────────────────────────────────

  agregarAmbiente(presupuestoId: string, a: AltaAmbiente) {
    return altaIdempotente({
      id: a.id,
      buscar: (id) =>
        this.prisma.ambientePresupuesto.findFirst({
          where: { id, presupuestoId },
          include: { items: { orderBy: { orden: 'asc' } } },
        }),
      igual: (r) => mismoCuerpo({ nombre: a.nombre }, { nombre: r.nombre }),
      publicar: (r) => ambientePublico(r, r.items),
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          exigirTipo((await tomarBorrador(tx, presupuestoId)).tipo, 'OBRA');
          const orden = await tx.ambientePresupuesto.count({
            where: { presupuestoId },
          });
          const r = await tx.ambientePresupuesto.create({
            data: { id: a.id, presupuestoId, nombre: a.nombre, orden },
          });
          return ambientePublico(r, []);
        }),
    });
  }

  async borrarAmbiente(presupuestoId: string, ambienteId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tomarBorrador(tx, presupuestoId);
      const { count } = await tx.ambientePresupuesto.deleteMany({
        where: { id: ambienteId, presupuestoId },
      });
      if (!count) throw new ErrorNegocio('NO_ENCONTRADO');
    });
  }

  // ── Ítems (CA-6.1 a CA-6.3) ─────────────────────────────────────────────

  private async ambienteDe(tx: Tx, presupuestoId: string, ambienteId: string) {
    const a = await tx.ambientePresupuesto.findFirst({
      where: { id: ambienteId, presupuestoId },
    });
    if (!a) throw new ErrorNegocio('NO_ENCONTRADO');
    return a;
  }

  agregarItem(
    presupuestoId: string,
    ambienteId: string,
    datos: AltaItem,
    u: UsuarioActual,
  ) {
    const huella = (x: Record<string, unknown>) =>
      'itemCatalogoId' in datos
        ? {
            itemCatalogoId: x.itemCatalogoId,
            cantidad: d(String(x.cantidad), 3),
            matACargoCliente: x.matACargoCliente ?? false,
          }
        : {
            descripcion: x.descripcion,
            cantidad: d(String(x.cantidad), 3),
            precioMo: d(String(x.precioMo)),
          };
    return altaIdempotente({
      id: datos.id,
      buscar: (id) =>
        this.prisma.itemPresupuesto.findFirst({
          where: { id, ambiente: { id: ambienteId, presupuestoId } },
        }),
      igual: (r) =>
        mismoCuerpo(
          huella(datos),
          huella(r as unknown as Record<string, unknown>),
        ),
      publicar: itemPublico,
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          await tomarBorrador(tx, presupuestoId);
          await this.ambienteDe(tx, presupuestoId, ambienteId);
          const orden = await tx.itemPresupuesto.count({
            where: { ambienteId },
          });
          const valores = await this.valoresDeAlta(tx, datos, u);
          const i = await tx.itemPresupuesto.create({
            data: { id: datos.id, ambienteId, orden, ...valores },
          });
          return itemPublico(i);
        }),
    });
  }

  /** Copia del catálogo (con sus valores, CA-6.1) o ítem libre (CA-6.2). */
  private async valoresDeAlta(tx: Tx, datos: AltaItem, u: UsuarioActual) {
    if ('itemCatalogoId' in datos) {
      const c = await tx.itemCatalogo.findUnique({
        where: { id: datos.itemCatalogoId },
      });
      if (!c) throw new ErrorNegocio('NO_ENCONTRADO');
      if (c.estado !== 'ACTIVO') throw new ErrorNegocio('ITEM_INACTIVO');
      const sinMat = datos.matACargoCliente ?? false;
      return {
        itemCatalogoId: c.id,
        rubroId: c.rubroId,
        descripcion: c.descripcion,
        unidad: c.unidad,
        cantidad: datos.cantidad,
        costoMo: c.costoMo,
        precioMo: c.precioMo,
        costoMat: sinMat ? 0 : c.costoMat,
        precioMat: sinMat ? 0 : c.precioMat,
        rendimiento: c.rendimiento,
        matACargoCliente: sinMat,
      };
    }
    const { id: _, guardarEnCatalogo, ...libre } = datos;
    if (!(await tx.rubro.findUnique({ where: { id: libre.rubroId } })))
      throw new ErrorNegocio('NO_ENCONTRADO');
    let itemCatalogoId: string | null = null;
    if (guardarEnCatalogo) {
      const c = await tx.itemCatalogo.create({
        data: {
          rubroId: libre.rubroId,
          descripcion: libre.descripcion,
          unidad: libre.unidad,
          costoMo: libre.costoMo,
          precioMo: libre.precioMo,
          costoMat: libre.costoMat,
          precioMat: libre.precioMat,
          rendimiento: libre.rendimiento ?? null,
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'ITEM_CATALOGO_CREADO',
          usuarioId: actor(u),
          entidad: 'item-catalogo',
          entidadId: c.id,
        },
        tx,
      );
      itemCatalogoId = c.id;
    }
    const sinMat = libre.matACargoCliente ?? false;
    return {
      ...libre,
      itemCatalogoId,
      rendimiento: libre.rendimiento ?? null,
      matACargoCliente: sinMat,
      costoMat: sinMat ? '0' : libre.costoMat,
      precioMat: sinMat ? '0' : libre.precioMat,
    };
  }

  private async itemDe(tx: Tx, presupuestoId: string, itemId: string) {
    const i = await tx.itemPresupuesto.findFirst({
      where: { id: itemId, ambiente: { presupuestoId } },
    });
    if (!i) throw new ErrorNegocio('NO_ENCONTRADO');
    return i;
  }

  /** Ajusta el ítem solo en este presupuesto; el catálogo no cambia (CA-6.1). */
  async editarItem(presupuestoId: string, itemId: string, c: EdicionItem) {
    return this.prisma.$transaction(async (tx) => {
      await tomarBorrador(tx, presupuestoId);
      const actual = await this.itemDe(tx, presupuestoId, itemId);
      if (
        c.rubroId &&
        !(await tx.rubro.findUnique({ where: { id: c.rubroId } }))
      )
        throw new ErrorNegocio('NO_ENCONTRADO');
      const sinMat = c.matACargoCliente ?? actual.matACargoCliente;
      const i = await tx.itemPresupuesto.update({
        where: { id: itemId },
        data: {
          ...c,
          ...(sinMat ? { costoMat: 0, precioMat: 0 } : {}),
        },
      });
      return itemPublico(i);
    });
  }

  async borrarItem(presupuestoId: string, itemId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tomarBorrador(tx, presupuestoId);
      await this.itemDe(tx, presupuestoId, itemId);
      await tx.itemPresupuesto.delete({ where: { id: itemId } });
    });
  }

  // ── Partidas (CA-7.1) ───────────────────────────────────────────────────

  agregarPartida(presupuestoId: string, a: AltaPartida) {
    const huella = (x: {
      titulo: string;
      costo: { toString(): string };
      precio: { toString(): string };
    }) => ({
      titulo: x.titulo,
      costo: d(x.costo.toString()),
      precio: d(x.precio.toString()),
    });
    return altaIdempotente({
      id: a.id,
      buscar: (id) =>
        this.prisma.partida.findFirst({ where: { id, presupuestoId } }),
      igual: (r) => mismoCuerpo(huella(a), huella(r)),
      publicar: partidaPublica,
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          exigirTipo((await tomarBorrador(tx, presupuestoId)).tipo, 'ENCARGO');
          const numero =
            (await tx.partida.count({ where: { presupuestoId } })) + 1;
          const p = await tx.partida.create({
            data: { ...a, presupuestoId, numero },
          });
          return partidaPublica(p);
        }),
    });
  }

  async editarPartida(
    presupuestoId: string,
    partidaId: string,
    c: EdicionPartida,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tomarBorrador(tx, presupuestoId);
      const { count } = await tx.partida.updateMany({
        where: { id: partidaId, presupuestoId },
        data: c,
      });
      if (!count) throw new ErrorNegocio('NO_ENCONTRADO');
      return partidaPublica(
        await tx.partida.findUniqueOrThrow({ where: { id: partidaId } }),
      );
    });
  }

  /** Borra y renumera las siguientes, en dos pasos para no chocar con el único por número (y con numero > 0). */
  async borrarPartida(presupuestoId: string, partidaId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tomarBorrador(tx, presupuestoId);
      const p = await tx.partida.findFirst({
        where: { id: partidaId, presupuestoId },
      });
      if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
      await tx.partida.delete({ where: { id: partidaId } });
      await tx.$executeRaw`UPDATE partidas SET numero = numero + 100000
        WHERE presupuesto_id = ${presupuestoId}::uuid AND numero > ${p.numero}`;
      await tx.$executeRaw`UPDATE partidas SET numero = numero - 100001
        WHERE presupuesto_id = ${presupuestoId}::uuid AND numero > 100000`;
    });
  }

  // ── Orden (CA-6.4) ──────────────────────────────────────────────────────

  /** Orden completo: todos los ambientes y todos los ítems, cada uno una vez. */
  async ordenar(presupuestoId: string, o: Orden) {
    return this.prisma.$transaction(async (tx) => {
      exigirTipo((await tomarBorrador(tx, presupuestoId)).tipo, 'OBRA');
      const ambientes = await tx.ambientePresupuesto.findMany({
        where: { presupuestoId },
        include: { items: { select: { id: true } } },
      });
      const iguales = (a: string[], b: string[]) =>
        a.length === b.length &&
        new Set(a).size === a.length &&
        a.every((x) => b.includes(x));
      const items = ambientes.flatMap((a) => a.items.map((i) => i.id));
      if (
        !iguales(
          o.ambientes.map((a) => a.id),
          ambientes.map((a) => a.id),
        ) ||
        !iguales(
          o.ambientes.flatMap((a) => a.items),
          items,
        )
      )
        throw new ErrorNegocio(
          'VALIDACION',
          'El orden tiene que incluir cada ambiente e ítem del presupuesto una vez',
        );
      for (const [ia, a] of o.ambientes.entries()) {
        await tx.ambientePresupuesto.update({
          where: { id: a.id },
          data: { orden: ia },
        });
        for (const [ii, itemId] of a.items.entries())
          await tx.itemPresupuesto.update({
            where: { id: itemId },
            data: { ambienteId: a.id, orden: ii },
          });
      }
      return this.presupuestos.vista(presupuestoId, tx);
    });
  }
}
