import {
  cssFuentes,
  ESTILOS,
  escapar,
  fecha,
  fechaLarga,
  IMAGEN_EMBEBIDA,
  imgLogo,
  moneda,
} from './oscura.js';

/**
 * Recibo interno de un pago validado (spec 004, RF-5): no fiscal (CA-5.2),
 * en la moneda del pago, sin conversión (CA-10.1). Montos como texto
 * decimal exacto ("1250000.50").
 */
export type ReciboParaPdf = {
  numero: string;
  emitidoEn: Date;
  cliente: string;
  /** Objeto y dirección de la obra o del encargo. */
  obra: string;
  concepto: string;
  monto: string;
  moneda: 'ARS' | 'USD';
  medio: 'TRANSFERENCIA' | 'EFECTIVO';
  fechaAcreditacion: Date;
  firma: string;
  /** Firma digitalizada como data URI PNG o JPG; sin ella, solo el nombre. */
  firmaImagen?: string;
  /** Número del recibo anulado al que reemplaza (CA-5.4). */
  reemplazaA?: string;
};

const MEDIOS = { TRANSFERENCIA: 'Transferencia', EFECTIVO: 'Efectivo' };

const ESTILOS_RECIBO = `
.recibo { width: 100%; border-collapse: collapse; margin-top: 4mm; }
.recibo td { padding: 2mm 0; border-bottom: 1px solid rgba(241,237,228,0.15); vertical-align: top; }
.recibo td:first-child { width: 45mm; color: #82866f; font-size: 8.5pt; letter-spacing: 0.08em; text-transform: uppercase; }
.leyenda { margin-top: 6mm; font-size: 8.5pt; color: rgba(241,237,228,0.7); }
`;

/** Recibo con la plantilla *Oscura* (MVP §16.5, spec 004 CA-5.1). */
export function plantillaRecibo(r: ReciboParaPdf): string {
  const numero = escapar(r.numero);
  const filas: [string, string][] = [
    ['Recibí de', escapar(r.cliente)],
    ['Obra', escapar(r.obra)],
    ['Concepto', escapar(r.concepto)],
    ['Medio de pago', MEDIOS[r.medio]],
    ['Acreditado el', fecha(r.fechaAcreditacion)],
  ];
  return `<!doctype html>
<html lang="es-AR">
<head>
<meta charset="utf-8">
<title>Recibo ${numero}</title>
<style>${cssFuentes()}${ESTILOS}${ESTILOS_RECIBO}</style>
</head>
<body>
<div class="pie"><span>Recibo ${numero}</span>${imgLogo('logo-pie')}</div>
<table class="pagina">
<thead><tr><td></td></tr></thead>
<tfoot><tr><td></td></tr></tfoot>
<tbody><tr><td>
  <header class="encabezado">
    <h1>RECIBO.</h1>
    ${imgLogo('logo-encabezado')}
  </header>
  <div class="datos">
    <div>${fechaLarga(r.emitidoEn)}</div>
    <div class="numero">Recibo ${numero}</div>
  </div>
  <table class="recibo">
    ${filas.map(([t, v]) => `<tr><td>${t}</td><td>${v}</td></tr>`).join('')}
  </table>
  <table class="cierre">
    <tr class="total"><td>Total recibido</td><td class="num">${moneda(r.monto, r.moneda)}</td></tr>
  </table>
  ${r.reemplazaA ? `<p class="leyenda">Reemplaza al recibo ${escapar(r.reemplazaA)}, anulado.</p>` : ''}
  <p class="leyenda">Comprobante interno, no válido como factura.</p>
  ${
    r.firmaImagen && IMAGEN_EMBEBIDA.test(r.firmaImagen)
      ? `<img class="firma-imagen" src="${r.firmaImagen}" alt="">`
      : ''
  }
  <div class="firma">${escapar(r.firma)}</div>
</td></tr></tbody>
</table>
</body>
</html>`;
}
