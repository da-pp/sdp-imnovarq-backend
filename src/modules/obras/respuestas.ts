import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';
import { fecha } from '../../common/openapi/enumeraciones.js';
import { franja, permiso, reglamento, servicios } from './ficha/esquemas.js';

const superficie = z
  .string()
  .regex(/^\d+\.\d{2}$/)
  .nullable()
  .describe('m², decimal exacto como texto');

export const archivoDeFicha = esquema(
  'ArchivoDeFicha',
  z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    mime: z.string(),
    bytes: z.number().int(),
    createdAt: fecha(),
  }),
);

/** Lo que el contratista ve de la obra (permisos §1: dirección y horarios). */
const parteContratista = {
  obraId: z.uuid(),
  direccion: z.string(),
  horariosPermitidos: z.array(franja),
  reglamento,
};

export const fichaParaContratista = esquema(
  'FichaParaContratista',
  z.strictObject(parteContratista),
);

export const fichaTecnica = esquema(
  'FichaTecnica',
  z.strictObject({
    ...parteContratista,
    superficieTotal: superficie,
    superficieIntervenir: superficie,
    tipoInmueble: z
      .enum(['DEPARTAMENTO', 'CASA', 'OFICINA', 'LOCAL'])
      .nullable(),
    piso: z.string().nullable(),
    ascensor: z.boolean().nullable(),
    estructura: z.string().nullable(),
    estadoPrevio: z.string().nullable(),
    servicios: servicios.nullable(),
    acopio: z.string().nullable(),
    gremios: z.array(z.string()),
    permisos: z.array(permiso),
    mesesGarantia: z.number().int(),
    fotos: z
      .array(archivoDeFicha)
      .describe('Fotos y adjuntos del relevamiento'),
    adjuntos: z.array(archivoDeFicha),
    updatedAt: fecha(),
  }),
  'Ficha técnica completa (Arquitecta, Administración y el diseñador de la obra). El contratista recibe FichaParaContratista.',
);

export const historialFicha = esquema(
  'HistorialFicha',
  z.array(
    z.strictObject({
      id: z.uuid(),
      campo: z.string(),
      antes: z.unknown().nullable(),
      despues: z.unknown().nullable(),
      usuarioId: z.uuid(),
      fecha: fecha(),
    }),
  ),
);

export const estadoObra = esquema(
  'EstadoObra',
  z.enum([
    'PENDIENTE_DE_INICIO',
    'EN_CURSO',
    'SUSPENDIDA',
    'FINALIZADA',
    'EN_GARANTIA',
    'CERRADA',
    'CANCELADA',
  ]),
);

export const obra = esquema(
  'Obra',
  z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    clienteId: z.uuid(),
    presupuestoId: z.uuid(),
    estado: estadoObra,
    tieneDiseno: z
      .boolean()
      .describe('false = "sin diseño": no exige diseño aprobado para iniciar'),
    disenadorId: z.uuid().nullable(),
    mesesGarantia: z.number().int(),
    fechaInicio: fecha().nullable(),
    fechaFinEstimada: z.iso.date().nullable(),
    fechaFinReal: z.iso.date().nullable(),
    version: z.number().int(),
    createdAt: fecha(),
  }),
);

const persona = z.strictObject({
  id: z.uuid(),
  nombre: z.string(),
  apellido: z.string(),
});

export const equipoObra = esquema(
  'EquipoObra',
  z.strictObject({
    disenador: persona.nullable(),
    tieneDiseno: z.boolean(),
    contratistas: z
      .array(persona)
      .describe('Quienes tienen tareas en la obra (spec 007)'),
  }),
);

export const itemChecklist = esquema(
  'ItemChecklist',
  z.strictObject({
    id: z.uuid(),
    ambiente: z.string(),
    concepto: z.string(),
    medidas: z.string().nullable(),
    modelo: z.string().nullable(),
    fechaLimite: z.iso.date().nullable(),
    estado: z.enum(['PENDIENTE', 'COMPLETO']),
    foto: z.boolean().describe('Tiene foto: GET …/checklist/{item}/foto'),
    completadoEn: fecha().nullable(),
  }),
);

export const checklist = esquema(
  'Checklist',
  z.array(itemChecklist).describe('Por ambiente y en el orden de carga'),
);

export const condicionesInicio = esquema(
  'CondicionesInicio',
  z.strictObject({
    puedeIniciar: z.boolean(),
    condiciones: z.array(
      z.strictObject({
        codigo: z.enum([
          'SENA_VALIDADA',
          'CRONOGRAMA_ARMADO',
          'TAREAS_ASIGNADAS',
          'DISENO_APROBADO',
        ]),
        descripcion: z.string(),
        cumplida: z.boolean(),
        enlace: z.string().describe('Ruta de la web donde se resuelve'),
      }),
    ),
  }),
);

const importe = z.string().regex(/^-?\d+\.\d{2}$/);

export const liquidacion = esquema(
  'LiquidacionCancelacion',
  z.strictObject({
    id: z.uuid(),
    moneda: z.enum(['ARS', 'USD']),
    cobrado: importe,
    ejecutado: importe,
    comprometido: importe,
    gastos: importe,
    saldo: importe.describe(
      'Cobrado menos ejecutado, comprometido y gastos: positivo se devuelve, negativo se cobra',
    ),
    sentido: z.enum(['DEVOLVER', 'COBRAR', 'SALDADO']),
    estado: z.enum(['PROPUESTA', 'CONFIRMADA']),
    confirmadoEn: fecha().nullable(),
  }),
);

export const liquidaciones = esquema(
  'LiquidacionesCancelacion',
  z.array(liquidacion),
);
