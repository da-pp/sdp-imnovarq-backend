import {
  cssFuentes,
  dia,
  ESTILOS,
  escapar,
  fechaLarga,
  IMAGEN_EMBEBIDA,
  imgLogo,
  moneda,
} from './oscura.js';

/**
 * Constancia de devolución del saldo de una obra cancelada (spec 005, T036;
 * N-017): no fiscal, en la moneda del saldo. Monto como texto decimal exacto.
 */
export type DevolucionParaPdf = {
  numero: string;
  emitidoEn: Date;
  cliente: string;
  obra: string;
  monto: string;
  moneda: 'ARS' | 'USD';
  medio: 'TRANSFERENCIA' | 'EFECTIVO';
  fecha: Date;
  firma: string;
  firmaImagen?: string;
};

const MEDIOS = { TRANSFERENCIA: 'Transferencia', EFECTIVO: 'Efectivo' };

const ESTILOS_CONSTANCIA = `
.recibo { width: 100%; border-collapse: collapse; margin-top: 4mm; }
.recibo td { padding: 2mm 0; border-bottom: 1px solid rgba(241,237,228,0.15); vertical-align: top; }
.recibo td:first-child { width: 45mm; color: #82866f; font-size: 8.5pt; letter-spacing: 0.08em; text-transform: uppercase; }
.leyenda { margin-top: 6mm; font-size: 8.5pt; color: rgba(241,237,228,0.7); }
`;

/** Con la plantilla *Oscura*, como el recibo. */
export function plantillaDevolucion(d: DevolucionParaPdf): string {
  const numero = escapar(d.numero);
  const filas: [string, string][] = [
    ['Devuelto a', escapar(d.cliente)],
    ['Obra', escapar(d.obra)],
    ['Concepto', 'Saldo a favor por cancelación de la obra'],
    ['Medio', MEDIOS[d.medio]],
    ['Fecha', dia(d.fecha)],
  ];
  return `<!doctype html>
<html lang="es-AR">
<head>
<meta charset="utf-8">
<title>Constancia de devolución ${numero}</title>
<style>${cssFuentes()}${ESTILOS}${ESTILOS_CONSTANCIA}</style>
</head>
<body>
<div class="pie"><span>Constancia ${numero}</span>${imgLogo('logo-pie')}</div>
<table class="pagina">
<thead><tr><td></td></tr></thead>
<tfoot><tr><td></td></tr></tfoot>
<tbody><tr><td>
  <header class="encabezado">
    <h1>DEVOLUCIÓN.</h1>
    ${imgLogo('logo-encabezado')}
  </header>
  <div class="datos">
    <div>${fechaLarga(d.emitidoEn)}</div>
    <div class="numero">Constancia ${numero}</div>
  </div>
  <table class="recibo">
    ${filas.map(([t, v]) => `<tr><td>${t}</td><td>${v}</td></tr>`).join('')}
  </table>
  <table class="cierre">
    <tr class="total"><td>Total devuelto</td><td class="num">${moneda(d.monto, d.moneda)}</td></tr>
  </table>
  <p class="leyenda">Comprobante interno, no válido como factura.</p>
  ${
    d.firmaImagen && IMAGEN_EMBEBIDA.test(d.firmaImagen)
      ? `<img class="firma-imagen" src="${d.firmaImagen}" alt="">`
      : ''
  }
  <div class="firma">${escapar(d.firma)}</div>
</td></tr></tbody>
</table>
</body>
</html>`;
}
