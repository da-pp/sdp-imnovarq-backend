// Spec 013 (plan §6.7): esquemas de respuesta (OpenAPI) de terminaciones, uno
// por rol. Montos como texto con dos decimales; todos strictObject.
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';

const monto = z.string().regex(/^-?\d+\.\d{2}$/);
const dia = z.iso.date();
const instante = z.iso.datetime();

const fotos = z.array(
  z.strictObject({
    archivoId: z.uuid(),
    miniatura: z.boolean().describe('Si la miniatura WebP ya está'),
  }),
);

const opcionDisenador = z.strictObject({
  id: z.uuid(),
  orden: z.number().int(),
  titulo: z.string(),
  medidas: z.string().nullable(),
  notas: z.string().nullable(),
  recomendada: z.boolean(),
  fotos: fotos.describe(
    'La foto propia (libre) o las del producto ofrecido (catálogo)',
  ),
  delCatalogo: z.boolean(),
  cantidad: monto.nullable(),
});

const opcionCliente = opcionDisenador.extend({
  link: z.string().nullable(),
  precioOrientativo: monto
    .nullable()
    .describe('Orientativo: no cambia el presupuesto (regla 3)'),
  precioVenta: monto
    .nullable()
    .describe('Precio unitario congelado al ofrecer (N-064)'),
  total: monto.nullable().describe('cantidad × precio de venta'),
});

const opcionArquitecta = opcionCliente.extend({
  producto: z
    .strictObject({
      id: z.uuid(),
      nombre: z.string(),
      costo: monto,
      margen: z.strictObject({
        monto,
        porcentaje: z.string().nullable(),
      }),
      estado: z.enum(['ACTIVO', 'INACTIVO']),
    })
    .nullable(),
});

const estadoSeleccion = z.enum(['ABIERTA', 'ELEGIDA', 'CANCELADA']);
const estadoCompra = z
  .enum(['POR_COMPRAR', 'COMPRADO', 'ENTREGADO'])
  .nullable();
const via = z
  .enum(['ESTUDIO', 'CUENTA_CLIENTE', 'COMPRA_DIRECTA', 'CATALOGO'])
  .nullable();

const puedo = z.strictObject({
  elegir: z.boolean(),
  comentar: z.boolean(),
  pagar: z.boolean(),
  prorrogar: z.boolean(),
  cancelar: z.boolean(),
  reabrir: z.boolean(),
  marcarCompra: z.boolean(),
});

const comentarioBase = z.strictObject({
  id: z.uuid(),
  autor: z.strictObject({ nombre: z.string(), rol: z.string() }),
  texto: z.string(),
  creadoEn: instante,
});

export const comentario = esquema(
  'ComentarioSeleccion',
  comentarioBase,
  'Comentario inmutable de una selección (H16)',
);

const seleccionDisenadorBase = z.strictObject({
  id: z.uuid(),
  ubicacion: z.string(),
  titulo: z.string(),
  descripcion: z.string().nullable(),
  fechaLimite: dia,
  vencida: z.boolean(),
  estado: estadoSeleccion,
  opciones: z.array(opcionDisenador),
  opcionElegidaId: z.uuid().nullable(),
  elegidaEn: instante.nullable(),
  estadoCompra,
  motivoCancelacion: z.string().nullable(),
  puedo,
  version: z.number().int(),
});

const ventaEnSeleccion = z
  .strictObject({
    id: z.uuid(),
    total: monto,
    estado: z.enum(['POR_COBRAR', 'COBRADA', 'ANULADA']),
    pago: z
      .strictObject({
        id: z.uuid(),
        estado: z.enum(['SUBIDO', 'VALIDADO', 'RECHAZADO']),
        motivo: z.string().nullable(),
        recibo: z
          .strictObject({ numero: z.string(), emitidoEn: instante })
          .nullable(),
      })
      .nullable()
      .describe('El último pago'),
  })
  .nullable()
  .describe('Venta del catálogo si se eligió un producto (CA-4.2)');

const seleccionClienteBase = seleccionDisenadorBase.extend({
  opciones: z.array(opcionCliente),
  via,
  venta: ventaEnSeleccion,
  comentarios: z.array(comentarioBase),
});

const seleccionArquitectaBase = seleccionClienteBase.extend({
  opciones: z.array(opcionArquitecta),
});

export const seleccionArquitecta = esquema(
  'SeleccionArquitecta',
  seleccionArquitectaBase,
  'Selección para la Arquitecta, con producto, costo y margen de las opciones del catálogo',
);
export const seleccionCliente = esquema(
  'SeleccionCliente',
  seleccionClienteBase,
  'Selección para el cliente: sin producto, costo ni margen (regla 1)',
);
export const seleccionDisenador = esquema(
  'SeleccionDisenador',
  seleccionDisenadorBase,
  'Selección para el Diseñador: sin precios, links, venta, vía ni comentarios (CA-2.5, H14)',
);

export const seleccion = esquema(
  'Seleccion',
  z.union([seleccionArquitecta, seleccionCliente, seleccionDisenador]),
  'Selección de terminaciones con la proyección del rol (plan §6.7)',
);

const visitaBase = z.strictObject({
  id: z.uuid(),
  inicio: instante,
  fin: instante,
  lugar: z.string(),
  lista: z.array(z.string()),
  estado: z.enum(['AGENDADA', 'CANCELADA']),
  pasada: z.boolean().describe('Ya empezó: se muestra como realizada (H13)'),
  motivo: z.string().nullable().describe('Motivo de la cancelación'),
  version: z.number().int(),
});

export const visita = esquema(
  'VisitaCompras',
  visitaBase,
  'Visita de compras de la obra (RF-5, H13)',
);

const obra = z.strictObject({
  id: z.uuid(),
  nombre: z.string(),
  estado: z.string(),
});
const puedoObra = z.strictObject({ crear: z.boolean(), agendar: z.boolean() });

export const terminacionesObra = esquema(
  'TerminacionesObra',
  z.union([
    z.strictObject({
      obra,
      selecciones: z.array(z.union([seleccionArquitecta, seleccionCliente])),
      visitas: z.array(visitaBase),
      puedo: puedoObra,
    }),
    z.strictObject({
      obra,
      selecciones: z.array(seleccionDisenador),
      puedo: puedoObra,
    }),
  ]),
  'Selecciones y visitas de la obra con la proyección del rol; el Diseñador no recibe visitas (plan §6.3)',
);

export const visitasAgenda = esquema(
  'VisitasComprasAgenda',
  z.array(
    z.strictObject({
      id: z.uuid(),
      obra: z.strictObject({ id: z.uuid(), nombre: z.string() }),
      inicio: instante,
      fin: instante,
      lugar: z.string(),
      lista: z.array(z.string()),
      estado: z.enum(['AGENDADA', 'CANCELADA']),
    }),
  ),
  'Visitas de compras agendadas del rango, para la agenda de la Arquitecta (N-062)',
);

export const listaCompras = esquema(
  'ListaComprasObra',
  z.strictObject({
    items: z.array(
      z.strictObject({
        origen: z.enum(['PEDIDO', 'ELECCION', 'COMPRA_DIRECTA']),
        id: z.uuid(),
        descripcion: z.string(),
        detalle: z.string().nullable(),
        estado: z.enum(['POR_COMPRAR', 'COMPRADO', 'ENTREGADO']),
        via,
        fecha: z.string().nullable().describe('Día "AAAA-MM-DD"'),
        venta: z
          .strictObject({
            id: z.uuid(),
            total: monto,
            estado: z.enum(['POR_COBRAR', 'COBRADA', 'ANULADA']),
          })
          .nullable(),
        enlace: z.union([
          z.strictObject({ pedidoId: z.uuid() }),
          z.strictObject({ seleccionId: z.uuid() }),
          z.strictObject({ entregaId: z.uuid() }),
        ]),
      }),
    ),
    resumen: z.strictObject({
      porComprar: z.number().int(),
      comprado: z.number().int(),
      entregado: z.number().int(),
    }),
  }),
  'Lista de compras consolidada de la obra (CA-6.1, regla 5, N-061)',
);
