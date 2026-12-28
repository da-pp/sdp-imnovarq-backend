import { validarEntorno } from './entorno.js';

const SECRETO = 'x'.repeat(32);

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/innovarq',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: SECRETO,
};

const produccion = {
  ...base,
  NODE_ENV: 'production',
  RESEND_API_KEY: 're_123',
  EMAIL_REMITENTE: 'Innovarq <no-responder@studioinnovarq.com>',
  GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com',
  WEB_URL: 'https://app.studioinnovarq.com',
  CIFRADO_CLAVE: 'c'.repeat(32),
  TRUST_PROXY: '1',
  ALMACENAMIENTO_DIR: '/srv/innovarq/archivos',
};

describe('validarEntorno', () => {
  it('aplica valores por defecto en desarrollo', () => {
    const cfg = validarEntorno(base);
    expect(cfg.NODE_ENV).toBe('development');
    expect(cfg.PORT).toBe(3001);
    expect(cfg.JWT_ACCESS_TTL_MIN).toBe(15);
    expect(cfg.JWT_REFRESH_TTL_DIAS).toBe(30);
    expect(cfg.WEB_URL).toBe('http://localhost:3000');
  });

  it('ORIGENES_WEB: WEB_URL siempre, más los orígenes extra de desarrollo', () => {
    expect(validarEntorno(base).ORIGENES_WEB).toEqual([
      'http://localhost:3000',
    ]);
    const cfg = validarEntorno({
      ...base,
      CORS_ORIGENES_EXTRA:
        ' http://127.0.0.1:3000 , http://192.168.1.76:3000/ ',
    });
    expect(cfg.ORIGENES_WEB).toEqual([
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://192.168.1.76:3000',
    ]);
  });

  it('CORS_ORIGENES_EXTRA rechaza lo que no es un origen', () => {
    expect(() =>
      validarEntorno({ ...base, CORS_ORIGENES_EXTRA: 'no-es-url' }),
    ).toThrow(/CORS_ORIGENES_EXTRA/);
  });

  // T040 (H18): nunca el origen "null" ni otro esquema que http/https.
  it.each([
    'localhost:3000',
    'file:///tmp',
    'ftp://192.168.1.76',
    'javascript:alert(1)',
    'data:text/html,x',
    'http://127.0.0.1:3000,localhost:3000',
  ])('CORS_ORIGENES_EXTRA rechaza %s', (valor) => {
    expect(() =>
      validarEntorno({ ...base, CORS_ORIGENES_EXTRA: valor }),
    ).toThrow(/CORS_ORIGENES_EXTRA/);
  });

  it('CORS_ORIGENES_EXTRA acepta https y normaliza al origen', () => {
    expect(
      validarEntorno({
        ...base,
        CORS_ORIGENES_EXTRA: 'https://pruebas.local:8443/ruta?x=1',
      }).ORIGENES_WEB,
    ).toEqual(['http://localhost:3000', 'https://pruebas.local:8443']);
  });

  it('CORS_ORIGENES_EXTRA no se admite en producción', () => {
    expect(() =>
      validarEntorno({
        ...produccion,
        CORS_ORIGENES_EXTRA: 'http://192.168.1.76:3000',
      }),
    ).toThrow(/CORS_ORIGENES_EXTRA/);
  });

  it('convierte los números que llegan como texto', () => {
    const cfg = validarEntorno({
      ...base,
      PORT: '4000',
      JWT_ACCESS_TTL_MIN: '10',
    });
    expect(cfg.PORT).toBe(4000);
    expect(cfg.JWT_ACCESS_TTL_MIN).toBe(10);
  });

  it.each(['DATABASE_URL', 'REDIS_URL', 'JWT_ACCESS_SECRET'])(
    'falla al arrancar si falta %s',
    (clave) => {
      const env: Record<string, string> = { ...base };
      delete env[clave];
      expect(() => validarEntorno(env)).toThrow(clave);
    },
  );

  it('trata las variables vacías como ausentes', () => {
    const cfg = validarEntorno({
      ...base,
      RESEND_API_KEY: '',
      GOOGLE_CLIENT_ID: '  ',
    });
    expect(cfg.RESEND_API_KEY).toBeUndefined();
    expect(cfg.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(() => validarEntorno({ ...base, DATABASE_URL: '' })).toThrow(
      'DATABASE_URL: falta',
    );
  });

  it('rechaza una URL de base que no es PostgreSQL', () => {
    expect(() =>
      validarEntorno({ ...base, DATABASE_URL: 'mysql://u@h/db' }),
    ).toThrow('DATABASE_URL');
  });

  it('exige un secreto JWT de al menos 32 caracteres', () => {
    expect(() =>
      validarEntorno({ ...base, JWT_ACCESS_SECRET: 'corto' }),
    ).toThrow('JWT_ACCESS_SECRET: debe tener al menos 32 caracteres');
  });

  it('parámetros del cronograma con valores por defecto y rango (006)', () => {
    const e = validarEntorno(base);
    expect(e.CRONOGRAMA_DIAS_POR_VENCER).toBe(2);
    expect(e.CRONOGRAMA_HORA_ALERTAS).toBe(7);
    expect(() =>
      validarEntorno({ ...base, CRONOGRAMA_HORA_ALERTAS: 24 }),
    ).toThrow(/CRONOGRAMA_HORA_ALERTAS/);
  });

  it('parámetros de tareas con valores por defecto y rango (007)', () => {
    const e = validarEntorno(base);
    expect(e.TAREAS_HORAS_RECORDATORIO).toBe(24);
    expect(e.TAREAS_FOTOS_POR_ENTREGA).toBe(20);
    expect(e.TAREAS_FOTO_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(() =>
      validarEntorno({ ...base, TAREAS_HORAS_RECORDATORIO: 0 }),
    ).toThrow(/TAREAS_HORAS_RECORDATORIO/);
  });

  it('parámetros del diseño con valores por defecto y rango (008)', () => {
    const e = validarEntorno(base);
    expect(e.DISENO_IMAGEN_MAX_BYTES).toBe(25 * 1024 * 1024);
    expect(e.DISENO_MODELO_MAX_BYTES).toBe(200 * 1024 * 1024);
    expect(e.DISENO_ARCHIVOS_POR_VERSION).toBe(30);
    expect(e.DISENO_DIAS_RECORDATORIO).toBe(3);
    expect(() =>
      validarEntorno({ ...base, DISENO_DIAS_RECORDATORIO: 0 }),
    ).toThrow(/DISENO_DIAS_RECORDATORIO/);
  });

  it('parámetros de materiales con valores por defecto y rango (009)', () => {
    const e = validarEntorno(base);
    expect(e.MATERIALES_ARCHIVO_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(e.MATERIALES_FOTOS_POR_RECEPCION).toBe(10);
    expect(() =>
      validarEntorno({ ...base, MATERIALES_FOTOS_POR_RECEPCION: 0 }),
    ).toThrow(/MATERIALES_FOTOS_POR_RECEPCION/);
  });

  it('parámetros de legajos con valores por defecto y rango (010)', () => {
    const e = validarEntorno(base);
    expect(e.LEGAJOS_ARCHIVO_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(e.LEGAJOS_DIAS_AVISO).toEqual([30, 15]);
    expect(
      validarEntorno({ ...base, LEGAJOS_DIAS_AVISO: ' 7, 45 ,15,7' })
        .LEGAJOS_DIAS_AVISO,
    ).toEqual([45, 15, 7]);
    expect(() =>
      validarEntorno({ ...base, LEGAJOS_DIAS_AVISO: '30,cero' }),
    ).toThrow(/LEGAJOS_DIAS_AVISO/);
    expect(() => validarEntorno({ ...base, LEGAJOS_DIAS_AVISO: '0' })).toThrow(
      /LEGAJOS_DIAS_AVISO/,
    );
    expect(() =>
      validarEntorno({ ...base, LEGAJOS_ARCHIVO_MAX_BYTES: 10 }),
    ).toThrow(/LEGAJOS_ARCHIVO_MAX_BYTES/);
  });

  it('tamaño máximo de archivos de caja chica con valor por defecto y rango (011)', () => {
    expect(validarEntorno(base).CAJA_CHICA_ARCHIVO_MAX_BYTES).toBe(
      10 * 1024 * 1024,
    );
    expect(
      validarEntorno({ ...base, CAJA_CHICA_ARCHIVO_MAX_BYTES: '2000000' })
        .CAJA_CHICA_ARCHIVO_MAX_BYTES,
    ).toBe(2_000_000);
    expect(() =>
      validarEntorno({ ...base, CAJA_CHICA_ARCHIVO_MAX_BYTES: 10 }),
    ).toThrow(/CAJA_CHICA_ARCHIVO_MAX_BYTES/);
  });

  it('parámetros de gastos del cliente con valores por defecto y rango (012, N-054)', () => {
    const e = validarEntorno(base);
    expect(e.GASTOS_CLIENTE_UMBRAL_ARS).toBe('100000');
    expect(e.GASTOS_CLIENTE_UMBRAL_USD).toBe('100');
    expect(e.GASTOS_CLIENTE_REPOSICION_PCT).toBe(20);
    expect(e.GASTOS_CLIENTE_ARCHIVO_MAX_BYTES).toBe(10 * 1024 * 1024);
    const otro = validarEntorno({
      ...base,
      GASTOS_CLIENTE_UMBRAL_ARS: '250000.50',
      GASTOS_CLIENTE_UMBRAL_USD: '80',
      GASTOS_CLIENTE_REPOSICION_PCT: '30',
    });
    expect(otro.GASTOS_CLIENTE_UMBRAL_ARS).toBe('250000.50');
    expect(otro.GASTOS_CLIENTE_UMBRAL_USD).toBe('80');
    expect(otro.GASTOS_CLIENTE_REPOSICION_PCT).toBe(30);
    for (const malo of ['0', '0.00', '-5', '1,5', '10.123', 'mil']) {
      expect(() =>
        validarEntorno({ ...base, GASTOS_CLIENTE_UMBRAL_ARS: malo }),
      ).toThrow(/GASTOS_CLIENTE_UMBRAL_ARS/);
    }
    expect(() =>
      validarEntorno({ ...base, GASTOS_CLIENTE_REPOSICION_PCT: '0' }),
    ).toThrow(/GASTOS_CLIENTE_REPOSICION_PCT/);
    expect(() =>
      validarEntorno({ ...base, GASTOS_CLIENTE_ARCHIVO_MAX_BYTES: 10 }),
    ).toThrow(/GASTOS_CLIENTE_ARCHIVO_MAX_BYTES/);
  });

  it('parámetros de terminaciones y catálogo con valores por defecto y rango (013, N-063)', () => {
    const e = validarEntorno(base);
    expect(e.TERMINACIONES_DIAS_RECORDATORIO).toBe(2);
    expect(e.TERMINACIONES_ARCHIVO_MAX_BYTES).toBe(10 * 1024 * 1024);
    const otro = validarEntorno({
      ...base,
      TERMINACIONES_DIAS_RECORDATORIO: '5',
      TERMINACIONES_ARCHIVO_MAX_BYTES: '2000000',
    });
    expect(otro.TERMINACIONES_DIAS_RECORDATORIO).toBe(5);
    expect(otro.TERMINACIONES_ARCHIVO_MAX_BYTES).toBe(2_000_000);
    for (const malo of ['0', '31', '1.5', 'dos']) {
      expect(() =>
        validarEntorno({ ...base, TERMINACIONES_DIAS_RECORDATORIO: malo }),
      ).toThrow(/TERMINACIONES_DIAS_RECORDATORIO/);
    }
    expect(() =>
      validarEntorno({ ...base, TERMINACIONES_ARCHIVO_MAX_BYTES: 10 }),
    ).toThrow(/TERMINACIONES_ARCHIVO_MAX_BYTES/);
  });

  it('tamaño de archivos de encargos con valor por defecto y rango (014, N-073)', () => {
    expect(validarEntorno(base).ENCARGOS_ARCHIVO_MAX_BYTES).toBe(
      25 * 1024 * 1024,
    );
    expect(
      validarEntorno({ ...base, ENCARGOS_ARCHIVO_MAX_BYTES: '5000000' })
        .ENCARGOS_ARCHIVO_MAX_BYTES,
    ).toBe(5_000_000);
    for (const malo of ['10', '1.5', 'mucho', String(200 * 1024 * 1024)]) {
      expect(() =>
        validarEntorno({ ...base, ENCARGOS_ARCHIVO_MAX_BYTES: malo }),
      ).toThrow(/ENCARGOS_ARCHIVO_MAX_BYTES/);
    }
  });

  it('tamaño de fotos de incidencias con valor por defecto y rango (015, N-083)', () => {
    expect(validarEntorno(base).INCIDENCIAS_FOTO_MAX_BYTES).toBe(
      10 * 1024 * 1024,
    );
    expect(
      validarEntorno({ ...base, INCIDENCIAS_FOTO_MAX_BYTES: '5000000' })
        .INCIDENCIAS_FOTO_MAX_BYTES,
    ).toBe(5_000_000);
    for (const malo of ['10', '1.5', 'mucho', String(60 * 1024 * 1024)]) {
      expect(() =>
        validarEntorno({ ...base, INCIDENCIAS_FOTO_MAX_BYTES: malo }),
      ).toThrow(/INCIDENCIAS_FOTO_MAX_BYTES/);
    }
  });

  it('OBRAS_SIMULAR_CONDICIONES: apagado por defecto; solo fuera de producción (005, plan §9)', () => {
    expect(validarEntorno(base).OBRAS_SIMULAR_CONDICIONES).toBe(false);
    expect(
      validarEntorno({ ...base, OBRAS_SIMULAR_CONDICIONES: 'true' })
        .OBRAS_SIMULAR_CONDICIONES,
    ).toBe(true);
    expect(() =>
      validarEntorno({ ...produccion, OBRAS_SIMULAR_CONDICIONES: 'true' }),
    ).toThrow(/OBRAS_SIMULAR_CONDICIONES/);
    expect(() =>
      validarEntorno({ ...base, OBRAS_SIMULAR_CONDICIONES: 'si' }),
    ).toThrow(/OBRAS_SIMULAR_CONDICIONES/);
  });

  it('acepta producción con Resend, remitente, Google y URL de la web', () => {
    expect(validarEntorno(produccion).NODE_ENV).toBe('production');
  });

  it.each([
    'RESEND_API_KEY',
    'EMAIL_REMITENTE',
    'GOOGLE_CLIENT_ID',
    'WEB_URL',
    'CIFRADO_CLAVE',
    'TRUST_PROXY', // T042 · R1: sin ella el límite por IP es global y la auditoría guarda la IP del proxy
    'ALMACENAMIENTO_DIR',
  ])('en producción exige %s', (clave) => {
    const env: Record<string, string> = { ...produccion };
    delete env[clave];
    expect(() => validarEntorno(env)).toThrow(clave);
  });

  it('en producción acepta TRUST_PROXY=false explícito (sin proxy delante)', () => {
    expect(
      validarEntorno({ ...produccion, TRUST_PROXY: 'false' }).TRUST_PROXY,
    ).toBe(false);
  });

  it('ALMACENAMIENTO_DIR tiene un valor por defecto fuera de producción', () => {
    expect(validarEntorno(base).ALMACENAMIENTO_DIR).toMatch(/.almacenamiento$/);
  });

  it('ALMACENAMIENTO_DIR debe ser una ruta absoluta', () => {
    expect(() =>
      validarEntorno({ ...produccion, ALMACENAMIENTO_DIR: 'relativa/dir' }),
    ).toThrow('ALMACENAMIENTO_DIR');
  });

  it('PDF (spec 003): concurrencia 2 por defecto y Chromium opcional con ruta absoluta', () => {
    const cfg = validarEntorno(base);
    expect(cfg.PDF_CONCURRENCIA).toBe(2);
    expect(cfg.CHROMIUM_RUTA).toBeUndefined();
    expect(
      validarEntorno({ ...base, PDF_CONCURRENCIA: '4' }).PDF_CONCURRENCIA,
    ).toBe(4);
    expect(() => validarEntorno({ ...base, PDF_CONCURRENCIA: '0' })).toThrow(
      'PDF_CONCURRENCIA',
    );
    expect(() =>
      validarEntorno({ ...base, CHROMIUM_RUTA: 'chromium' }),
    ).toThrow('CHROMIUM_RUTA');
    expect(
      validarEntorno({ ...base, CHROMIUM_RUTA: '/usr/bin/chromium' })
        .CHROMIUM_RUTA,
    ).toBe('/usr/bin/chromium');
  });

  it('no muestra valores secretos en el error', () => {
    try {
      validarEntorno({ ...base, JWT_ACCESS_SECRET: 'secreto-corto' });
    } catch (e) {
      expect((e as Error).message).not.toContain('secreto-corto');
    }
  });
});
