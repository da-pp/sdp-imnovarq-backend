import { type Planos, planoEnVista } from '../partidas/planos.js';
import { calcular, repartirPlan, validarPlan } from '../dominio/calculadora.js';
import { montosDelPlan } from '../dominio/montos-plan.js';
import {
  disparadorEnTexto,
  planEnTexto,
  resolver,
  type Valores,
} from '../dominio/variables.js';
import {
  codigoDe,
  entradaCalculo,
  fijo,
  type PresupuestoCompleto,
} from '../carga.js';

const DIA = 86_400_000;

/** Extras que no salen de la fila: link, aperturas, proveedor y planos (spec 014). */
export type Extras = {
  ahora: Date;
  link?: string | null;
  aperturas?: { primera: Date; ultima: Date; cantidad: number } | null;
  /** Spec 014 (plan §6.3): solo en la vista de la Arquitecta. */
  proveedor?: { id: string; nombre: string } | null;
  planos?: Planos;
};

export const diasRestantes = (venceEn: Date | null, ahora: Date) =>
  venceEn
    ? Math.max(0, Math.ceil((venceEn.getTime() - ahora.getTime()) / DIA))
    : null;

/** Cuotas con su monto según el total (plan §6.1). */
export function cuotasDe(p: PresupuestoCompleto, total: string) {
  const montos = montosDelPlan(p.cuotas, total);
  return p.cuotas.map((c, i) => ({
    id: c.id,
    numero: c.numero,
    monto: montos[i],
    porcentaje: fijo(c.porcentaje, 4),
    disparadorTipo: c.disparadorTipo,
    disparadorValor: (c.disparadorValor ?? null) as Record<
      string,
      unknown
    > | null,
  }));
}

/** Ids de las partidas aceptadas de un encargo. */
const aceptadasDe = (p: PresupuestoCompleto) =>
  p.partidas.filter((q) => q.estado === 'ACEPTADA').map((q) => q.id);

/**
 * Total sobre el que se calcula el plan: el aceptado en un encargo con
 * partidas aceptadas (CA-10.4); si no, el total.
 */
export function totalDelPlan(p: PresupuestoCompleto) {
  const aceptadas = aceptadasDe(p);
  return calcular(
    entradaCalculo(
      p,
      p.tipo === 'ENCARGO' && aceptadas.length ? aceptadas : undefined,
    ),
  ).total;
}

/** Reparto proporcional del plan a lo aceptado, mientras espera confirmación. */
export function planPropuesto(p: PresupuestoCompleto) {
  if (!p.planPendiente || !p.cuotas.length) return null;
  const completo = calcular(entradaCalculo(p)).total;
  return repartirPlan(cuotasDe(p, completo), totalDelPlan(p)).map((c) => ({
    ...c,
    porcentaje: null,
  }));
}

/**
 * Cláusulas con las variables reemplazadas (CA-4.3): en Borrador, con los
 * datos actuales; enviado, el texto congelado al enviar. `faltan` bloquea el
 * envío (VARIABLES_SIN_VALOR).
 */
export function clausulasResueltas(p: PresupuestoCompleto) {
  if (p.estado !== 'BORRADOR')
    return p.clausulas.map((c) => ({
      ...c,
      textoFinal: c.textoFinal,
      faltan: [] as string[],
    }));
  const total = calcular(entradaCalculo(p)).total;
  const valores: Valores = {
    ...(p.variables as Valores),
    N: p.vigenciaDias,
    plan: p.cuotas.length
      ? planEnTexto(
          cuotasDe(p, total).map((c) => ({
            monto: c.monto,
            porcentaje: c.porcentaje,
            disparador: disparadorEnTexto(c.disparadorTipo, c.disparadorValor),
          })),
          p.moneda,
        )
      : null,
  };
  return p.clausulas.map((c) => {
    const r = resolver(c.texto, valores);
    return { ...c, textoFinal: r.texto, faltan: r.faltan };
  });
}

/** Vista completa de la Arquitecta: costos, precios unitarios y margen (plan §4.4). */
export function vistaArquitecta(p: PresupuestoCompleto, x: Extras) {
  const t = calcular(entradaCalculo(p));
  const aceptadas = p.partidas
    .filter((q) => q.estado === 'ACEPTADA')
    .map((q) => q.id);
  const totalAceptado =
    p.tipo === 'ENCARGO' && aceptadas.length
      ? calcular(entradaCalculo(p, aceptadas)).total
      : null;
  const base = totalDelPlan(p);
  const cuotas = p.planPendiente ? cuotasDe(p, t.total) : cuotasDe(p, base);
  const erroresPlan = validarPlan(
    cuotas.map((c) => ({
      numero: c.numero,
      monto: c.monto,
      disparadorTipo: c.disparadorTipo,
    })),
    p.planPendiente ? t.total : base,
  );
  let k = 0;
  return {
    id: p.id,
    numero: p.numero,
    version: p.version,
    codigo: codigoDe(p),
    estado: p.estado,
    tipo: p.tipo,
    moneda: p.moneda,
    clienteId: p.clienteId,
    obraId: p.obraId,
    esAdicional: p.obraId != null,
    relevamientoId: p.relevamientoId,
    objeto: p.objeto,
    direccion: p.direccion,
    vigenciaDias: p.vigenciaDias,
    venceEn: p.venceEn,
    diasRestantes: diasRestantes(p.venceEn, x.ahora),
    pctImprevistos: fijo(p.pctImprevistos)!,
    discriminaIva: p.discriminaIva,
    variables: (p.variables ?? {}) as Record<string, number | string | null>,
    proveedor: x.proveedor ?? null,
    ambientes: p.ambientes.map((a, ia) => ({
      id: a.id,
      nombre: a.nombre,
      subtotal: t.porAmbiente[ia].precio,
      items: a.items.map((i) => {
        const r = t.items[k++];
        return {
          id: i.id,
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
          precio: r.precio,
          costo: r.costo,
        };
      }),
    })),
    partidas: p.partidas.map((q) => ({
      id: q.id,
      numero: q.numero,
      titulo: q.titulo,
      vinietas: q.vinietas,
      incluye: q.incluye,
      noIncluye: q.noIncluye,
      costo: fijo(q.costo)!,
      precio: fijo(q.precio)!,
      estado: q.estado,
      venceEn: q.venceEn,
      plano: planoEnVista(q, x.planos),
    })),
    cuotas,
    clausulas: clausulasResueltas(p).map((c) => ({
      orden: c.orden,
      clausulaId: c.clausulaId,
      titulo: c.titulo,
      texto: c.texto,
      textoFinal: c.textoFinal,
    })),
    totales: {
      subtotal: t.subtotal,
      imprevistos: t.imprevistos,
      iva: t.iva,
      total: t.total,
      costo: t.costo,
      margen: t.margen,
      margenPct: t.margenPct,
      porAmbiente: t.porAmbiente,
      porRubro: t.porRubro,
      totalAceptado,
    },
    planValido: erroresPlan.length === 0,
    erroresPlan,
    planPendienteDeConfirmar: p.planPendiente,
    planPropuesto: planPropuesto(p),
    link: x.link ?? null,
    aperturas: x.aperturas ?? null,
    versionAnteriorId: p.versionAnteriorId,
    versionSiguienteId: p.siguiente?.id ?? null,
    motivoAnulacion: p.motivoAnulacion,
    enviadoEn: p.enviadoEn,
    creadoEn: p.createdAt,
    actualizadoEn: p.updatedAt,
  };
}

export type VistaArquitecta = ReturnType<typeof vistaArquitecta>;

/** Resumen para listados y la ficha del cliente. */
export function resumenArquitecta(p: PresupuestoCompleto, ahora: Date) {
  const t = calcular(entradaCalculo(p));
  return {
    id: p.id,
    numero: p.numero,
    version: p.version,
    codigo: codigoDe(p),
    estado: p.estado,
    tipo: p.tipo,
    moneda: p.moneda,
    clienteId: p.clienteId,
    objeto: p.objeto,
    total: t.total,
    venceEn: p.venceEn,
    diasRestantes: diasRestantes(p.venceEn, ahora),
    actualizadoEn: p.updatedAt,
  };
}
