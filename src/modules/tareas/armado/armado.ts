// Spec 007, RF-1: armado de tareas dentro del lote de cambios de la 006 (plan
// §4 y §5.4). Funciones sobre la transacción del lote, que ya tiene el candado
// del cronograma: unir, dividir, monto y reparto de ítems con cantidad.
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { Prisma } from '../../../generated/prisma/client.js';
import {
  CERO,
  centavos,
  dec,
  esCero,
  multiplicar,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';
import {
  editableAlcance,
  editablePlan,
  type EstadoTarea,
} from '../dominio/estados.js';
import { montoPorDefecto, repartirMonto } from '../dominio/montos.js';
import {
  type Alcance,
  diferenciasDivision,
  libreDelItem,
  unirAlcances,
} from '../dominio/reparto.js';

type Tx = Prisma.TransactionClient;

/** Lo que el lote audita al terminar (necesita el usuario, que el armado no tiene). */
export type Auditable = {
  accion: 'TAREAS_UNIDAS' | 'TAREA_DIVIDIDA' | 'TAREA_MONTO_EDITADO';
  tareaId: string;
  antes?: unknown;
  despues?: unknown;
};

async function tareaDe(tx: Tx, obraId: string, id: string) {
  const t = await tx.tarea.findUnique({
    where: { id },
    include: { items: true, hito: { select: { id: true } } },
  });
  if (!t || t.obraId !== obraId)
    throw new ErrorNegocio('NO_ENCONTRADO', 'La tarea no es de esta obra');
  return t;
}

function exigirPlanificada(estado: EstadoTarea, que: string) {
  if (!editablePlan(estado))
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      `Solo se puede ${que} una tarea que todavía no se envió`,
    );
}

/** CA-1.2: monto por defecto de las tareas que no lo tienen editado. */
export async function recalcularMontos(tx: Tx, tareaIds: string[]) {
  if (!tareaIds.length) return;
  const tareas = await tx.tarea.findMany({
    where: { id: { in: tareaIds }, montoEditado: false },
    select: {
      id: true,
      montoContratista: true,
      items: {
        select: { cantidad: true, item: { select: { costoMo: true } } },
      },
    },
  });
  for (const t of tareas) {
    const m = montoPorDefecto(
      t.items.map((i) => ({
        cantidad: i.cantidad.toString(),
        costoMo: i.item.costoMo.toString(),
      })),
    );
    if ((t.montoContratista?.toFixed(2) ?? null) !== m)
      await tx.tarea.update({
        where: { id: t.id },
        data: { montoContratista: m === null ? null : new Prisma.Decimal(m) },
      });
  }
}

/**
 * CA-1.1: fija los ítems de una tarea. `entero` mueve el ítem completo (como en
 * la 006); con cantidad, la suma entre tareas no supera la del ítem.
 */
export async function asignarItems(
  tx: Tx,
  obraId: string,
  presupuestoId: string,
  tareaId: string,
  pedido: { itemId: string; cantidad: string | null }[],
) {
  const t = await tareaDe(tx, obraId, tareaId);
  if (!editableAlcance(t.estado))
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      'La tarea ya fue enviada a un contratista: su alcance no cambia',
    );
  const ids = [...new Set(pedido.map((p) => p.itemId))];
  const items = await tx.itemPresupuesto.findMany({
    where: { id: { in: ids }, ambiente: { presupuestoId } },
    select: {
      id: true,
      cantidad: true,
      tareas: {
        select: {
          tareaId: true,
          cantidad: true,
          tarea: { select: { estado: true } },
        },
      },
    },
  });
  if (items.length !== ids.length)
    throw new ErrorNegocio(
      'VALIDACION',
      'Los ítems tienen que ser del presupuesto de la obra',
    );
  const afectadas = new Set<string>([tareaId]);
  for (const p of pedido) {
    const item = items.find((i) => i.id === p.itemId)!;
    const otras = item.tareas.filter((x) => x.tareaId !== tareaId);
    if (p.cantidad === null) {
      // Entero: sale de las demás tareas, que tienen que poder cambiar su alcance.
      if (otras.some((o) => !editableAlcance(o.tarea.estado)))
        throw new ErrorNegocio(
          'VALIDACION',
          'Parte de ese ítem ya está en una tarea enviada: asigná una cantidad',
        );
      for (const o of otras) afectadas.add(o.tareaId);
      await tx.tareaItem.deleteMany({
        where: { itemPresupuestoId: item.id, tareaId: { not: tareaId } },
      });
      await tx.tareaItem.upsert({
        where: {
          tareaId_itemPresupuestoId: { tareaId, itemPresupuestoId: item.id },
        },
        create: {
          tareaId,
          itemPresupuestoId: item.id,
          cantidad: item.cantidad,
        },
        update: { cantidad: item.cantidad },
      });
    } else {
      const libre = libreDelItem(item.cantidad.toString(), [
        ...otras.map((o) => o.cantidad.toString()),
        p.cantidad,
      ]);
      if (libre.startsWith('-'))
        throw new ErrorNegocio('CANTIDADES_NO_CUADRAN', undefined, {
          diferencias: [
            {
              itemId: item.id,
              esperado: item.cantidad.toFixed(3),
              repartido: texto(
                sumar(
                  dec(p.cantidad),
                  otras.reduce(
                    (s, o) => sumar(s, dec(o.cantidad.toString())),
                    CERO,
                  ),
                ),
                3,
              ),
            },
          ],
        });
      await tx.tareaItem.upsert({
        where: {
          tareaId_itemPresupuestoId: { tareaId, itemPresupuestoId: item.id },
        },
        create: { tareaId, itemPresupuestoId: item.id, cantidad: p.cantidad },
        update: { cantidad: p.cantidad },
      });
    }
  }
  await tx.tarea.update({
    where: { id: tareaId },
    data: { version: { increment: 1 } },
  });
  await recalcularMontos(tx, [...afectadas]);
}

/** CA-1.2: monto editado (auditado) o vuelta al costo de mano de obra. */
export async function fijarMonto(
  tx: Tx,
  obraId: string,
  tareaId: string,
  monto: string | null,
): Promise<Auditable> {
  const t = await tareaDe(tx, obraId, tareaId);
  if (!editableAlcance(t.estado))
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      'La tarea ya fue enviada a un contratista: su monto no cambia',
    );
  const antes = t.montoContratista?.toFixed(2) ?? null;
  await tx.tarea.update({
    where: { id: tareaId },
    data: {
      montoEditado: monto !== null,
      ...(monto !== null && {
        montoContratista: new Prisma.Decimal(texto(centavos(dec(monto)))),
      }),
      version: { increment: 1 },
    },
  });
  if (monto === null) await recalcularMontos(tx, [tareaId]);
  const despues =
    (
      await tx.tarea.findUniqueOrThrow({ where: { id: tareaId } })
    ).montoContratista?.toFixed(2) ?? null;
  return { accion: 'TAREA_MONTO_EDITADO', tareaId, antes, despues };
}

/** Dependencias externas de un grupo de tareas, para heredarlas. */
async function dependenciasExternas(tx: Tx, ids: string[]) {
  const deps = await tx.dependenciaTarea.findMany({
    where: {
      OR: [{ predecesoraId: { in: ids } }, { sucesoraId: { in: ids } }],
    },
  });
  const grupo = new Set(ids);
  return {
    predecesoras: [
      ...new Set(
        deps
          .filter((d) => grupo.has(d.sucesoraId) && !grupo.has(d.predecesoraId))
          .map((d) => d.predecesoraId),
      ),
    ],
    sucesoras: [
      ...new Set(
        deps
          .filter((d) => grupo.has(d.predecesoraId) && !grupo.has(d.sucesoraId))
          .map((d) => d.sucesoraId),
      ),
    ],
  };
}

async function conectar(
  tx: Tx,
  tareaId: string,
  deps: { predecesoras: string[]; sucesoras: string[] },
) {
  const filas = [
    ...deps.predecesoras.map((p) => ({
      predecesoraId: p,
      sucesoraId: tareaId,
    })),
    ...deps.sucesoras.map((s) => ({ predecesoraId: tareaId, sucesoraId: s })),
  ];
  if (filas.length)
    await tx.dependenciaTarea.createMany({ data: filas, skipDuplicates: true });
}

const sumaHoras = (hs: (Prisma.Decimal | null)[]) =>
  hs.some((h) => h === null)
    ? null
    : hs.reduce((s, h) => sumar(s, dec(h!.toString())), CERO);

/**
 * CA-1.1, plan §5.4: une tareas planificadas de la obra en una nueva. Suma
 * cantidades, duraciones y montos; hereda dependencias externas, el hito (si
 * lo tenía una sola) y el contratista previsto (si coincidía).
 */
export async function unir(
  tx: Tx,
  obraId: string,
  c: { tareaIds: string[]; id?: string; titulo: string; etapaId?: string },
): Promise<Auditable> {
  const ids = [...new Set(c.tareaIds)];
  if (ids.length < 2)
    throw new ErrorNegocio('VALIDACION', 'Elegí al menos dos tareas para unir');
  const tareas = await Promise.all(ids.map((id) => tareaDe(tx, obraId, id)));
  for (const t of tareas) exigirPlanificada(t.estado, 'unir');
  const conHito = tareas.filter((t) => t.hito);
  if (conHito.length > 1)
    throw new ErrorNegocio(
      'CONFLICTO',
      'Dos de las tareas son hitos: quitá uno antes de unirlas',
    );
  const partidas = new Set(tareas.map((t) => t.partidaId));
  if (partidas.size > 1)
    throw new ErrorNegocio(
      'VALIDACION',
      'No se pueden unir tareas de partidas distintas de un encargo',
    );
  const ordenadas = [...tareas].sort((a, b) => a.orden - b.orden);
  const primera = ordenadas[0];
  if (c.etapaId) {
    const e = await tx.etapa.findUnique({ where: { id: c.etapaId } });
    if (!e || e.obraId !== obraId)
      throw new ErrorNegocio('NO_ENCONTRADO', 'La etapa no es de esta obra');
  }
  const deps = await dependenciasExternas(tx, ids);
  const alcance = unirAlcances(
    tareas.map((t) =>
      t.items.map((i) => ({
        itemId: i.itemPresupuestoId,
        cantidad: i.cantidad.toString(),
      })),
    ),
  );
  const previstos = new Set(tareas.map((t) => t.contratistaPrevistoId));
  const editado = tareas.some((t) => t.montoEditado);
  const montoSuma = tareas.reduce(
    (s, t) =>
      sumar(s, t.montoContratista ? dec(t.montoContratista.toString()) : CERO),
    CERO,
  );
  const horas = sumaHoras(tareas.map((t) => t.duracionHoras));
  const noAntesDe = tareas
    .map((t) => t.noAntesDe)
    .filter((d): d is Date => d !== null)
    .sort((a, b) => a.getTime() - b.getTime())[0];

  const nueva = await tx.tarea.create({
    data: {
      ...(c.id && { id: c.id }),
      obraId,
      titulo: c.titulo,
      etapaId: c.etapaId ?? primera.etapaId,
      orden: primera.orden,
      rubroId:
        new Set(tareas.map((t) => t.rubroId)).size === 1
          ? primera.rubroId
          : null,
      ambientePresupuestoId:
        new Set(tareas.map((t) => t.ambientePresupuestoId)).size === 1
          ? primera.ambientePresupuestoId
          : null,
      ambiente:
        new Set(tareas.map((t) => t.ambiente)).size === 1
          ? primera.ambiente
          : null,
      duracionHoras: horas ? new Prisma.Decimal(texto(horas)) : null,
      duracionCalculada: horas ? new Prisma.Decimal(texto(horas)) : null,
      duracionAjustada: tareas.some((t) => t.duracionAjustada),
      modalidad: primera.modalidad,
      ruidosa: tareas.some((t) => t.ruidosa),
      contratistaPrevistoId:
        previstos.size === 1 ? primera.contratistaPrevistoId : null,
      noAntesDe: noAntesDe ?? null,
      partidaId: primera.partidaId,
      montoEditado: editado,
      montoContratista: editado ? new Prisma.Decimal(texto(montoSuma)) : null,
    },
  });
  // El hito pasa a la nueva antes de borrar las originales (se borraría en cascada).
  if (conHito.length)
    await tx.hito.update({
      where: { id: conHito[0].hito!.id },
      data: { tareaId: nueva.id },
    });
  await tx.tarea.deleteMany({ where: { id: { in: ids } } });
  if (alcance.length)
    await tx.tareaItem.createMany({
      data: alcance.map((a) => ({
        tareaId: nueva.id,
        itemPresupuestoId: a.itemId,
        cantidad: a.cantidad,
      })),
    });
  await conectar(tx, nueva.id, deps);
  await recalcularMontos(tx, [nueva.id]);
  return {
    accion: 'TAREAS_UNIDAS',
    tareaId: nueva.id,
    antes: { tareas: ids },
    despues: { tarea: nueva.id, titulo: c.titulo },
  };
}

/**
 * CA-1.1, plan §5.4: divide una tarea planificada. La original queda como la
 * primera parte; por cada ítem las partes suman exactamente lo que tenía. Las
 * partes heredan predecesoras, sucesoras y previsto; el hito va a la última.
 * Duración y monto editado se reparten según el costo de mano de obra.
 */
export async function dividir(
  tx: Tx,
  obraId: string,
  c: {
    tareaId: string;
    partes: {
      id?: string;
      titulo: string;
      items: Alcance;
      horas?: string | null;
    }[];
  },
): Promise<Auditable> {
  const t = await tareaDe(tx, obraId, c.tareaId);
  exigirPlanificada(t.estado, 'dividir');
  if (t.partidaId)
    throw new ErrorNegocio(
      'VALIDACION',
      'Una tarea de encargo no se divide: pesa por su partida entera',
    );
  const original = t.items.map((i) => ({
    itemId: i.itemPresupuestoId,
    cantidad: i.cantidad.toString(),
  }));
  let diferencias;
  try {
    diferencias = diferenciasDivision(
      original,
      c.partes.map((p) => p.items),
    );
  } catch {
    throw new ErrorNegocio(
      'VALIDACION',
      'Cada cantidad tiene que ser mayor a cero',
    );
  }
  if (diferencias.length)
    throw new ErrorNegocio('CANTIDADES_NO_CUADRAN', undefined, { diferencias });

  // Peso de cada parte: costo de mano de obra de lo que lleva.
  const costo = new Map(
    (
      await tx.itemPresupuesto.findMany({
        where: { id: { in: original.map((o) => o.itemId) } },
        select: { id: true, costoMo: true },
      })
    ).map((i) => [i.id, i.costoMo.toString()]),
  );
  const pesos = c.partes.map((p) =>
    texto(
      p.items.reduce(
        (s, x) =>
          sumar(
            s,
            multiplicar(dec(x.cantidad), dec(costo.get(x.itemId) ?? '0')),
          ),
        CERO,
      ),
    ),
  );
  const horasPartes = t.duracionHoras
    ? repartirMonto(t.duracionHoras.toString(), pesos)
    : c.partes.map(() => null);
  const montos =
    t.montoEditado && t.montoContratista
      ? repartirMonto(t.montoContratista.toString(), pesos)
      : null;
  const deps = await dependenciasExternas(tx, [t.id]);

  const ids: string[] = [];
  for (const [n, p] of c.partes.entries()) {
    const horas =
      p.horas !== undefined
        ? p.horas
        : horasPartes[n] && !esCero(dec(horasPartes[n]))
          ? horasPartes[n]
          : null;
    const datos = {
      titulo: p.titulo,
      duracionHoras: horas ? new Prisma.Decimal(horas) : null,
      duracionCalculada: horas ? new Prisma.Decimal(horas) : null,
      duracionAjustada: p.horas !== undefined || t.duracionAjustada,
      montoEditado: Boolean(montos),
      montoContratista: montos ? new Prisma.Decimal(montos[n]) : null,
    };
    let id = t.id;
    if (n === 0)
      await tx.tarea.update({
        where: { id: t.id },
        data: { ...datos, version: { increment: 1 } },
      });
    else {
      const nueva = await tx.tarea.create({
        data: {
          ...(p.id && { id: p.id }),
          ...datos,
          obraId,
          etapaId: t.etapaId,
          orden: t.orden,
          rubroId: t.rubroId,
          ambientePresupuestoId: t.ambientePresupuestoId,
          ambiente: t.ambiente,
          modalidad: t.modalidad,
          ruidosa: t.ruidosa,
          contratistaPrevistoId: t.contratistaPrevistoId,
          noAntesDe: t.noAntesDe,
        },
      });
      id = nueva.id;
      await conectar(tx, id, deps);
    }
    ids.push(id);
    await tx.tareaItem.deleteMany({ where: { tareaId: id } });
    if (p.items.length)
      await tx.tareaItem.createMany({
        data: p.items.map((x) => ({
          tareaId: id,
          itemPresupuestoId: x.itemId,
          cantidad: x.cantidad,
        })),
      });
  }
  if (t.hito)
    await tx.hito.update({
      where: { id: t.hito.id },
      data: { tareaId: ids[ids.length - 1] },
    });
  await recalcularMontos(tx, ids);
  return {
    accion: 'TAREA_DIVIDIDA',
    tareaId: t.id,
    antes: { titulo: t.titulo },
    despues: { tareas: ids },
  };
}
