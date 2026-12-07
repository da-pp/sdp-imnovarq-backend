import { z } from 'zod';
import { esquema, pagina } from '../../common/openapi/documentar.js';
import { estadoSolicitud, fecha } from '../../common/openapi/enumeraciones.js';

export const solicitudSoporte = esquema(
  'SolicitudSoporte',
  z.strictObject({
    id: z.uuid(),
    usuarioId: z.uuid(),
    solicitanteId: z.uuid(),
    motivo: z.string(),
    estado: estadoSolicitud,
    inicio: fecha().nullable(),
    fin: fecha().nullable(),
    createdAt: fecha(),
    usuario: z
      .strictObject({
        id: z.uuid(),
        nombre: z.string(),
        apellido: z.string(),
        email: z
          .string()
          .describe(
            'Para Sis, el de clientes y contactos viene enmascarado (CA-1.5)',
          ),
      })
      .optional()
      .describe('Destinatario de la solicitud'),
  }),
);

export const paginaSolicitudes = pagina(
  'PaginaSolicitudesSoporte',
  solicitudSoporte,
);

export const tokenSoporte = esquema(
  'TokenSoporte',
  z.strictObject({
    token: z.string().describe('Access token de solo lectura (CA-11.2)'),
    expiraEn: z.number().int().describe('Segundos hasta el fin del acceso'),
  }),
);
