import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { ItemCatalogo } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { actor, type UsuarioActual } from '../../auth/sesion-actual.js';
import { codigoDe, tomarBorrador } from '../../presupuestos/carga.js';
import {
  dec,
  dividir,
  multiplicar,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';
import type { ActualizarPrecios, Aumento } from './esquemas.js';

const EJEMPLOS = 20;

/** v × (1 + p/100), al centavo, mitad hacia arriba (CA-2.3). */
const aumentar = (v: { toString(): string }, porcentaje: string) =>
  texto(
    dividir(
      multiplicar(dec(v.toString()), sumar(dec('100'), dec(porcentaje))),
      dec('100'),
      2,
    ),
  );

/** Aumentos masivos (RF-2) y actualización de borradores elegidos (CA-2.4). */
@Injectable()
export class AumentosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  private items(a: Aumento) {
    return this.prisma.itemCatalogo.findMany({
      where: { rubroId: { in: a.rubroIds } },
      orderBy: [{ descripcion: 'asc' }, { id: 'asc' }],
    });
  }

  private cambios(items: ItemCatalogo[], a: Aumento) {
    return items.flatMap((i) =>
      a.campos.map((campo) => ({
        itemId: i.id,
        descripcion: i.descripcion,
        campo,
        antes: texto(dec(i[campo].toString())),
        despues: aumentar(i[campo], a.porcentaje),
      })),
    );
  }

  /** CA-2.2: cuántos ítems cambian y ejemplos antes → después; no aplica nada. */
  async vistaPrevia(a: Aumento) {
    const items = await this.items(a);
    return {
      itemsAfectados: items.length,
      ejemplos: this.cambios(items, a).slice(0, EJEMPLOS),
    };
  }

  /** CA-2.1, CA-2.3: aplica en una transacción y ofrece los borradores afectados. */
  async aplicar(a: Aumento, u: UsuarioActual) {
    return this.prisma.$transaction(async (tx) => {
      const items = await tx.itemCatalogo.findMany({
        where: { rubroId: { in: a.rubroIds } },
      });
      if (
        (await tx.rubro.count({ where: { id: { in: a.rubroIds } } })) !==
        new Set(a.rubroIds).size
      )
        throw new ErrorNegocio('NO_ENCONTRADO');
      for (const i of items)
        await tx.itemCatalogo.update({
          where: { id: i.id },
          data: Object.fromEntries(
            a.campos.map((c) => [c, aumentar(i[c], a.porcentaje)]),
          ),
        });
      const registro = await tx.aumentoMasivo.create({
        data: {
          rubroIds: a.rubroIds,
          porcentaje: a.porcentaje,
          campos: a.campos,
          usuarioId: actor(u),
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'AUMENTO_MASIVO_APLICADO',
          usuarioId: actor(u),
          entidad: 'aumento-masivo',
          entidadId: registro.id,
          detalle: {
            porcentaje: a.porcentaje,
            campos: a.campos,
            items: items.length,
          },
        },
        tx,
      );
      const borradores = await tx.presupuesto.findMany({
        where: {
          estado: 'BORRADOR',
          ambientes: {
            some: {
              items: {
                some: { itemCatalogoId: { in: items.map((i) => i.id) } },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, numero: true, version: true, objeto: true },
      });
      return {
        id: registro.id,
        itemsAfectados: items.length,
        borradoresAfectados: borradores.map((p) => ({
          ...p,
          codigo: codigoDe(p),
        })),
      };
    });
  }

  /**
   * CA-2.4: los ítems copiados del catálogo toman sus valores vigentes; los
   * libres no cambian. Solo borradores: un enviado es 409.
   */
  async actualizarPrecios(d: ActualizarPrecios, u: UsuarioActual) {
    const ids = [...new Set(d.ids)];
    await this.prisma.$transaction(async (tx) => {
      for (const id of ids) {
        await tomarBorrador(tx, id);
        const items = await tx.itemPresupuesto.findMany({
          where: {
            ambiente: { presupuestoId: id },
            itemCatalogoId: { not: null },
          },
          include: { itemCatalogo: true },
        });
        for (const i of items) {
          const c = i.itemCatalogo!;
          await tx.itemPresupuesto.update({
            where: { id: i.id },
            data: {
              costoMo: c.costoMo,
              precioMo: c.precioMo,
              costoMat: i.matACargoCliente ? 0 : c.costoMat,
              precioMat: i.matACargoCliente ? 0 : c.precioMat,
            },
          });
        }
        await this.auditoria.registrar(
          {
            accion: 'PRESUPUESTO_PRECIOS_ACTUALIZADOS',
            usuarioId: actor(u),
            entidad: 'presupuesto',
            entidadId: id,
          },
          tx,
        );
      }
    });
    return { actualizados: ids };
  }
}
