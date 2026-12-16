// Spec 008 CA-6.5: recordatorio al cliente a los N días corridos sin respuesta
// desde que la versión quedó publicada o lista para aprobar. Puro.

export type VersionParaRecordar = {
  publicadaEn: Date | null;
  listaParaAprobarEn: Date | null;
  respuestaClienteEn: Date | null;
  recordatorioEnviadoEn: Date | null;
};

const DIA = 24 * 60 * 60 * 1000;

/** Momento desde el que se cuenta: lo último entre publicada y lista para aprobar. */
export function referencia(v: VersionParaRecordar): Date | null {
  const fechas = [v.publicadaEn, v.listaParaAprobarEn].filter(
    (f): f is Date => f !== null,
  );
  return fechas.length
    ? new Date(Math.max(...fechas.map((f) => f.getTime())))
    : null;
}

/** Corresponde recordar: una sola vez, sin respuesta del cliente desde la referencia. */
export function debeRecordar(
  v: VersionParaRecordar,
  ahora: Date,
  dias: number,
): boolean {
  const ref = referencia(v);
  if (!ref || v.recordatorioEnviadoEn) return false;
  if (v.respuestaClienteEn && v.respuestaClienteEn >= ref) return false;
  return ahora.getTime() - ref.getTime() >= dias * DIA;
}
