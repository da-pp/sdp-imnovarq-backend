// Spec 007, CA-5.3: metadatos de una foto de evidencia que manda la web por
// tus. La ubicación es dato personal: nunca va a logs (plan, riesgos).
import type { MetadatosSubida } from '../../archivos/registro.js';

export type OrigenMetadato = 'EXIF' | 'DISPOSITIVO' | 'SERVIDOR';

export type MetadatosFoto = {
  tomadaEn: Date | null;
  origenFecha: OrigenMetadato;
  latitud: string | null;
  longitud: string | null;
  precisionM: number | null;
  origenUbicacion: OrigenMetadato | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const esUuid = (v: string | null | undefined): v is string =>
  !!v && UUID.test(v);

const numero = (v: string | null | undefined, min: number, max: number) => {
  if (v === null || v === undefined || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

const origen = (v: string | null | undefined, ...validos: OrigenMetadato[]) =>
  validos.find((o) => o === v) ?? null;

/**
 * Lo que no se puede interpretar se descarta (no rechaza la foto): sin fecha
 * válida, cuenta la de recepción (SERVIDOR); sin las dos coordenadas, no hay
 * ubicación. Las fechas futuras se descartan.
 */
export function leerMetadatos(m: MetadatosSubida, ahora: Date): MetadatosFoto {
  const fecha = m.tomadaEn ? new Date(m.tomadaEn) : null;
  const origenFecha = origen(m.origenFecha, 'EXIF', 'DISPOSITIVO');
  const fechaValida =
    fecha && !Number.isNaN(fecha.getTime()) && fecha <= ahora && origenFecha;
  const lat = numero(m.latitud, -90, 90);
  const lon = numero(m.longitud, -180, 180);
  const conUbicacion = lat !== null && lon !== null;
  const precision = numero(m.precisionM, 0, 100_000);
  return {
    tomadaEn: fechaValida ? fecha : null,
    origenFecha: fechaValida ? origenFecha : 'SERVIDOR',
    latitud: conUbicacion ? lat.toFixed(6) : null,
    longitud: conUbicacion ? lon.toFixed(6) : null,
    precisionM:
      conUbicacion && precision !== null ? Math.round(precision) : null,
    origenUbicacion: conUbicacion
      ? (origen(m.origenUbicacion, 'EXIF', 'DISPOSITIVO') ?? 'DISPOSITIVO')
      : null,
  };
}
