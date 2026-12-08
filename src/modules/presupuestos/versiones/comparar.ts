import { fijo, type PresupuestoCompleto, totalesDe } from '../carga.js';
import { dec, restar, texto } from '../dominio/decimal.js';

type Cambio = { antes: string; despues: string };
type Renglon = {
  clave: string;
  ambiente: string | null;
  descripcion: string;
  valores: Record<string, string>;
};

function renglones(p: PresupuestoCompleto): Renglon[] {
  const items = p.ambientes.flatMap((a) =>
    a.items.map((i) => ({
      clave: `${a.nombre}\u0000${i.descripcion}`,
      ambiente: a.nombre,
      descripcion: i.descripcion,
      valores: {
        cantidad: fijo(i.cantidad, 3)!,
        unidad: i.unidad,
        costoMo: fijo(i.costoMo)!,
        precioMo: fijo(i.precioMo)!,
        costoMat: fijo(i.costoMat)!,
        precioMat: fijo(i.precioMat)!,
        matACargoCliente: String(i.matACargoCliente),
      },
    })),
  );
  const partidas = p.partidas.map((q) => ({
    clave: `\u0001${q.titulo}`,
    ambiente: null,
    descripcion: q.titulo,
    valores: {
      costo: fijo(q.costo)!,
      precio: fijo(q.precio)!,
      vinietas: q.vinietas.join(' · '),
      incluye: q.incluye.join(' · '),
      noIncluye: q.noIncluye.join(' · '),
    },
  }));
  return [...items, ...partidas];
}

/** Empareja por ambiente y descripción (o título de partida), en orden. */
function emparejar(antes: Renglon[], despues: Renglon[]) {
  const libres = new Map<string, Renglon[]>();
  for (const r of despues)
    libres.set(r.clave, [...(libres.get(r.clave) ?? []), r]);
  const pares: [Renglon, Renglon][] = [];
  const quitados: Renglon[] = [];
  for (const r of antes) {
    const otro = libres.get(r.clave)?.shift();
    if (otro) pares.push([r, otro]);
    else quitados.push(r);
  }
  return { pares, quitados, agregados: [...libres.values()].flat() };
}

const publico = (r: Renglon) => ({
  ambiente: r.ambiente,
  descripcion: r.descripcion,
  ...r.valores,
});

/** CA-11.2: ítems y partidas agregados, quitados y modificados, y la diferencia de total. */
export function compararVersiones(
  a: PresupuestoCompleto,
  b: PresupuestoCompleto,
) {
  const { pares, quitados, agregados } = emparejar(renglones(a), renglones(b));
  const modificados = pares.flatMap(([x, y]) => {
    const cambios: Record<string, Cambio> = {};
    for (const k of Object.keys(x.valores))
      if (x.valores[k] !== y.valores[k])
        cambios[k] = { antes: x.valores[k], despues: y.valores[k] };
    return Object.keys(cambios).length
      ? [{ ambiente: y.ambiente, descripcion: y.descripcion, cambios }]
      : [];
  });
  const ta = totalesDe(a).total;
  const tb = totalesDe(b).total;
  const esItem = (r: { ambiente: string | null }) => r.ambiente !== null;
  return {
    antes: { id: a.id, codigo: `${a.numero} v${a.version}` },
    despues: { id: b.id, codigo: `${b.numero} v${b.version}` },
    items: {
      agregados: agregados.filter(esItem).map(publico),
      quitados: quitados.filter(esItem).map(publico),
      modificados: modificados.filter(esItem),
    },
    partidas: {
      agregadas: agregados.filter((r) => !esItem(r)).map(publico),
      quitadas: quitados.filter((r) => !esItem(r)).map(publico),
      modificadas: modificados.filter((r) => !esItem(r)),
    },
    total: {
      antes: ta,
      despues: tb,
      diferencia: texto(restar(dec(tb), dec(ta))),
    },
  };
}
