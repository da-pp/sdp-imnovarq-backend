import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import type {
  Clausula,
  Plantilla,
  Presupuesto,
  Prisma,
} from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { actor, type UsuarioActual } from '../../auth/sesion-actual.js';
import { cargar, fijo, totalesDe } from '../../presupuestos/carga.js';
import { montosDelPlan } from '../../presupuestos/dominio/montos-plan.js';
import { desconocidas } from '../../presupuestos/dominio/variables.js';
import {
  type Aviso,
  PresupuestosService,
} from '../../presupuestos/presupuestos.service.js';
import type { Cuota } from '../../presupuestos/plan/esquemas.js';
import type {
  AltaClausula,
  AltaPlantilla,
  EdicionClausula,
  EdicionPlantilla,
} from './esquemas.js';

type Tx = Prisma.TransactionClient;

/** Estructura guardada de una plantilla (versionada, plan §5). */
type Estructura = {
  version: 1;
  ambientes: {
    nombre: string;
    items: { itemCatalogoId: string; cantidad: string }[];
  }[];
};

/** Una cláusula con variables que no existen es 400 (CA-4.1). */
export function exigirVariables(...textos: (string | undefined)[]) {
  const malas = textos.flatMap((t) => (t ? desconocidas(t) : []));
  if (malas.length)
    throw new ErrorNegocio(
      'VARIABLE_DESCONOCIDA',
      `Variables desconocidas: ${malas.map((v) => `{${v}}`).join(', ')}`,
      { variables: malas },
    );
}

export const clausulaPublica = (c: Clausula) => ({
  id: c.id,
  titulo: c.titulo,
  texto: c.texto,
  orden: c.orden,
  actualizadoEn: c.updatedAt,
});

export const plantillaPublica = (p: Plantilla) => ({
  id: p.id,
  nombre: p.nombre,
  tipo: p.tipo,
  ambientes: (p.estructura as Estructura).ambientes,
  clausulaIds: p.clausulaIds,
  planTipo: (p.planTipo ?? null) as Cuota[] | null,
  actualizadoEn: p.updatedAt,
});

const estructura = (ambientes: AltaPlantilla['ambientes']): Estructura => ({
  version: 1,
  ambientes: ambientes.map((a) => ({
    nombre: a.nombre,
    items: a.items.map((i) => ({
      itemCatalogoId: i.itemCatalogoId,
      cantidad: fijo(i.cantidad, 3)!,
    })),
  })),
});

/** Biblioteca de cláusulas (RF-4) y plantillas (RF-3). Solo la Arquitecta. */
@Injectable()
export class PlantillasService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly presupuestos: PresupuestosService,
  ) {}

  onModuleInit() {
    this.presupuestos.aplicarPlantilla = (tx, plantillaId, p) =>
      this.aplicar(tx, plantillaId, p);
  }

  // ── Cláusulas ──────────────────────────────────────────────────────────

  async clausulas() {
    const cs = await this.prisma.clausula.findMany({
      orderBy: [{ orden: 'asc' }, { createdAt: 'asc' }],
    });
    return cs.map(clausulaPublica);
  }

  crearClausula(d: AltaClausula, u: UsuarioActual) {
    exigirVariables(d.texto, d.titulo);
    const huella = (x: { titulo: string; texto: string; orden: number }) => ({
      titulo: x.titulo,
      texto: x.texto,
      orden: x.orden,
    });
    return altaIdempotente({
      id: d.id,
      buscar: (id) => this.prisma.clausula.findUnique({ where: { id } }),
      igual: (c) => mismoCuerpo(huella(d), huella(c)),
      publicar: clausulaPublica,
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          const c = await tx.clausula.create({ data: d });
          await this.auditar(tx, 'CLAUSULA_CREADA', 'clausula', c.id, u);
          return clausulaPublica(c);
        }),
    });
  }

  /** No cambia los presupuestos que ya la usan: tienen su copia (CA-4.2). */
  async editarClausula(id: string, c: EdicionClausula, u: UsuarioActual) {
    exigirVariables(c.texto, c.titulo);
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.clausula.updateMany({
        where: { id },
        data: c,
      });
      if (!count) throw new ErrorNegocio('NO_ENCONTRADO');
      await this.auditar(tx, 'CLAUSULA_EDITADA', 'clausula', id, u, {
        campos: Object.keys(c),
      });
      return clausulaPublica(
        await tx.clausula.findUniqueOrThrow({ where: { id } }),
      );
    });
  }

  // ── Plantillas ─────────────────────────────────────────────────────────

  async plantillas() {
    const ps = await this.prisma.plantilla.findMany({
      orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
    });
    return ps.map(plantillaPublica);
  }

  async plantilla(id: string) {
    const p = await this.prisma.plantilla.findUnique({ where: { id } });
    if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
    return plantillaPublica(p);
  }

  private async exigirReferencias(
    tx: Tx,
    d: Pick<AltaPlantilla, 'ambientes' | 'clausulaIds'>,
  ) {
    const items = [
      ...new Set(
        d.ambientes.flatMap((a) => a.items.map((i) => i.itemCatalogoId)),
      ),
    ];
    const clausulas = [...new Set(d.clausulaIds)];
    const [ni, nc] = await Promise.all([
      tx.itemCatalogo.count({ where: { id: { in: items } } }),
      tx.clausula.count({ where: { id: { in: clausulas } } }),
    ]);
    if (ni !== items.length || nc !== clausulas.length)
      throw new ErrorNegocio('NO_ENCONTRADO');
  }

  crearPlantilla(d: AltaPlantilla, u: UsuarioActual) {
    const huella = (x: { nombre: string; tipo: string }) => ({
      nombre: x.nombre,
      tipo: x.tipo,
    });
    return altaIdempotente({
      id: d.id,
      buscar: (id) => this.prisma.plantilla.findUnique({ where: { id } }),
      igual: (p) => mismoCuerpo(huella(d), huella(p)),
      publicar: plantillaPublica,
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          await this.exigirReferencias(tx, d);
          return plantillaPublica(await this.guardar(tx, d, u));
        }),
    });
  }

  private async guardar(
    tx: Tx,
    d: Omit<AltaPlantilla, 'id'> & { id?: string },
    u: UsuarioActual,
  ) {
    const p = await tx.plantilla.create({
      data: {
        id: d.id,
        nombre: d.nombre,
        tipo: d.tipo,
        estructura: estructura(d.ambientes),
        clausulaIds: d.clausulaIds,
        planTipo: (d.planTipo ?? undefined) as
          Prisma.InputJsonValue | undefined,
      },
    });
    await this.auditar(tx, 'PLANTILLA_CREADA', 'plantilla', p.id, u);
    return p;
  }

  async editarPlantilla(id: string, c: EdicionPlantilla, u: UsuarioActual) {
    return this.prisma.$transaction(async (tx) => {
      const actual = await tx.plantilla.findUnique({ where: { id } });
      if (!actual) throw new ErrorNegocio('NO_ENCONTRADO');
      if (c.ambientes?.length && actual.tipo === 'ENCARGO')
        throw new ErrorNegocio('VALIDACION', 'Un encargo no lleva ambientes');
      await this.exigirReferencias(tx, {
        ambientes: c.ambientes ?? [],
        clausulaIds: c.clausulaIds ?? [],
      });
      const p = await tx.plantilla.update({
        where: { id },
        data: {
          nombre: c.nombre,
          clausulaIds: c.clausulaIds,
          ...(c.ambientes ? { estructura: estructura(c.ambientes) } : {}),
          ...(c.planTipo !== undefined
            ? {
                planTipo:
                  c.planTipo === null
                    ? ('DbNull' as const)
                    : (c.planTipo as Prisma.InputJsonValue),
              }
            : {}),
        },
      });
      await this.auditar(tx, 'PLANTILLA_EDITADA', 'plantilla', id, u);
      return plantillaPublica(p);
    });
  }

  /** CA-3.1: estructura del presupuesto (ítems del catálogo), cláusulas y plan. */
  async desdePresupuesto(
    presupuestoId: string,
    nombre: string,
    u: UsuarioActual,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const p = await cargar(tx, presupuestoId);
      const plantilla = await this.guardar(
        tx,
        {
          nombre,
          tipo: p.tipo,
          ambientes: p.ambientes.map((a) => ({
            nombre: a.nombre,
            items: a.items
              .filter((i) => i.itemCatalogoId)
              .map((i) => ({
                itemCatalogoId: i.itemCatalogoId!,
                cantidad: i.cantidad.toString(),
              })),
          })),
          clausulaIds: p.clausulas
            .map((c) => c.clausulaId)
            .filter((c): c is string => c != null),
          planTipo: p.cuotas.length
            ? p.cuotas.map(
                (c) =>
                  ({
                    numero: c.numero,
                    ...(c.porcentaje != null
                      ? { porcentaje: fijo(c.porcentaje, 4)! }
                      : { monto: fijo(c.monto)! }),
                    disparadorTipo: c.disparadorTipo,
                    disparadorValor: c.disparadorValor ?? undefined,
                  }) as Cuota,
              )
            : null,
        },
        u,
      );
      return plantillaPublica(plantilla);
    });
  }

  /**
   * Alta desde plantilla (CA-3.2): ambientes con los ítems y precios vigentes
   * del catálogo (los inactivos se omiten con aviso), cláusulas de la
   * biblioteca y plan tipo.
   */
  private async aplicar(
    tx: Tx,
    plantillaId: string,
    p: Presupuesto,
  ): Promise<Aviso[]> {
    const pl = await tx.plantilla.findUnique({ where: { id: plantillaId } });
    if (!pl) throw new ErrorNegocio('NO_ENCONTRADO');
    if (pl.tipo !== p.tipo) throw new ErrorNegocio('PLANTILLA_INCOMPATIBLE');
    const avisos: Aviso[] = [];
    const est = pl.estructura as Estructura;
    const ids = est.ambientes.flatMap((a) =>
      a.items.map((i) => i.itemCatalogoId),
    );
    const catalogo = new Map(
      (await tx.itemCatalogo.findMany({ where: { id: { in: ids } } })).map(
        (i) => [i.id, i],
      ),
    );
    for (const [ia, a] of est.ambientes.entries()) {
      const amb = await tx.ambientePresupuesto.create({
        data: { presupuestoId: p.id, nombre: a.nombre, orden: ia },
      });
      let orden = 0;
      for (const it of a.items) {
        const c = catalogo.get(it.itemCatalogoId);
        if (!c || c.estado !== 'ACTIVO') {
          avisos.push({
            codigo: 'ITEM_INACTIVO_OMITIDO',
            itemCatalogoId: it.itemCatalogoId,
            descripcion: c?.descripcion ?? null,
          });
          continue;
        }
        await tx.itemPresupuesto.create({
          data: {
            ambienteId: amb.id,
            itemCatalogoId: c.id,
            rubroId: c.rubroId,
            descripcion: c.descripcion,
            unidad: c.unidad,
            cantidad: it.cantidad,
            costoMo: c.costoMo,
            precioMo: c.precioMo,
            costoMat: c.costoMat,
            precioMat: c.precioMat,
            rendimiento: c.rendimiento,
            orden: orden++,
          },
        });
      }
    }

    const biblioteca = new Map(
      (
        await tx.clausula.findMany({ where: { id: { in: pl.clausulaIds } } })
      ).map((c) => [c.id, c]),
    );
    const usadas = pl.clausulaIds
      .map((id) => biblioteca.get(id))
      .filter((c): c is Clausula => c != null);
    if (usadas.length)
      await tx.clausulaPresupuesto.createMany({
        data: usadas.map((c, i) => ({
          presupuestoId: p.id,
          orden: i,
          clausulaId: c.id,
          titulo: c.titulo,
          texto: c.texto,
          textoFinal: c.texto,
        })),
      });

    const plan = (pl.planTipo ?? null) as Cuota[] | null;
    if (plan?.length) {
      const total = totalesDe(await cargar(tx, p.id)).total;
      const montos = montosDelPlan(
        plan.map((c) => ({
          numero: c.numero,
          monto: c.monto ?? '0',
          porcentaje: c.porcentaje ?? null,
        })),
        total,
      );
      await tx.cuotaPlan.createMany({
        data: plan.map((c, i) => ({
          presupuestoId: p.id,
          numero: c.numero,
          monto: montos[i],
          porcentaje: c.porcentaje ?? null,
          disparadorTipo: c.disparadorTipo,
          disparadorValor: (c.disparadorValor ?? undefined) as
            Prisma.InputJsonValue | undefined,
        })),
      });
    }
    return avisos;
  }

  private auditar(
    tx: Tx,
    accion:
      | 'CLAUSULA_CREADA'
      | 'CLAUSULA_EDITADA'
      | 'PLANTILLA_CREADA'
      | 'PLANTILLA_EDITADA',
    entidad: string,
    entidadId: string,
    u: UsuarioActual,
    detalle?: Prisma.InputJsonValue,
  ) {
    return this.auditoria.registrar(
      { accion, usuarioId: actor(u), entidad, entidadId, detalle },
      tx,
    );
  }
}
