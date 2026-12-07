import { z } from 'zod';

const texto = z.string().trim().min(1);
const opcional = z.string().trim().min(1).optional();

/** Claves que solo son opcionales fuera de producción. */
const OBLIGATORIAS_EN_PRODUCCION = [
  'RESEND_API_KEY',
  'EMAIL_REMITENTE',
  'GOOGLE_CLIENT_ID',
  'WEB_URL',
  'CIFRADO_CLAVE',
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

    // Origen de la web: CORS, cookie de refresh y links en emails.
    WEB_URL: z.url().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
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
  .transform((env) => ({
    ...env,
    WEB_URL: env.WEB_URL ?? 'http://localhost:3000',
  }));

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
