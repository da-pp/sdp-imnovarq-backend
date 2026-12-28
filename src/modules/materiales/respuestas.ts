// Spec 009: esquemas de respuesta (OpenAPI) de materiales.
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';

const dia = z.iso.date();
export const estadoPedido = z.enum([
  'PEDIDO',
  'APROBADO',
  'RECHAZADO',
  'COMPRADO',
  'ENTREGADO',
]);

const pedidoBase = z.strictObject({
  id: z.uuid(),
  tareaId: z.uuid(),
  obraId: z.uuid(),
  material: z.string(),
  cantidad: z.string(),
  cantidadOriginal: z.string().nullable(),
  unidad: z.string().nullable(),
  fechaNecesaria: dia,
  nota: z.string().nullable(),
  estado: estadoPedido,
  motivoRechazo: z.string().nullable(),
  version: z.number().int(),
});

export const pedido = esquema(
  'PedidoMaterial',
  pedidoBase,
  'Pedido de material (sin montos)',
);

export const pedidos = esquema(
  'PedidosMaterial',
  z.array(pedidoBase),
  'Pedidos de material',
);

export const pedidosCargados = esquema(
  'PedidosMaterialCargados',
  z.strictObject({ pedidos: z.array(pedidoBase) }),
  'Pedidos cargados por el contratista (CA-1.1)',
);

export const sugerencias = esquema(
  'SugerenciasMaterial',
  z.array(z.strictObject({ material: z.string(), unidad: z.string() })),
  'Materiales sugeridos a partir de los ítems de la tarea (CA-1.1)',
);

export const pendientes = esquema(
  'PendientesMateriales',
  z.array(
    z.object({
      obraId: z.uuid(),
      obra: z.string(),
      pedidos: z.array(pedidoBase),
      listaCompras: z.array(pedidoBase),
      reposiciones: z.array(z.object({ id: z.uuid() }).passthrough()),
      conFaltantes: z.array(z.object({ id: z.uuid() }).passthrough()),
    }),
  ),
  'Pendientes de materiales por obra (CA-2.1)',
);

export const materialesDeObra = esquema(
  'MaterialesDeObra',
  z.object({
    pedidos: z.array(pedidoBase),
    listaCompras: z.array(pedidoBase),
    compras: z.array(z.object({ id: z.uuid() }).passthrough()),
    entregas: z.array(z.object({ id: z.uuid() }).passthrough()),
  }),
  'Pestaña Materiales de la obra',
);
