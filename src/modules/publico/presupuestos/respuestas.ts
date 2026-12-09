import { z } from 'zod';
import { esquema } from '../../../common/openapi/documentar.js';
import { EstadoPresupuesto } from '../../../generated/prisma/enums.js';
import { presupuestoCliente } from '../../presupuestos/respuestas.js';

export const presupuestoPublico = esquema(
  'PresupuestoPublico',
  presupuestoCliente.omit({ id: true }).extend({
    requiereSesion: z
      .boolean()
      .describe(
        'La ficha tiene cuenta: aceptar y pedir cambios exigen sesión (D-024)',
      ),
    versionMasNueva: z
      .strictObject({ codigo: z.string(), link: z.string().nullable() })
      .nullable()
      .describe('Hay una versión enviada más nueva (CA-16.3)'),
    acciones: z.strictObject({
      puedeAceptar: z.boolean(),
      puedePedirCambios: z.boolean(),
      puedePedirActualizacion: z.boolean(),
      puedeAceptarPendientes: z
        .boolean()
        .describe(
          'Encargo aceptado en parte con partidas pendientes vigentes (CA-19.1); exige sesión',
        ),
    }),
  }),
);

export const aceptado = esquema(
  'PresupuestoAceptado',
  z.strictObject({
    estado: z.literal('ACEPTADO'),
    siguiente: z
      .enum(['CREAR_CUENTA', 'SUBIR_SENA', 'ESPERAR_PLAN'])
      .describe(
        'Sin cuenta: crearla con el link (CA-15.4); con cuenta: la seña, o esperar a que la Arquitecta confirme el plan si la aceptación fue parcial (CA-10.4)',
      ),
    planPendiente: z
      .boolean()
      .describe(
        'Aceptación parcial: el plan recalculado espera la confirmación de la Arquitecta',
      ),
  }),
);

export const respuestaCliente = esquema(
  'RespuestaClientePresupuesto',
  z.strictObject({ estado: z.enum(EstadoPresupuesto) }),
);
