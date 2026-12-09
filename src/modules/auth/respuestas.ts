import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';
import { metodoDosFa, perfil } from '../../common/openapi/enumeraciones.js';

export const sesion = esquema(
  'Sesion',
  z.strictObject({
    accessToken: z.string().describe('JWT para el header Authorization'),
    expiraEn: z.number().int().describe('Segundos de vida del access token'),
    refreshToken: z
      .string()
      .optional()
      .describe(
        'Solo con `X-Cliente: app`. La web lo recibe en la cookie httpOnly `refresh`',
      ),
    usuario: z.strictObject({
      id: z.uuid(),
      nombre: z.string(),
      apellido: z.string(),
      perfil,
      dosfaConfigurado: z.boolean(),
      datosPendientes: z
        .array(z.enum(['telefono']))
        .describe(
          'Datos obligatorios que faltan: la web los pide en "Completar datos" antes de seguir (CA-3.5)',
        ),
    }),
  }),
  'Sesión abierta (CA-3.4)',
);

export const configuracionTotp = esquema(
  'ConfiguracionTotp',
  z.strictObject({
    metodo: z.literal('TOTP'),
    secreto: z.string().describe('Secreto base32 para cargar a mano en la app'),
    otpauthUrl: z.string().describe('URI otpauth:// para el código QR'),
  }),
);

export const codigoEnviado = esquema(
  'CodigoEnviado',
  z.strictObject({ metodo: z.literal('EMAIL'), enviado: z.literal(true) }),
  'Se envió un código por email',
);

export const configuracionDosfa = esquema(
  'ConfiguracionDosfa',
  z.union([configuracionTotp, codigoEnviado]),
);

export const dosfaActivo = esquema(
  'DosfaActivo',
  z.strictObject({ metodo: metodoDosFa, activo: z.literal(true) }),
);

export const activacionDosfa = esquema(
  'ActivacionDosfa',
  z.union([configuracionTotp, dosfaActivo]),
  'Sin código, TOTP devuelve la configuración; con el código (o con EMAIL) queda activo',
);

export const prellenado = esquema(
  'PrellenadoRegistroCliente',
  z.strictObject({
    nombre: z.string().optional(),
    apellido: z.string().optional(),
    email: z.string().optional(),
    telefono: z.string().optional().describe('E.164'),
    datosFiscales: z.strictObject({
      tipoDocumento: z.enum(['DNI', 'CUIT']).optional(),
      numero: z.string().optional(),
      condicionIva: z
        .enum([
          'CONSUMIDOR_FINAL',
          'MONOTRIBUTO',
          'RESPONSABLE_INSCRIPTO',
          'EXENTO',
        ])
        .optional(),
      razonSocial: z.string().optional(),
    }),
  }),
  'Datos de la ficha del cliente para confirmar al crear la cuenta (002/CA-1.4)',
);
