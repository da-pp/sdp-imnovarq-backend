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
  cargadoPor: z.uuid(),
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
    // Detalle en CompraMaterialConEntrega y EntregaMaterial.
  }),
  'Pestaña Materiales de la obra',
);

const archivo = z.strictObject({
  archivoId: z.uuid(),
  nombre: z.string(),
  mime: z.string(),
});

const compraBase = z.strictObject({
  id: z.uuid(),
  obraId: z.uuid(),
  obra: z.string().optional(),
  proveedor: z.string(),
  monto: z.string(),
  moneda: z.enum(['ARS', 'USD']),
  paga: z.enum(['ESTUDIO', 'CLIENTE']),
  comprobante: archivo.nullable(),
  registradaEn: z.iso.datetime(),
  pedidoIds: z.array(z.uuid()),
  version: z.number().int(),
});

/** Entrega proyectada por perfil (plan §6.4): los campos dependen de quién mira. */
const entregaBase = z
  .object({
    id: z.uuid(),
    obraId: z.uuid(),
    tipo: z.enum(['COMPRA', 'REPOSICION', 'DIRECTA']),
    estado: z.enum(['EN_TRANSITO', 'RECIBIDO', 'CON_FALTANTES', 'CANCELADA']),
    fecha: dia.nullable(),
    desde: z.string().nullable(),
    hasta: z.string().nullable(),
    recibe: z.enum(['CONTRATISTA', 'ENCARGADO', 'CLIENTE', 'ARQUITECTA']),
    receptorUsuarioId: z.uuid().nullable(),
    contactoExterno: z
      .object({
        id: z.uuid(),
        nombre: z.string(),
        telefono: z.string().nullable(),
      })
      .nullable(),
    descripcion: z.string(),
    recibidaEn: z.iso.datetime().nullable(),
    faltantesDetalle: z.string().nullable(),
    version: z.number().int(),
  })
  .passthrough();

export const entrega = esquema(
  'EntregaMaterial',
  entregaBase,
  'Entrega de materiales, según quién mira (sin montos para contratista y cliente)',
);

export const entregas = esquema(
  'EntregasMaterial',
  z.array(entregaBase),
  'Entregas de materiales',
);

export const compraConEntrega = esquema(
  'CompraMaterialConEntrega',
  compraBase.extend({ entrega: entregaBase }),
  'Compra registrada con su entrega (CA-3.1, CA-3.2)',
);

export const compras = esquema(
  'ComprasMaterial',
  z.array(compraBase),
  'Compras de materiales en lectura (CA-3.5)',
);

export const contactosEntrega = esquema(
  'ContactosEntrega',
  z.array(
    z.strictObject({
      id: z.uuid(),
      nombre: z.string(),
      rol: z.string().nullable(),
      telefono: z.string().nullable(),
    }),
  ),
  'Contactos externos de la obra o de su cliente (CA-6.2)',
);
