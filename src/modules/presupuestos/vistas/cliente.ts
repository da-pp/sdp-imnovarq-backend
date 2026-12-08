import { calcular } from '../dominio/calculadora.js';
import {
  codigoDe,
  entradaCalculo,
  fijo,
  IVA_PORCENTAJE,
  type PresupuestoCompleto,
} from '../carga.js';
import { cuotasDe, diasRestantes, totalDelPlan } from './arquitecta.js';

const fecha = (iso: string) => {
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
};

/** El disparador de una cuota en palabras, para el cliente y el PDF. */
export function disparadorEnTexto(
  tipo: string,
  valor: Record<string, unknown> | null,
): string {
  const v = valor as {
    fecha?: string;
    hito?: string;
    dias?: number;
    desde?: string;
  } | null;
  switch (tipo) {
    case 'AL_ACEPTAR':
      return 'Al aceptar (seña)';
    case 'FECHA':
      return `El ${fecha(v?.fecha ?? '')}`;
    case 'HITO_CRONOGRAMA':
    case 'HITO_EVENTO':
      return v?.hito ?? '';
    case 'RELATIVO':
      return `A los ${v?.dias ?? 0} días${v?.desde ? ` de ${v.desde.toLowerCase()}` : ''}`;
    default:
      return tipo;
  }
}

/**
 * Vista del cliente, de sus contactos y de Administración (plan §4.4): una
 * obra sin precios unitarios (cantidades y subtotal por ambiente) y un encargo
 * con el precio global de cada partida. Nunca costos ni márgenes (CA-14.1 a
 * CA-14.3). Las cláusulas van con las variables ya reemplazadas.
 */
export function vistaCliente(
  p: PresupuestoCompleto,
  x: { ahora: Date; clausulas?: { titulo: string; texto: string }[] },
) {
  const t = calcular(entradaCalculo(p));
  const pct = fijo(p.pctImprevistos)!;
  const total = totalDelPlan(p);
  return {
    id: p.id,
    numero: p.numero,
    version: p.version,
    codigo: codigoDe(p),
    estado: p.estado,
    tipo: p.tipo,
    moneda: p.moneda,
    esAdicional: p.obraId != null,
    objeto: p.objeto,
    direccion: p.direccion,
    emitidoEn: p.enviadoEn,
    venceEn: p.venceEn,
    diasRestantes: diasRestantes(p.venceEn, x.ahora),
    ambientes: p.ambientes.map((a, i) => ({
      id: a.id,
      nombre: a.nombre,
      subtotal: t.porAmbiente[i].precio,
      items: a.items.map((it) => ({
        id: it.id,
        descripcion: it.descripcion,
        unidad: it.unidad,
        cantidad: fijo(it.cantidad, 3)!,
        matACargoCliente: it.matACargoCliente,
      })),
    })),
    partidas: p.partidas.map((q) => ({
      id: q.id,
      numero: q.numero,
      titulo: q.titulo,
      vinietas: q.vinietas,
      incluye: q.incluye,
      noIncluye: q.noIncluye,
      precio: fijo(q.precio)!,
      estado: q.estado,
      venceEn: q.venceEn,
    })),
    renglones: {
      subtotal: t.subtotal,
      imprevistos:
        t.imprevistos !== '0.00'
          ? { porcentaje: pct, monto: t.imprevistos }
          : null,
      iva: t.iva ? { porcentaje: IVA_PORCENTAJE, monto: t.iva } : null,
      total: t.total,
      totalAceptado: total !== t.total ? total : null,
    },
    cuotas: cuotasDe(p, total).map((c) => ({
      numero: c.numero,
      monto: c.monto,
      disparadorTipo: c.disparadorTipo,
      disparador: disparadorEnTexto(c.disparadorTipo, c.disparadorValor),
    })),
    clausulas:
      x.clausulas ??
      p.clausulas.map((c) => ({ titulo: c.titulo, texto: c.textoFinal })),
  };
}

export type VistaCliente = ReturnType<typeof vistaCliente>;
