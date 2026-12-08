import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

/**
 * Lo que necesita la plantilla: la vista Cliente del presupuesto (spec 003,
 * RF-14). No hay campos de costo, margen ni precio unitario: el tipo no los
 * admite, así que el PDF no puede mostrarlos (Constitución II).
 * Montos y cantidades llegan como texto decimal exacto ("5743000.00").
 */
export type PresupuestoParaPdf = {
  numero: string;
  version: number;
  emitidoEn: Date;
  venceEn: Date;
  cliente: string;
  objeto: string;
  direccion: string;
  tipo: 'OBRA' | 'ENCARGO';
  moneda: 'ARS' | 'USD';
  /** Obra: ítems con cantidad y subtotal por ambiente. */
  ambientes: {
    nombre: string;
    items: {
      descripcion: string;
      unidad: string;
      cantidad: string;
      matACargoCliente?: boolean;
    }[];
    subtotal: string;
  }[];
  /** Encargo: precio global por partida. */
  partidas: {
    numero: number;
    titulo: string;
    vinietas: string[];
    incluye: string[];
    noIncluye: string[];
    precio: string;
  }[];
  renglones: {
    subtotal: string;
    imprevistos?: { porcentaje: string; monto: string };
    /** Solo si el parámetro «discriminar IVA» está activo (D-004). */
    iva?: { porcentaje: string; monto: string };
    total: string;
  };
  cuotas: { numero: number; monto: string; disparador: string }[];
  clausulas: { titulo: string; texto: string }[];
  firma: string;
};

const escapar = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

const conMiles = (entero: string) =>
  entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** "5743000.5" → "5.743.000,50", exacto (sin pasar por float). */
export function montoATexto(decimal: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(decimal.trim());
  if (!m) throw new Error(`Monto inválido: ${decimal}`);
  const [, signo, entero, fraccion = ''] = m;
  // Redondeo al centavo, mitad hacia arriba.
  const centavos =
    BigInt(entero + (fraccion + '00').slice(0, 2)) +
    (Number(fraccion[2] ?? '0') >= 5 ? 1n : 0n);
  const texto = centavos.toString().padStart(3, '0');
  return `${signo}${conMiles(texto.slice(0, -2))},${texto.slice(-2)}`;
}

const moneda = (monto: string, m: 'ARS' | 'USD') =>
  `${m === 'USD' ? 'US$' : '$'} ${montoATexto(monto)}`;

/** "12.500" → "12,5". */
const cantidadATexto = (c: string) => {
  const [entero, fraccion = ''] = c.split('.');
  const f = fraccion.replace(/0+$/, '');
  return conMiles(entero) + (f ? `,${f}` : '');
};

const porcentaje = (p: string) => `${cantidadATexto(p)} %`;

const fecha = (d: Date) =>
  new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);

// Fuentes de la marca embebidas: el render no depende de la red (D-025).
const requerir = createRequire(import.meta.url);
const fuente = (paquete: string, archivo: string) =>
  readFileSync(requerir.resolve(`${paquete}/files/${archivo}`)).toString(
    'base64',
  );
let fuentes: string | null = null;
const cssFuentes = () =>
  (fuentes ??= [
    [
      'Cormorant Garamond',
      '@fontsource/cormorant-garamond',
      'cormorant-garamond-latin-500-normal.woff2',
      500,
    ],
    ['Inter', '@fontsource/inter', 'inter-latin-400-normal.woff2', 400],
    ['Inter', '@fontsource/inter', 'inter-latin-600-normal.woff2', 600],
  ]
    .map(
      ([familia, paquete, archivo, peso]) => `@font-face {
  font-family: '${familia}';
  font-weight: ${peso};
  src: url(data:font/woff2;base64,${fuente(String(paquete), String(archivo))}) format('woff2');
}`,
    )
    .join('\n'));

const lista = (items: string[]) =>
  items.length
    ? `<ul>${items.map((i) => `<li>${escapar(i)}</li>`).join('')}</ul>`
    : '';

function cuerpoObra(p: PresupuestoParaPdf) {
  return p.ambientes
    .map(
      (a) => `<section class="bloque">
  <h3>${escapar(a.nombre)}</h3>
  <table>
    <tbody>
      ${a.items
        .map(
          (i) => `<tr>
        <td>${escapar(i.descripcion)}${
          i.matACargoCliente
            ? '<span class="nota">Materiales a cargo del cliente</span>'
            : ''
        }</td>
        <td class="num">${cantidadATexto(i.cantidad)} ${escapar(i.unidad)}</td>
      </tr>`,
        )
        .join('')}
    </tbody>
    <tfoot><tr><td>Subtotal ${escapar(a.nombre)}</td><td class="num">${moneda(a.subtotal, p.moneda)}</td></tr></tfoot>
  </table>
</section>`,
    )
    .join('');
}

function cuerpoEncargo(p: PresupuestoParaPdf) {
  return p.partidas
    .map(
      (pa) => `<section class="bloque">
  <h3><span class="nro">${pa.numero}.</span> ${escapar(pa.titulo)}</h3>
  ${lista(pa.vinietas)}
  <div class="alcance">
    ${pa.incluye.length ? `<div><h4>Incluye</h4>${lista(pa.incluye)}</div>` : ''}
    ${pa.noIncluye.length ? `<div><h4>No incluye</h4>${lista(pa.noIncluye)}</div>` : ''}
  </div>
  <p class="precio">${moneda(pa.precio, p.moneda)}</p>
</section>`,
    )
    .join('');
}

const ESTILOS = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; border-radius: 0; }
body { margin: 0; font-family: 'Inter', sans-serif; font-size: 10pt; color: #111110; background: #F1EDE4; }
h1, h2, h3 { font-family: 'Cormorant Garamond', serif; font-weight: 500; margin: 0; }
.banda { background: #111110; color: #F1EDE4; padding: 18mm 18mm 12mm; }
.banda .marca { font-family: 'Cormorant Garamond', serif; font-size: 13pt; letter-spacing: 0.3em; text-transform: uppercase; color: #82866F; }
.banda h1 { font-size: 26pt; margin-top: 6mm; }
.banda .numero { margin-top: 2mm; font-size: 9pt; letter-spacing: 0.1em; }
.datos { display: grid; grid-template-columns: 1fr 1fr; gap: 2mm 8mm; padding: 8mm 18mm; border-bottom: 1px solid #82866F; }
.datos dt { font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.08em; color: #82866F; }
.datos dd { margin: 0 0 2mm; }
main { padding: 6mm 18mm 18mm; }
h2 { font-size: 16pt; margin: 6mm 0 3mm; border-bottom: 1px solid #111110; padding-bottom: 1mm; }
.bloque { break-inside: avoid; margin-bottom: 5mm; }
h3 { font-size: 13pt; margin-bottom: 2mm; }
h4 { font-size: 8pt; text-transform: uppercase; letter-spacing: 0.08em; margin: 2mm 0 1mm; color: #82866F; }
table { width: 100%; border-collapse: collapse; }
td { padding: 1.5mm 0; border-bottom: 1px solid rgba(17,17,16,0.15); vertical-align: top; }
tfoot td { border-bottom: 1px solid #111110; font-weight: 600; }
.num { text-align: right; white-space: nowrap; padding-left: 4mm; }
.nota { display: block; font-size: 8pt; color: #82866F; }
ul { margin: 1mm 0; padding-left: 4mm; }
.alcance { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm; }
.precio { text-align: right; font-weight: 600; margin: 2mm 0 0; }
.cierre td { border-bottom: 1px solid rgba(17,17,16,0.15); }
.cierre .total td { font-family: 'Cormorant Garamond', serif; font-size: 16pt; border-top: 1px solid #111110; border-bottom: none; padding-top: 3mm; }
.clausula { break-inside: avoid; margin-bottom: 3mm; }
.clausula p { margin: 1mm 0 0; white-space: pre-line; }
.firma { margin-top: 14mm; width: 70mm; border-top: 1px solid #111110; padding-top: 2mm; }
`;

/** Plantilla *Oscura* (MVP §16.5): la que usa el PDF por defecto. */
export function plantillaOscura(p: PresupuestoParaPdf): string {
  const r = p.renglones;
  const renglones = [
    ['Subtotal', r.subtotal],
    r.imprevistos
      ? [
          `Imprevistos (${porcentaje(r.imprevistos.porcentaje)})`,
          r.imprevistos.monto,
        ]
      : null,
    r.iva ? [`IVA (${porcentaje(r.iva.porcentaje)})`, r.iva.monto] : null,
  ].filter((x): x is string[] => x !== null);

  return `<!doctype html>
<html lang="es-AR">
<head>
<meta charset="utf-8">
<title>${escapar(p.numero)} v${p.version}</title>
<style>${cssFuentes()}${ESTILOS}</style>
</head>
<body>
<header class="banda">
  <div class="marca">Innovarq</div>
  <h1>${escapar(p.objeto)}</h1>
  <div class="numero">Presupuesto ${escapar(p.numero)} v${p.version}</div>
</header>
<dl class="datos">
  <div><dt>Cliente</dt><dd>${escapar(p.cliente)}</dd></div>
  <div><dt>Dirección de la obra</dt><dd>${escapar(p.direccion)}</dd></div>
  <div><dt>Fecha</dt><dd>${fecha(p.emitidoEn)}</dd></div>
  <div><dt>Válido hasta</dt><dd>${fecha(p.venceEn)}</dd></div>
</dl>
<main>
  <h2>${p.tipo === 'OBRA' ? 'Trabajos' : 'Partidas'}</h2>
  ${p.tipo === 'OBRA' ? cuerpoObra(p) : cuerpoEncargo(p)}
  <table class="cierre">
    ${renglones
      .map(
        ([t, m]) =>
          `<tr><td>${t}</td><td class="num">${moneda(m, p.moneda)}</td></tr>`,
      )
      .join('')}
    <tr class="total"><td>Total</td><td class="num">${moneda(r.total, p.moneda)}</td></tr>
  </table>
  ${
    p.cuotas.length
      ? `<h2>Plan de pagos</h2><table>${p.cuotas
          .map(
            (c) =>
              `<tr><td>Cuota ${c.numero} · ${escapar(c.disparador)}</td><td class="num">${moneda(c.monto, p.moneda)}</td></tr>`,
          )
          .join('')}</table>`
      : ''
  }
  ${
    p.clausulas.length
      ? `<h2>Condiciones</h2>${p.clausulas
          .map(
            (c) =>
              `<div class="clausula"><h3>${escapar(c.titulo)}</h3><p>${escapar(c.texto)}</p></div>`,
          )
          .join('')}`
      : ''
  }
  <div class="firma">${escapar(p.firma)}</div>
</main>
</body>
</html>`;
}
