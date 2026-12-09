import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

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
  /** Firma digitalizada (MVP §16.5) como data URI PNG o JPG; sin ella, solo el nombre. */
  firmaImagen?: string;
  /** Solo en la constancia de aceptación (CA-15.3). */
  aceptacion?: {
    fecha: Date;
    ip: string;
    userAgent: string;
    /** Encargo: títulos de las partidas aceptadas. */
    partidas: string[];
  };
};

export const escapar = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

/** Solo imágenes embebidas: el PDF se genera sin red y no admite otro atributo. */
export const IMAGEN_EMBEBIDA =
  /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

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

export const moneda = (monto: string, m: 'ARS' | 'USD') =>
  `${m === 'USD' ? 'US$' : '$'} ${montoATexto(monto)}`;

/** "12.500" → "12,5". */
const cantidadATexto = (c: string) => {
  const [entero, fraccion = ''] = c.split('.');
  const f = fraccion.replace(/0+$/, '');
  return conMiles(entero) + (f ? `,${f}` : '');
};

const porcentaje = (p: string) => `${cantidadATexto(p)} %`;

export const fecha = (d: Date) =>
  new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);

/**
 * Un día calendario de una columna DATE (medianoche UTC): se muestra tal cual;
 * con la zona de Buenos Aires saldría el día anterior.
 */
export const dia = (d: Date) =>
  new Intl.DateTimeFormat('es-AR', {
    timeZone: 'UTC',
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
export const cssFuentes = () =>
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

/** "Martes, 8 de diciembre 2026", como el PDF actual del estudio (MVP §16.5). */
export const fechaLarga = (d: Date) => {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  const dia = partes.weekday.charAt(0).toUpperCase() + partes.weekday.slice(1);
  return `${dia}, ${partes.day} de ${partes.month} ${partes.year}`;
};

// Logo blanco del estudio (el del sitio), embebido.
let logo: string | null = null;
const logoBlanco = () =>
  (logo ??= readFileSync(
    join(import.meta.dirname, '../recursos/logo-blanco.webp'),
  ).toString('base64'));
export const imgLogo = (clase: string) =>
  `<img class="logo ${clase}" src="data:image/webp;base64,${logoBlanco()}" alt="Innovarq">`;

const lista = (items: string[]) =>
  items.length
    ? `<ul>${items.map((i) => `<li>${escapar(i)}</li>`).join('')}</ul>`
    : '';

function cuerpoObra(p: PresupuestoParaPdf) {
  return p.ambientes
    .map(
      (a) => `<section class="bloque">
  <h3>${escapar(a.nombre)}</h3>
  <table class="items">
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
    <tr class="subtotal"><td>Subtotal ${escapar(a.nombre)}</td><td class="num">${moneda(a.subtotal, p.moneda)}</td></tr>
  </table>
</section>`,
    )
    .join('');
}

function cuerpoEncargo(p: PresupuestoParaPdf) {
  return p.partidas
    .map(
      (pa) => `<section class="bloque">
  <h3><strong>${pa.numero}.</strong> <strong>${escapar(pa.titulo)}</strong></h3>
  ${lista(pa.vinietas)}
  <div class="alcance">
    ${pa.incluye.length ? `<div><h4>Incluye</h4>${lista(pa.incluye)}</div>` : ''}
    ${pa.noIncluye.length ? `<div><h4>No incluye</h4>${lista(pa.noIncluye)}</div>` : ''}
  </div>
  <table class="items"><tr class="subtotal"><td>Subtotal partida ${pa.numero}</td><td class="num">${moneda(pa.precio, p.moneda)}</td></tr></table>
</section>`,
    )
    .join('');
}

// Fondo gris oscuro y texto claro en toda la hoja (MVP §16.5), con la paleta
// de la marca. Márgenes de página en cero para que el fondo llegue al borde:
// los espacios de arriba y abajo de cada hoja los dan el thead y el tfoot de
// .pagina, que Chromium repite en cada página (debajo queda el pie fijo).
export const ESTILOS = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; border-radius: 0; }
html, body { margin: 0; background: #2a2a28; color: #f1ede4; font-family: 'Inter', sans-serif; font-size: 10pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
h1, h2, h3 { font-family: 'Cormorant Garamond', serif; font-weight: 500; margin: 0; }
table.pagina { width: 100%; border-collapse: collapse; }
table.pagina > thead td { height: 14mm; }
table.pagina > tfoot td { height: 24mm; }
table.pagina > tbody > tr > td { padding: 0 18mm; }
.encabezado { display: flex; justify-content: space-between; align-items: flex-start; }
.encabezado h1 { font-size: 34pt; letter-spacing: 0.04em; }
.logo-encabezado { width: 46mm; }
.objeto { font-family: 'Cormorant Garamond', serif; font-size: 18pt; margin: 4mm 0 1mm; }
.datos { margin: 0 0 6mm; padding-bottom: 4mm; border-bottom: 1px solid #82866f; color: rgba(241,237,228,0.8); line-height: 1.6; }
.datos .numero { color: #82866f; letter-spacing: 0.08em; font-size: 8.5pt; text-transform: uppercase; }
h2 { font-size: 16pt; margin: 6mm 0 3mm; padding-bottom: 1mm; border-bottom: 1px solid rgba(241,237,228,0.5); }
.bloque { break-inside: avoid; margin-bottom: 5mm; }
h3 { font-size: 13pt; margin-bottom: 2mm; }
h3 strong { font-weight: 600; }
h4 { font-size: 8pt; text-transform: uppercase; letter-spacing: 0.08em; margin: 2mm 0 1mm; color: #82866f; }
table.items, table.cierre { width: 100%; border-collapse: collapse; }
table.items td, table.cierre td { padding: 1.5mm 0; border-bottom: 1px solid rgba(241,237,228,0.15); vertical-align: top; }
.num { text-align: right; white-space: nowrap; padding-left: 4mm; }
.nota { display: block; font-size: 8pt; color: #a0a48c; }
ul { margin: 1mm 0; padding-left: 4mm; }
.alcance { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm; }
tr.subtotal td { font-weight: 600; color: #f1ede4; border-top: 1px solid #82866f; border-bottom: none; }
table.cierre { margin-top: 4mm; break-inside: avoid; }
tr.total { background: #82866f; }
tr.total td { color: #f1ede4; font-family: 'Cormorant Garamond', serif; font-size: 17pt; padding: 2.5mm 3mm; border: none; }
.clausula { break-inside: avoid; margin-bottom: 3mm; }
.clausula p { margin: 1mm 0 0; white-space: pre-line; color: rgba(241,237,228,0.85); }
.firma-imagen { display: block; margin-top: 10mm; max-width: 60mm; max-height: 25mm; }
.firma-imagen + .firma { margin-top: 2mm; }
.firma { margin-top: 14mm; width: 70mm; border-top: 1px solid #f1ede4; padding-top: 2mm; break-inside: avoid; }
.pie { position: fixed; bottom: 7mm; left: 18mm; right: 18mm; display: flex; justify-content: space-between; align-items: center; border-top: 1px solid rgba(241,237,228,0.25); padding-top: 3mm; font-size: 7.5pt; color: rgba(241,237,228,0.6); }
.pie .logo { width: 24mm; }
`;

/** Plantilla *Oscura* (MVP §16.5): replica el formato actual del estudio. */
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
  const numero = `${escapar(p.numero)} v${p.version}`;

  return `<!doctype html>
<html lang="es-AR">
<head>
<meta charset="utf-8">
<title>${numero}</title>
<style>${cssFuentes()}${ESTILOS}</style>
</head>
<body>
<div class="pie"><span>Presupuesto ${numero}</span>${imgLogo('logo-pie')}</div>
<table class="pagina">
<thead><tr><td></td></tr></thead>
<tfoot><tr><td></td></tr></tfoot>
<tbody><tr><td>
  <header class="encabezado">
    <h1>PRESUPUESTO.</h1>
    ${imgLogo('logo-encabezado')}
  </header>
  <p class="objeto">${escapar(p.objeto)}</p>
  <div class="datos">
    <div>${escapar(p.cliente)} · ${escapar(p.direccion)}</div>
    <div>${fechaLarga(p.emitidoEn)} · Válido hasta el ${fecha(p.venceEn)}</div>
    <div class="numero">Presupuesto ${numero}</div>
  </div>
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
      ? `<h2>Plan de pagos</h2><table class="items">${p.cuotas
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
  ${
    p.firmaImagen && IMAGEN_EMBEBIDA.test(p.firmaImagen)
      ? `<img class="firma-imagen" src="${p.firmaImagen}" alt="">`
      : ''
  }
  <div class="firma">${escapar(p.firma)}</div>
  ${
    p.aceptacion
      ? `<h2>Constancia de aceptación</h2><div class="clausula"><p>Aceptado el ${escapar(fechaLarga(p.aceptacion.fecha))} desde la IP ${escapar(p.aceptacion.ip)} (${escapar(p.aceptacion.userAgent)}).</p>${
          p.aceptacion.partidas.length
            ? `<p>Partidas aceptadas: ${p.aceptacion.partidas.map(escapar).join(', ')}.</p>`
            : ''
        }</div>`
      : ''
  }
</td></tr></tbody>
</table>
</body>
</html>`;
}
