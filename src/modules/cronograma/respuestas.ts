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
          .strictObject({
            id: z.uuid(),
            nombre: z.string(),
            habilitado: z
              .boolean()
              .describe(
                'Habilitado hoy: legajo completo y documentación vigente (010 CA-1.5)',
              ),
            motivo: z
              .enum([
                'LEGAJO_INCOMPLETO',
                'ART_VENCIDA',
                'SEGURO_VENCIDO',
                'ANTECEDENTES_VENCIDOS',
              ])
              .nullable()
              .describe(
                'Aviso junto al contratista, p. ej. "Legajo incompleto"',
              ),
          })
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
        estado: z.string().nullable().describe('Estado de la tarea (spec 007)'),
        inicioReal: dia
          .nullable()
          .describe('007 CA-4.2: día en que el contratista la inició'),
        aprobadaEn: dia.nullable().describe('007 CA-6.2: día en que se aprobó'),
        montoContratista: z
          .string()
          .nullable()
          .describe('007 CA-1.3: monto interno, solo para la Arquitecta'),
        montoEditado: z.boolean(),
        itemIds: z.array(z.uuid()),
        hito: hitoResumen.nullable(),
        desvioDias: z
          .number()
          .int()
          .nullable()
          .describe('Días de obra contra la línea base vigente'),
        desvioRealDias: z
          .number()
          .int()
          .nullable()
          .describe(
            '007 CA-11.2: días de obra entre el fin de la línea base (o del plan) y la aprobación',
          ),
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
    entregasEncargo: z
      .array(
        z.strictObject({
          encargoId: z.uuid(),
          titulo: z.string(),
          fecha: dia,
          entregado: z.boolean(),
          tareaIds: z.array(z.uuid()),
        }),
      )
      .describe(
        '014 CA-2.2, CA-3.3: hitos de entrega de los encargos a terceros',
      ),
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

const hitoLinea = z.strictObject({
  id: z.uuid(),
  nombre: z.string(),
  fecha: dia.nullable(),
  aprobado: z.boolean(),
});

export const lineaDeTiempo = esquema(
  'LineaDeTiempo',
  z.strictObject({
    obraId: z.uuid(),
    nombre: z.string(),
    estado: z.string(),
    fin: dia.nullable(),
    etapas: z.array(
      z.strictObject({
        id: z.uuid(),
        nombre: z.string(),
        orden: z.number().int(),
        inicio: dia.nullable(),
        fin: dia.nullable(),
        avance: z
          .string()
          .nullable()
          .describe('% con dos decimales (spec 007); null = sin datos'),
        hitos: z
          .array(hitoLinea)
          .optional()
          .describe('No viene para el diseñador'),
      }),
    ),
    cambios: z.array(
      z.strictObject({
        fecha: fecha(),
        finEstimado: dia.nullable(),
        motivo: z.string().describe('Texto por tipo (plan S4)'),
      }),
    ),
    entregasEncargo: z
      .array(
        z.strictObject({
          titulo: z.string(),
          fecha: dia,
          entregado: z.boolean(),
        }),
      )
      .optional()
      .describe('014 CA-2.2: entregas de encargos; no viene para el diseñador'),
  }),
);

export const semanaObras = esquema(
  'SemanaObras',
  z.strictObject({
    desde: dia,
    hasta: dia,
    turnos: z.array(
      z.strictObject({
        fecha: dia,
        turno,
        horas: z.number(),
        obraId: z.uuid(),
        obra: z.string(),
        tareaId: z.uuid(),
        tarea: z.string(),
        contratista: z
          .strictObject({ id: z.uuid(), nombre: z.string() })
          .nullable(),
      }),
    ),
    entregas: z.array(
      z.strictObject({
        entregaId: z.uuid(),
        obraId: z.uuid(),
        obra: z.string().nullable(),
        fecha: dia,
        desde: z.string().nullable(),
        hasta: z.string().nullable(),
        estado: z.enum(['EN_TRANSITO', 'RECIBIDO', 'CON_FALTANTES']),
        recibe: z.enum(['CONTRATISTA', 'ENCARGADO', 'CLIENTE', 'ARQUITECTA']),
        descripcion: z.string(),
      }),
    ),
    entregasEncargo: z
      .array(
        z.strictObject({
          encargoId: z.uuid(),
          obraId: z.uuid(),
          obra: z.string(),
          titulo: z.string(),
          fecha: dia,
          desde: z.string().nullable(),
          hasta: z.string().nullable(),
          entregado: z.boolean(),
        }),
      )
      .describe('014 CA-3.2: entregas de encargos a terceros de la semana'),
  }),
);

export const agendaContratista = esquema(
  'AgendaContratista',
  z.strictObject({
    desde: dia,
    hasta: dia,
    dias: z.array(
      z.strictObject({
        fecha: dia,
        items: z.array(
          z.union([
            z.strictObject({
              confirmada: z.literal(true),
              obraId: z.uuid(),
              obra: z.string(),
              tareaId: z.uuid(),
              tarea: z.string(),
              turno,
              direccion: z.string().nullable(),
              horariosPermitidos: z.array(z.unknown()),
            }),
            z.strictObject({ confirmada: z.literal(false), obra: z.string() }),
          ]),
        ),
      }),
    ),
  }),
);
