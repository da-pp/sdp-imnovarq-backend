import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';
import { fecha } from '../../common/openapi/enumeraciones.js';

const dia = z.iso.date();
const turno = z.enum(['M', 'T', 'S']);
const modalidad = z.enum(['TURNO_MANANA', 'TURNO_TARDE', 'DIA_COMPLETO']);
const horas = z
  .string()
  .regex(/^\d+\.\d{2}$/)
  .describe('Horas, decimal exacto como texto');

export const hitoResumen = z.strictObject({
  id: z.uuid(),
  nombre: z.string(),
  cuotaId: z.uuid().nullable(),
  aprobadoEn: fecha().nullable(),
});

export const cronograma = esquema(
  'Cronograma',
  z.strictObject({
    obraId: z.uuid(),
    version: z
      .number()
      .int()
      .describe('Para el bloqueo optimista de los cambios'),
    inicioPrevisto: dia,
    fin: dia.nullable(),
    armado: z.boolean().describe('Toda tarea tiene duración e inicio (CA-1.8)'),
    etapas: z.array(
      z.strictObject({
        id: z.uuid(),
        nombre: z.string(),
        orden: z.number().int(),
        inicio: dia.nullable(),
        fin: dia.nullable(),
        manual: z.boolean(),
        hito: hitoResumen.nullable(),
      }),
    ),
    tareas: z.array(
      z.strictObject({
        id: z.uuid(),
        titulo: z.string(),
        etapaId: z.uuid(),
        rubroId: z.uuid().nullable(),
        ambiente: z.string().nullable(),
        orden: z.number().int(),
        duracionHoras: horas
          .nullable()
          .describe('null: sin duración, se carga a mano'),
        duracionCalculada: horas.nullable(),
        modalidad,
        ruidosa: z.boolean(),
        contratista: z
          .strictObject({ id: z.uuid(), nombre: z.string() })
          .nullable(),
        noAntesDe: dia.nullable(),
        inicio: dia.nullable(),
        fin: dia.nullable(),
        turnos: z.array(
          z.strictObject({ fecha: dia, turno, horas: z.number() }),
        ),
        desplazadaPor: z
          .enum(['DEPENDENCIA', 'MATERIALES', 'RESTRICCION'])
          .nullable(),
        critica: z.boolean(),
        estado: z.string().nullable().describe('De la ejecución (spec 007)'),
        itemIds: z.array(z.uuid()),
        hito: hitoResumen.nullable(),
        desvioDias: z
          .number()
          .int()
          .nullable()
          .describe('Días de obra contra la línea base vigente'),
      }),
    ),
    dependencias: z.array(
      z.strictObject({ predecesoraId: z.uuid(), sucesoraId: z.uuid() }),
    ),
    rutaCritica: z.array(z.uuid()),
    conflictos: z.array(
      z.strictObject({
        tareaId: z.uuid(),
        contratistaId: z.uuid(),
        fecha: dia,
        turno,
        obraId: z.uuid(),
        tareaAjenaId: z.uuid(),
      }),
    ),
    lineaBase: z
      .strictObject({
        numero: z.number().int(),
        tipo: z.enum(['INICIO', 'SUSPENSION', 'ADICIONAL']),
        fecha: fecha(),
        finEstimado: dia.nullable(),
        desvioDias: z.number().int().nullable(),
      })
      .nullable(),
  }),
);

export const lineasBase = esquema(
  'LineasBase',
  z.array(
    z.strictObject({
      id: z.uuid(),
      numero: z.number().int(),
      tipo: z.enum(['INICIO', 'SUSPENSION', 'ADICIONAL']),
      motivo: z.string().describe('Interno'),
      motivoCliente: z
        .string()
        .describe('Texto por tipo que ve el cliente (plan S4)'),
      fecha: fecha(),
      finEstimado: dia.nullable(),
    }),
  ),
);

export const feriado = esquema(
  'Feriado',
  z.strictObject({ fecha: dia, descripcion: z.string() }),
);
export const feriados = esquema('Feriados', z.array(feriado));

export const hitoAprobado = esquema('HitoAprobado', hitoResumen);

export const hitosDeCobro = esquema(
  'HitosDeCobro',
  z.array(
    z.strictObject({
      cuotaId: z.uuid(),
      numero: z.number().int(),
      concepto: z.string(),
      monto: z.string().describe('Decimal exacto como texto'),
      moneda: z.enum(['ARS', 'USD']),
      estado: z.string(),
      hito: z
        .strictObject({
          id: z.uuid(),
          nombre: z.string(),
          aprobadoEn: fecha().nullable(),
        })
        .nullable(),
      fechaPrevista: dia
        .nullable()
        .describe('Fin planificado de la tarea o la etapa del hito'),
    }),
  ),
);
