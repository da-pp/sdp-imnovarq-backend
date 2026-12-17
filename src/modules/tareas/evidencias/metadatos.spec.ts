// Spec 007, CA-5.3: lectura de los metadatos de la foto.
import { leerMetadatos } from './metadatos.js';

const ahora = new Date('2026-12-16T15:00:00Z');

describe('Metadatos de la foto (CA-5.3)', () => {
  it('fecha y ubicación del EXIF', () => {
    expect(
      leerMetadatos(
        {
          tomadaEn: '2026-12-16T12:00:00Z',
          origenFecha: 'EXIF',
          latitud: '-34.6037',
          longitud: '-58.3816',
          precisionM: '12.4',
          origenUbicacion: 'EXIF',
        },
        ahora,
      ),
    ).toEqual({
      tomadaEn: new Date('2026-12-16T12:00:00Z'),
      origenFecha: 'EXIF',
      latitud: '-34.603700',
      longitud: '-58.381600',
      precisionM: 12,
      origenUbicacion: 'EXIF',
    });
  });

  it('sin metadatos: fecha del servidor y sin ubicación', () => {
    expect(leerMetadatos({}, ahora)).toEqual({
      tomadaEn: null,
      origenFecha: 'SERVIDOR',
      latitud: null,
      longitud: null,
      precisionM: null,
      origenUbicacion: null,
    });
  });

  it('descarta fechas futuras, origen inválido y coordenadas fuera de rango', () => {
    const m = leerMetadatos(
      {
        tomadaEn: '2027-01-01T00:00:00Z',
        origenFecha: 'EXIF',
        latitud: '95',
        longitud: '-58',
      },
      ahora,
    );
    expect(m.origenFecha).toBe('SERVIDOR');
    expect(m.latitud).toBeNull();
    expect(m.origenUbicacion).toBeNull();
    expect(
      leerMetadatos(
        { tomadaEn: '2026-12-16T12:00:00Z', origenFecha: 'SERVIDOR' },
        ahora,
      ).tomadaEn,
    ).toBeNull();
  });

  it('ubicación del dispositivo por defecto si no dice el origen', () => {
    expect(
      leerMetadatos({ latitud: '-34.6', longitud: '-58.4' }, ahora)
        .origenUbicacion,
    ).toBe('DISPOSITIVO');
  });
});
