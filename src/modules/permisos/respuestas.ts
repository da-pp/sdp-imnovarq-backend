import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';
import { accionPermiso, perfil } from '../../common/openapi/enumeraciones.js';

export const filaPermiso = esquema(
  'FilaPermiso',
  z.strictObject({
    perfil,
    recurso: z.string(),
    accion: accionPermiso,
    permitido: z.boolean(),
    editable: z
      .boolean()
      .describe('false: restricción de la Constitución, no se cambia'),
  }),
);

export const matrizPermisos = esquema('MatrizPermisos', z.array(filaPermiso));

export const cambiosPermisos = esquema(
  'CambiosPermisos',
  z.strictObject({
    cambios: z
      .array(
        z.strictObject({
          perfil,
          recurso: z.string(),
          accion: accionPermiso,
          antes: z.boolean(),
          despues: z.boolean(),
        }),
      )
      .describe('Solo los que cambiaron de valor'),
  }),
);
