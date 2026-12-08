import { z } from 'zod';
import { esquema, pagina } from '../../common/openapi/documentar.js';
import { fecha } from '../../common/openapi/enumeraciones.js';

export const registroAuditoria = esquema(
  'RegistroAuditoria',
  z.strictObject({
    id: z.uuid(),
    fecha: fecha(),
    usuarioId: z.uuid().nullable(),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    accion: z.string(),
    entidad: z.string().nullable(),
    entidadId: z.string().nullable(),
    obraId: z.uuid().nullable(),
    detalle: z.unknown().describe('Antes y después, y datos de contexto'),
  }),
);

export const paginaAuditoria = pagina('PaginaAuditoria', registroAuditoria);
