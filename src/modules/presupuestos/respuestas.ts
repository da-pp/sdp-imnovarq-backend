import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';
import { fecha } from '../../common/openapi/enumeraciones.js';
import {
  DisparadorCuota,
  EstadoPartida,
  EstadoPresupuesto,
  Moneda,
  TipoPresupuesto,
} from '../../generated/prisma/enums.js';
import { decimal, monto } from '../catalogo/respuestas.js';

const cantidad = decimal(3);
const subtotal = {
  precio: monto,
  costo: monto,
  margen: monto,
  margenPct: monto,
};

export const itemPresupuesto = esquema(
  'ItemPresupuesto',
  z.strictObject({
    id: z.uuid(),
    ambienteId: z.uuid(),
    itemCatalogoId: z
      .uuid()
      .nullable()
      .describe('Ítem del catálogo del que se copió (null si es libre)'),
    rubroId: z.uuid(),
    descripcion: z.string(),
    unidad: z.string(),
    cantidad,
    costoMo: monto,
    precioMo: monto,
    costoMat: monto,
    precioMat: monto,
    rendimiento: cantidad.nullable(),
    matACargoCliente: z.boolean(),
    precio: monto.describe('Cantidad × precio unitario, al centavo'),
    costo: monto,
    actualizadoEn: fecha(),
  }),
);

const itemEnVista = itemPresupuesto.omit({
  ambienteId: true,
  actualizadoEn: true,
});

export const ambientePresupuesto = esquema(
  'AmbientePresupuesto',
  z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    orden: z.number().int(),
    items: z.array(itemPresupuesto),
  }),
);

export const partida = esquema(
  'Partida',
  z.strictObject({
    id: z.uuid(),
    numero: z.number().int(),
    titulo: z.string(),
    vinietas: z.array(z.string()),
    incluye: z.array(z.string()),
    noIncluye: z.array(z.string()),
    costo: monto,
    precio: monto,
    estado: z.enum(EstadoPartida),
    venceEn: fecha().nullable(),
  }),
);

/** Spec 014 (N-072): la partida en las vistas, con su plano de referencia. */
const partidaEnVista = partida.extend({
  plano: z
    .strictObject({ nombre: z.string(), mime: z.string() })
    .nullable()
    .describe('Plano de referencia (spec 014); se descarga en …/plano'),
});

export const cuota = esquema(
  'CuotaPlan',
  z.strictObject({
    id: z.uuid(),
    numero: z.number().int(),
    monto: monto.describe('Si tiene porcentaje, calculado sobre el total'),
    porcentaje: decimal(4).nullable(),
    disparadorTipo: z.enum(DisparadorCuota),
    disparadorValor: z.record(z.string(), z.unknown()).nullable(),
  }),
);

const errorPlan = z.strictObject({
  codigo: z.enum([
    'SENA_REQUERIDA',
    'CUOTAS_NO_CORRELATIVAS',
    'PLAN_NO_SUMA_TOTAL',
  ]),
  suma: monto.optional(),
  total: monto.optional(),
});

export const presupuesto = esquema(
  'Presupuesto',
  z.strictObject({
    id: z.uuid(),
    numero: z.string().describe('PRE-AAAA-NNNN'),
    version: z.number().int(),
    codigo: z.string().describe('Número y versión: PRE-2026-0001 v2'),
    estado: z.enum(EstadoPresupuesto),
    tipo: z.enum(TipoPresupuesto),
    moneda: z.enum(Moneda),
    clienteId: z.uuid(),
    obraId: z.uuid().nullable(),
    esAdicional: z.boolean(),
    relevamientoId: z.uuid().nullable(),
    objeto: z.string(),
    direccion: z.string(),
    vigenciaDias: z.number().int(),
    venceEn: fecha().nullable(),
    diasRestantes: z.number().int().nullable(),
    pctImprevistos: monto,
    discriminaIva: z.boolean(),
    variables: z
      .record(z.string(), z.union([z.number(), z.string()]).nullable())
      .describe(
        'dias_entrega y meses_garantia; fecha_entrega (AAAA-MM-DD) en encargos',
      ),
    proveedor: z
      .strictObject({ id: z.uuid(), nombre: z.string() })
      .nullable()
      .describe(
        'Spec 014 (H2): proveedor del encargo, solo para la Arquitecta',
      ),
    ambientes: z.array(
      z.strictObject({
        id: z.uuid(),
        nombre: z.string(),
        subtotal: monto,
        items: z.array(itemEnVista),
      }),
    ),
    partidas: z.array(partidaEnVista),
    cuotas: z.array(cuota),
    clausulas: z.array(
      z.strictObject({
        orden: z.number().int(),
        clausulaId: z.uuid().nullable(),
        titulo: z.string(),
        texto: z.string().describe('Con las variables sin reemplazar'),
        textoFinal: z.string().describe('Con las variables reemplazadas'),
      }),
    ),
    totales: z.strictObject({
      subtotal: monto,
      imprevistos: monto,
      iva: monto.nullable(),
      total: monto,
      costo: monto,
      margen: monto,
      margenPct: monto.describe('Margen sobre el precio sin IVA, en %'),
      porAmbiente: z.array(z.strictObject({ id: z.uuid(), ...subtotal })),
      porRubro: z.array(z.strictObject({ rubroId: z.uuid(), ...subtotal })),
      totalAceptado: monto
        .nullable()
        .describe('Encargos con aceptación parcial: total de lo aceptado'),
    }),
    planValido: z.boolean(),
    erroresPlan: z.array(errorPlan),
    planPendienteDeConfirmar: z.boolean(),
    planPropuesto: z.array(cuota).nullable(),
    link: z.string().nullable(),
    aperturas: z
      .strictObject({
        primera: fecha(),
        ultima: fecha(),
        cantidad: z.number().int(),
      })
      .nullable(),
    versionAnteriorId: z.uuid().nullable(),
    versionSiguienteId: z.uuid().nullable(),
    motivoAnulacion: z.string().nullable(),
    enviadoEn: fecha().nullable(),
    creadoEn: fecha(),
    actualizadoEn: fecha().describe('Control optimista de la edición'),
    avisos: z
      .array(
        z.strictObject({
          codigo: z.literal('ITEM_INACTIVO_OMITIDO'),
          itemCatalogoId: z.uuid(),
          descripcion: z.string().nullable(),
        }),
      )
      .optional()
      .describe(
        'Solo en el alta desde plantilla: ítems inactivos omitidos (CA-3.2)',
      ),
  }),
  'Vista completa de la Arquitecta, con costos y margen',
);

export const resumen = esquema(
  'ResumenPresupuesto',
  z.strictObject({
    id: z.uuid(),
    numero: z.string(),
    version: z.number().int(),
    codigo: z.string(),
    estado: z.enum(EstadoPresupuesto),
    tipo: z.enum(TipoPresupuesto),
    moneda: z.enum(Moneda),
    clienteId: z.uuid(),
    objeto: z.string(),
    total: monto,
    venceEn: fecha().nullable(),
    diasRestantes: z.number().int().nullable(),
    actualizadoEn: fecha(),
  }),
);

export const resumenes = esquema('ResumenesPresupuesto', z.array(resumen));

export const presupuestoCliente = esquema(
  'PresupuestoCliente',
  z.strictObject({
    id: z.uuid(),
    numero: z.string(),
    version: z.number().int(),
    codigo: z.string(),
    estado: z.enum(EstadoPresupuesto),
    tipo: z.enum(TipoPresupuesto),
    moneda: z.enum(Moneda),
    esAdicional: z.boolean(),
    objeto: z.string(),
    direccion: z.string(),
    emitidoEn: fecha().nullable(),
    venceEn: fecha().nullable(),
    diasRestantes: z.number().int().nullable(),
    ambientes: z.array(
      z.strictObject({
        id: z.uuid(),
        nombre: z.string(),
        subtotal: monto,
        items: z.array(
          z.strictObject({
            id: z.uuid(),
            descripcion: z.string(),
            unidad: z.string(),
            cantidad,
            matACargoCliente: z.boolean(),
          }),
        ),
      }),
    ),
    partidas: z.array(partidaEnVista.omit({ costo: true })),
    renglones: z.strictObject({
      subtotal: monto,
      imprevistos: z.strictObject({ porcentaje: monto, monto }).nullable(),
      iva: z.strictObject({ porcentaje: z.string(), monto }).nullable(),
      total: monto,
      totalAceptado: monto
        .nullable()
        .describe('Encargo aceptado en parte: el total de lo aceptado'),
    }),
    cuotas: z.array(
      z.strictObject({
        numero: z.number().int(),
        monto,
        disparadorTipo: z.enum(DisparadorCuota),
        disparador: z.string().describe('El disparador en palabras'),
      }),
    ),
    clausulas: z.array(
      z.strictObject({ titulo: z.string(), texto: z.string() }),
    ),
  }),
  'Versión cliente: sin costos, márgenes ni precios unitarios (CA-14.1 a CA-14.3)',
);

export const presupuestoSegunPerfil = esquema(
  'PresupuestoSegunPerfil',
  z.union([presupuesto, presupuestoCliente]),
  'La Arquitecta recibe la vista completa; el cliente, sus contactos y Administración, la versión cliente',
);

export const resumenCliente = z.strictObject({
  id: z.uuid(),
  numero: z.string(),
  version: z.number().int(),
  codigo: z.string(),
  estado: z.enum(EstadoPresupuesto),
  tipo: z.enum(TipoPresupuesto),
  moneda: z.enum(Moneda),
  objeto: z.string(),
  total: monto,
  totalAceptado: monto,
  venceEn: fecha().nullable(),
  diasRestantes: z.number().int().nullable(),
});

export const resumenesSegunPerfil = esquema(
  'ResumenesPresupuestoSegunPerfil',
  z.union([z.array(resumen), z.array(resumenCliente)]),
);

export const envio = esquema(
  'EnvioPresupuesto',
  z.strictObject({
    estado: z.literal('ENVIADO'),
    link: z.string().describe('Link público para copiar (WhatsApp)'),
    venceEn: fecha(),
    emailEnviado: z
      .boolean()
      .describe('false si el cliente no tiene email: mandá el link a mano'),
  }),
);

const renglonComparado = z
  .object({
    ambiente: z.string().nullable(),
    descripcion: z.string(),
  })
  .catchall(z.string());
const modificado = z.strictObject({
  ambiente: z.string().nullable(),
  descripcion: z.string(),
  cambios: z.record(
    z.string(),
    z.strictObject({ antes: z.string(), despues: z.string() }),
  ),
});
const version = z.strictObject({ id: z.uuid(), codigo: z.string() });

export const comparacion = esquema(
  'ComparacionVersiones',
  z.strictObject({
    antes: version,
    despues: version,
    items: z.strictObject({
      agregados: z.array(renglonComparado),
      quitados: z.array(renglonComparado),
      modificados: z.array(modificado),
    }),
    partidas: z.strictObject({
      agregadas: z.array(renglonComparado),
      quitadas: z.array(renglonComparado),
      modificadas: z.array(modificado),
    }),
    total: z.strictObject({
      antes: monto,
      despues: monto,
      diferencia: decimal(2),
    }),
  }),
);
