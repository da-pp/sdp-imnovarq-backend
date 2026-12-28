import { isAbsolute, join } from 'node:path';
import { z } from 'zod';

/**
 * T040 (H18): origen web http/https. Sin esto, `localhost:3000` o `file:///…`
 * pasan como URL y su origen es "null": CORS aceptaría `Origin: null` con credenciales.
 */
const origenHttp = z.string().transform((valor, ctx) => {
  let url: URL;
  try {
    url = new URL(valor);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'no es una URL' });
    return z.NEVER;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin === 'null') {
    ctx.addIssue({
      code: 'custom',
      message: 'debe ser un origen http o https',
    });
    return z.NEVER;
  }
  return url.origin;
});

const texto = z.string().trim().min(1);
const opcional = z.string().trim().min(1).optional();
/** Monto positivo con hasta dos decimales, como texto (numeric(14,2)). */
const montoPositivo = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'monto con hasta dos decimales')
  .refine((v) => /[1-9]/.test(v), 'debe ser mayor que cero');

/** Claves que solo son opcionales fuera de producción. */
const OBLIGATORIAS_EN_PRODUCCION = [
  'RESEND_API_KEY',
  'EMAIL_REMITENTE',
  'GOOGLE_CLIENT_ID',
  'WEB_URL',
  'CIFRADO_CLAVE',
  // R1 (T042): sin proxy de confianza, el límite por IP es global y la auditoría guarda la IP del proxy.
  // Si de verdad no hay proxy delante, declararlo con TRUST_PROXY=false.
  'TRUST_PROXY',
  'ALMACENAMIENTO_DIR',
] as const;

const esquema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().positive().default(3001),

    // PostgreSQL (Prisma) y Redis (BullMQ, throttling).
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),

    // Tokens: access JWT corto + refresh rotativo (docs/plan-tecnico/arquitectura.md §4).
    JWT_ACCESS_SECRET: texto.min(32, 'debe tener al menos 32 caracteres'),
    JWT_ACCESS_TTL_MIN: z.coerce.number().int().positive().default(15),
    JWT_REFRESH_TTL_DIAS: z.coerce.number().int().positive().default(30),

    // Clave para cifrar secretos en la base (TOTP). Fuera de producción se deriva de JWT_ACCESS_SECRET.
    CIFRADO_CLAVE: texto
      .min(32, 'debe tener al menos 32 caracteres')
      .optional(),

    // Email transaccional con Resend (D-012).
    RESEND_API_KEY: opcional,
    EMAIL_REMITENTE: opcional,

    // Login con Google: se verifica el id_token contra este client id (D-006).
    GOOGLE_CLIENT_ID: opcional,
    // Spec 002: OAuth de Google Calendar (código de autorización de la web).
    GOOGLE_CLIENT_SECRET: opcional,

    // Origen de la web: CORS, cookie de refresh y links en emails.
    WEB_URL: z.url().optional(),
    // Solo desarrollo: otros orígenes de la misma web (127.0.0.1, IP de la red local para probar
    // desde el celular), separados por comas. En producción la API acepta solo WEB_URL.
    CORS_ORIGENES_EXTRA: z
      .string()
      .optional()
      .transform((v) =>
        (v ?? '')
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      )
      .pipe(z.array(origenHttp)),

    // Límite de requests por IP y por minuto (T037): toda la API y las rutas de acceso.
    THROTTLE_LIMITE_GENERAL: z.coerce.number().int().positive().default(300),
    THROTTLE_LIMITE_AUTH: z.coerce.number().int().positive().default(20),
    THROTTLE_LIMITE_LINK: z.coerce.number().int().positive().default(60),
    // Proxies de confianza para leer la IP real (X-Forwarded-For): false, true, un número de saltos o IPs/subredes.
    TRUST_PROXY: texto.optional(),

    // PDF de presupuestos (spec 003, D-025): cuántos genera Chromium a la vez y,
    // si no se usa el que instala Playwright, la ruta del ejecutable.
    PDF_CONCURRENCIA: z.coerce.number().int().positive().default(2),

    // Cobros (spec 004, CA-9.3, N-010): puntos porcentuales que lo pagado puede
    // adelantarse a lo ejecutado antes de avisar a la Arquitecta. Pasa a
    // parámetros del estudio con la spec 020.
    COBROS_UMBRAL_ALERTA_PCT: z.coerce.number().min(0).max(100).default(15),
    // Obras (spec 005, plan §9): en desarrollo, da por cumplidas las condiciones
    // de inicio que dependen de specs posteriores (cronograma, tareas, diseño).
    // Prohibido en producción.
    // Obras (spec 005, N-015): garantía por defecto (CA-2.1) y plazo para el
    // checklist del cliente (CA-4.1). Pasan a parámetros del estudio con la 020.
    OBRAS_GARANTIA_MESES: z.coerce.number().int().min(0).max(120).default(12),
    OBRAS_CHECKLIST_DIAS: z.coerce.number().int().min(1).max(365).default(14),
    // Cronograma (spec 006, plan §6): días hábiles de anticipación del aviso
    // "por vencer" (CA-11.1) y hora del barrido diario de alertas en Argentina.
    // Pasan a parámetros del estudio con la spec 020.
    CRONOGRAMA_DIAS_POR_VENCER: z.coerce
      .number()
      .int()
      .min(0)
      .max(30)
      .default(2),
    CRONOGRAMA_HORA_ALERTAS: z.coerce.number().int().min(0).max(23).default(7),
    // Spec 007: horas sin respuesta antes del recordatorio (CA-3.4) y límites de
    // las fotos de una entrega (spec §6). Pasan a parámetros del estudio con la 020.
    TAREAS_HORAS_RECORDATORIO: z.coerce
      .number()
      .int()
      .min(1)
      .max(168)
      .default(24),
    TAREAS_FOTOS_POR_ENTREGA: z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(20),
    TAREAS_FOTO_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(100_000)
      .max(50 * 1024 * 1024)
      .default(10 * 1024 * 1024),
    // Spec 008: límites de los archivos del diseño (CA-1.1b) y días corridos
    // sin respuesta antes del recordatorio (CA-6.5). Pasan a la 020.
    DISENO_IMAGEN_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(100_000)
      .max(100 * 1024 * 1024)
      .default(25 * 1024 * 1024),
    DISENO_MODELO_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(100_000)
      .max(1024 * 1024 * 1024)
      .default(200 * 1024 * 1024),
    DISENO_ARCHIVOS_POR_VERSION: z.coerce
      .number()
      .int()
      .min(1)
      .max(200)
      .default(30),
    DISENO_DIAS_RECORDATORIO: z.coerce.number().int().min(1).max(30).default(3),
    // Spec 009: límites de fotos y comprobantes de materiales. Pasan a la 020.
    MATERIALES_ARCHIVO_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(100_000)
      .max(100 * 1024 * 1024)
      .default(10 * 1024 * 1024),
    MATERIALES_FOTOS_POR_RECEPCION: z.coerce
      .number()
      .int()
      .min(1)
      .max(50)
      .default(10),
    // Spec 010: tamaño de documentos, fotos y comprobantes de legajos y pagos, y días de aviso
    // antes del vencimiento de un documento (además del día). Pasan a la 020.
    LEGAJOS_ARCHIVO_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(100_000)
      .max(100 * 1024 * 1024)
      .default(10 * 1024 * 1024),
    LEGAJOS_DIAS_AVISO: z
      .string()
      .default('30,15')
      .transform((v, ctx) => {
        const dias = v.split(',').map((d) => Number(d.trim()));
        if (dias.some((d) => !Number.isInteger(d) || d < 1 || d > 365)) {
          ctx.addIssue({
            code: 'custom',
            message: 'días entre 1 y 365 separados por comas',
          });
          return z.NEVER;
        }
        return [...new Set(dias)].sort((a, b) => b - a);
      }),
    // Spec 011: tamaño de recibos y comprobantes de caja chica. Pasa a la 020.
    CAJA_CHICA_ARCHIVO_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(100_000)
      .max(100 * 1024 * 1024)
      .default(10 * 1024 * 1024),
    // Spec 012 (N-054, regla 6): umbral de aprobación previa por moneda (monto
    // exacto como texto, se compara con decimal.ts), porcentaje del último
    // depósito para el aviso de reposición y tamaño de tickets y comprobantes.
    // El umbral y el mínimo por obra van en la cuenta. Pasan a la 020.
    GASTOS_CLIENTE_UMBRAL_ARS: montoPositivo.default('100000'),
    GASTOS_CLIENTE_UMBRAL_USD: montoPositivo.default('100'),
    GASTOS_CLIENTE_REPOSICION_PCT: z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(20),
    GASTOS_CLIENTE_ARCHIVO_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(100_000)
      .max(100 * 1024 * 1024)
      .default(10 * 1024 * 1024),
    // Spec 013 (N-063): días antes de la fecha límite en que se recuerda la
    // selección al cliente (H12) y tamaño de fotos de productos y opciones,
    // comprobantes y recibos de ventas. Las usan catalogo-estudio y
    // terminaciones. Pasan a la 020.
    TERMINACIONES_DIAS_RECORDATORIO: z.coerce
      .number()
      .int()
      .min(1)
      .max(30)
      .default(2),
    TERMINACIONES_ARCHIVO_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(100_000)
      .max(100 * 1024 * 1024)
      .default(10 * 1024 * 1024),
    // Spec 014 (N-073): tamaño de planos de partida, documentos del encargo y
    // comprobantes de pagos al proveedor (planos en PDF). Pasa a la 020.
    ENCARGOS_ARCHIVO_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(100_000)
      .max(100 * 1024 * 1024)
      .default(25 * 1024 * 1024),
    // Spec 015 (N-083): tamaño de cada foto de incidencia o reclamo, con el
    // mismo tope y valor por defecto que TAREAS_FOTO_MAX_BYTES. Pasa a la 020.
    INCIDENCIAS_FOTO_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(100_000)
      .max(50 * 1024 * 1024)
      .default(10 * 1024 * 1024),
    OBRAS_SIMULAR_CONDICIONES: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    CHROMIUM_RUTA: texto
      .refine(isAbsolute, 'debe ser una ruta absoluta')
      .optional(),

    // Archivos (firma, fotos) en disco hasta el módulo común de la spec 002. Ruta absoluta.
    // Spec 002 (D-011): con carpeta, los archivos van a Google Drive con una
    // cuenta de servicio (JSON de credenciales en un archivo); si no, al disco.
    GOOGLE_DRIVE_CARPETA: opcional,
    GOOGLE_DRIVE_CREDENCIALES: texto
      .refine(isAbsolute, 'debe ser una ruta absoluta')
      .optional(),
    ALMACENAMIENTO_DIR: texto
      .refine(isAbsolute, 'debe ser una ruta absoluta')
      .optional(),
  })
  .superRefine((env, ctx) => {
    if (env.GOOGLE_DRIVE_CARPETA && !env.GOOGLE_DRIVE_CREDENCIALES)
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_DRIVE_CREDENCIALES'],
        message: 'obligatoria con GOOGLE_DRIVE_CARPETA',
      });
    if (env.NODE_ENV !== 'production') return;
    if (env.OBRAS_SIMULAR_CONDICIONES)
      ctx.addIssue({
        code: 'custom',
        path: ['OBRAS_SIMULAR_CONDICIONES'],
        message: 'no se admite en producción',
      });
    if (env.CORS_ORIGENES_EXTRA.length)
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGENES_EXTRA'],
        message: 'no se admite en producción',
      });
    for (const clave of OBLIGATORIAS_EN_PRODUCCION) {
      if (!env[clave]) {
        ctx.addIssue({
          code: 'custom',
          path: [clave],
          message: 'obligatoria en producción',
        });
      }
    }
  })
  .transform((env) => {
    const web = env.WEB_URL ?? 'http://localhost:3000';
    return {
      ...env,
      WEB_URL: web,
      // Orígenes que CORS y la subida tus aceptan: la web y, en desarrollo, los extra.
      ORIGENES_WEB: [
        ...new Set([new URL(web).origin, ...env.CORS_ORIGENES_EXTRA]),
      ],
      TRUST_PROXY: interpretarProxy(env.TRUST_PROXY),
      ALMACENAMIENTO_DIR:
        env.ALMACENAMIENTO_DIR ?? join(process.cwd(), '.almacenamiento'),
    };
  });

/** Valor de Express para 'trust proxy': booleano, saltos o lista de IPs/subredes. */
function interpretarProxy(
  valor: string | undefined,
): boolean | number | string {
  if (!valor || valor === 'false') return false;
  if (valor === 'true') return true;
  return /^\d+$/.test(valor) ? Number(valor) : valor;
}

export type Entorno = z.output<typeof esquema>;

/**
 * Valida las variables de entorno al arrancar. Si algo falta o es inválido,
 * la app no levanta. El mensaje nombra las claves, nunca sus valores.
 */
export function validarEntorno(crudo: Record<string, unknown>): Entorno {
  // Una variable vacía (`CLAVE=` en .env) cuenta como ausente.
  const limpio = Object.fromEntries(
    Object.entries(crudo).filter(
      ([, v]) => !(typeof v === 'string' && v.trim() === ''),
    ),
  );
  const resultado = esquema.safeParse(limpio);
  if (resultado.success) return resultado.data;

  const detalle = resultado.error.issues
    .map(
      (i) =>
        `- ${i.path.join('.')}: ${String(i.path[0]) in limpio ? i.message : 'falta'}`,
    )
    .join('\n');
  throw new Error(`Configuración inválida:\n${detalle}`);
}
