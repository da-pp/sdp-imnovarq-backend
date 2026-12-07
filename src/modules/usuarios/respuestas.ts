import { z } from 'zod';
import { esquema, pagina } from '../../common/openapi/documentar.js';
import {
  estadoUsuario,
  fecha,
  metodoDosFa,
  perfil,
} from '../../common/openapi/enumeraciones.js';
import { NOMBRES_TIPOS } from './notificaciones.js';

export const usuario = esquema(
  'Usuario',
  z.strictObject({
    id: z.uuid(),
    email: z.email(),
    nombre: z.string(),
    apellido: z.string(),
    telefono: z.string().nullable(),
    perfil,
    estado: estadoUsuario,
    matricula: z.string().nullable(),
    firmaCargada: z.boolean(),
    dosfaConfigurado: z.boolean(),
    dosfaMetodo: metodoDosFa.nullable(),
    googleVinculado: z.boolean(),
    createdAt: fecha(),
  }),
  'Cuenta sin secretos',
);

export const paginaUsuarios = pagina('PaginaUsuarios', usuario);

export const tipoNotificacion = esquema(
  'TipoNotificacion',
  z.enum(NOMBRES_TIPOS),
);

export const preferencias = esquema(
  'PreferenciasNotificacion',
  z.array(
    z.strictObject({
      tipo: tipoNotificacion,
      email: z.boolean(),
      push: z.boolean(),
      obligatoria: z
        .boolean()
        .describe('Las obligatorias no se desactivan (CA-7.4)'),
    }),
  ),
);

export const transferencia = esquema(
  'TransferenciaArquitecta',
  z.strictObject({ anterior: usuario, nueva: usuario }),
  'Resultado de transferir el rol de Arquitecta (CA-6.5)',
);
