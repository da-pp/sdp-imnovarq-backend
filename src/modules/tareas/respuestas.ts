// Spec 007: esquemas de respuesta (OpenAPI) de tareas y evidencias.
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';

export const plano = esquema(
  'PlanoDeTarea',
  z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    mime: z.string(),
    bytes: z.number().int(),
    createdAt: z.iso.datetime(),
  }),
  'Plano adjunto a una tarea (CA-1.2)',
);

export const planos = esquema(
  'PlanosDeTarea',
  z.array(plano),
  'Planos de una tarea',
);

const estadoTarea = z.enum([
  'PLANIFICADA',
  'ASIGNADA',
  'ACEPTADA',
  'RECHAZADA',
  'EN_CURSO',
  'BLOQUEADA',
  'EN_REVISION',
  'CON_CORRECCIONES',
  'APROBADA',
  'PAGADA',
  'CANCELADA',
]);

/** Spec 010 (plan §6.4): por qué un contratista no está habilitado. */
export const motivoNoHabilitado = z.enum([
  'LEGAJO_INCOMPLETO',
  'ART_VENCIDA',
  'SEGURO_VENCIDO',
  'ANTECEDENTES_VENCIDOS',
]);

export const resultadoEnvio = esquema(
  'ResultadoEnvioAsignaciones',
  z.strictObject({
    enviadas: z.array(
      z.strictObject({ tareaId: z.uuid(), contratistaId: z.uuid() }),
    ),
    noEnviadas: z.array(
      z.strictObject({
        tareaId: z.uuid(),
        motivo: z.enum([
          'SIN_CONTRATISTA',
          'YA_ENVIADA',
          'CONTRATISTA_INACTIVO',
          'CONTRATISTA_NO_HABILITADO',
          'CONFLICTO_CONTRATISTA',
        ]),
        detalle: z
          .unknown()
          .optional()
          .describe(
            'CONTRATISTA_NO_HABILITADO: {motivo, motivos[]} (spec 010); CONFLICTO_CONTRATISTA: {conflictos[]}',
          ),
      }),
    ),
    habilitacionVerificada: z
      .boolean()
      .describe(
        'Siempre true desde la spec 010: el legajo y la documentación se verifican (CA-2.2)',
      ),
  }),
  'Envío de asignaciones: las que pasaron a Asignada y las que quedaron con su motivo (CA-2.3)',
);

export const reasignada = esquema(
  'TareaReasignada',
  z.strictObject({
    tareaId: z.uuid(),
    estado: estadoTarea,
    contratistaId: z.uuid(),
  }),
  'Tarea reasignada (RF-9)',
);

export const candidatos = esquema(
  'CandidatosDeTarea',
  z.array(
    z.strictObject({
      id: z.uuid(),
      nombre: z.string(),
      apellido: z.string(),
      calificacion: z
        .string()
        .nullable()
        .describe('Promedio interno, 1 a 5 con un decimal'),
      pctCorrecciones: z.string().nullable(),
      diasAtraso: z.number().int(),
      disponible: z.boolean(),
      diasOcupados: z.array(z.iso.date()),
      habilitado: z.boolean(),
      habilitacionVerificada: z.boolean(),
      motivo: motivoNoHabilitado
        .nullable()
        .describe(
          'Por qué no está habilitado (aviso "Legajo incompleto", 010 CA-1.5)',
        ),
      previsto: z.boolean(),
    }),
  ),
  'Contratistas para la tarea con sus métricas internas (CA-2.1); solo la Arquitecta',
);

export { estadoTarea };

export const transicion = esquema(
  'TransicionDeTarea',
  z.strictObject({
    tareaId: z.uuid(),
    estado: estadoTarea,
    version: z.number().int(),
  }),
  'Estado y versión de la tarea después de la acción',
);

const dia = z.iso.date();
const nombreCompleto = { nombre: z.string(), apellido: z.string() };

export const misTareas = esquema(
  'MisTareas',
  z.array(
    z.strictObject({
      id: z.uuid(),
      titulo: z.string(),
      estado: estadoTarea,
      version: z.number().int(),
      obra: z.strictObject({ id: z.uuid(), nombre: z.string() }),
      direccion: z.string().nullable(),
      inicio: dia.nullable(),
      fin: dia.nullable(),
      montoContratista: z.string().nullable(),
      enviadaEn: z.iso.datetime().nullable(),
    }),
  ),
  'Tareas del contratista (RF-3)',
);

const pedido = z.strictObject({
  id: z.uuid(),
  material: z.string(),
  cantidad: z.string(),
  unidad: z.string().nullable(),
  fechaNecesaria: dia,
});

export const detalle = esquema(
  'DetalleDeTarea',
  z.object({
    id: z.uuid(),
    titulo: z.string(),
    estado: estadoTarea,
    version: z.number().int(),
    obra: z.strictObject({ id: z.uuid(), nombre: z.string() }),
    contratista: z.strictObject({ id: z.uuid(), ...nombreCompleto }).nullable(),
    montoContratista: z.string().nullable(),
    aprobadaEn: z.iso.datetime().nullable(),
    pagadaEn: z.iso.datetime().nullable(),
    etapa: z.string().nullable().optional(),
    inicio: dia.nullable().optional(),
    fin: dia.nullable().optional(),
    modalidad: z.string().optional(),
    duracionHoras: z.string().nullable().optional(),
    inicioReal: z.iso.datetime().nullable().optional(),
    alcance: z
      .array(
        z.strictObject({
          itemId: z.uuid(),
          descripcion: z.string(),
          unidad: z.string(),
          cantidad: z.string(),
        }),
      )
      .optional()
      .describe('Sin precios del presupuesto (CA-3.1)'),
    direccion: z.string().nullable().optional(),
    horariosPermitidos: z.unknown().optional(),
    bloqueo: z
      .strictObject({
        motivo: z.string(),
        desde: z.iso.datetime(),
        incidenciaId: z
          .uuid()
          .nullable()
          .describe('Incidencia Bloqueo de tarea que la frena (015)'),
        incidenciaVisible: z
          .boolean()
          .describe(
            'Si quien pide la tarea puede abrir esa incidencia: la Arquitecta, su autor o su responsable (015 RF-6)',
          ),
      })
      .nullable()
      .optional(),
    asignacion: z
      .strictObject({
        enviadaEn: z.iso.datetime(),
        respuesta: z.string().nullable(),
        respondidaEn: z.iso.datetime().nullable(),
        motivoRechazo: z.string().nullable(),
        sinMateriales: z.boolean().nullable(),
        pedidos: z.array(pedido),
      })
      .nullable()
      .optional(),
    montoEditado: z.boolean().optional().describe('Solo la Arquitecta'),
    historialAsignaciones: z
      .array(
        z.strictObject({
          id: z.uuid(),
          contratistaId: z.uuid(),
          contratista: z.strictObject(nombreCompleto),
          enviadaEn: z.iso.datetime(),
          respuesta: z.string().nullable(),
          motivoRechazo: z.string().nullable(),
          cerradaEn: z.iso.datetime().nullable(),
          motivoCierre: z.string().nullable(),
        }),
      )
      .optional()
      .describe('Solo la Arquitecta (CA-9.2)'),
    historialEstados: z
      .array(
        z.strictObject({
          de: estadoTarea.nullable(),
          a: estadoTarea,
          motivo: z.string().nullable(),
          fecha: z.iso.datetime(),
        }),
      )
      .optional(),
  }),
  'Detalle de una tarea proyectado por perfil (Constitución II)',
);

const foto = z.object({
  id: z.uuid(),
  nombre: z.string(),
  mime: z.string(),
  bytes: z.number().int(),
  miniatura: z.boolean(),
  tomadaEn: z.iso.datetime(),
  origenFecha: z.enum(['EXIF', 'DISPOSITIVO', 'SERVIDOR']),
  publicada: z.boolean(),
  ubicacion: z
    .strictObject({
      latitud: z.string(),
      longitud: z.string(),
      precisionM: z.number().int().nullable(),
      origen: z.string().nullable(),
    })
    .nullable()
    .optional()
    .describe('Solo para la Arquitecta (CA-6.6)'),
});

export const fotosDeTarea = esquema(
  'FotosDeTarea',
  z.strictObject({
    rondas: z.array(
      z.strictObject({
        id: z.uuid(),
        ronda: z.number().int(),
        tipo: z.enum(['ENTREGA', 'CORRECCION']),
        comentario: z.string(),
        entregadaEn: z.iso.datetime(),
        revision: z
          .strictObject({
            resultado: z.enum(['APROBADA', 'CON_CORRECCIONES']),
            comentario: z.string().nullable(),
            fecha: z.iso.datetime(),
          })
          .nullable(),
        fotos: z.array(foto),
      }),
    ),
    sinEntregar: z.array(foto),
  }),
  'Fotos de la tarea por ronda (RF-5, CA-7.1)',
);

export const entregada = esquema(
  'EntregaDeTarea',
  z.strictObject({
    tareaId: z.uuid(),
    estado: estadoTarea,
    version: z.number().int(),
    ronda: z.number().int(),
  }),
  'Ronda entregada; la tarea queda En revisión',
);

export const aprobada = esquema(
  'TareaAprobada',
  z.strictObject({
    tareaId: z.uuid(),
    estado: estadoTarea,
    version: z.number().int(),
    atrasoDias: z
      .number()
      .int()
      .describe('Días de obra entre el fin planificado y hoy (CA-7.2)'),
    hitoAprobado: z.boolean(),
  }),
  'Tarea aprobada (CA-6.2)',
);

export const galeria = esquema(
  'GaleriaDeObra',
  z.array(
    z.strictObject({
      id: z.uuid(),
      fecha: z.iso.datetime(),
      etapa: z.strictObject({ id: z.uuid(), nombre: z.string() }).nullable(),
      contratista: z
        .strictObject({
          id: z.uuid(),
          nombre: z.string(),
          apellido: z.string(),
          tieneFoto: z.boolean(),
        })
        .nullable(),
      miniatura: z.boolean(),
    }),
  ),
  'Fotos publicadas de la obra (RF-10); sin tarea, monto ni ubicación',
);

export const etapasDeGaleria = esquema(
  'EtapasDeGaleria',
  z.array(z.strictObject({ id: z.uuid(), nombre: z.string() })),
  'Etapas de la obra con fotos publicadas, en su orden (CA-10.1)',
);

export const aPagar = esquema(
  'TareasAPagar',
  z.array(
    z.strictObject({
      tareaId: z.uuid(),
      titulo: z.string(),
      obra: z.strictObject({ id: z.uuid(), nombre: z.string() }),
      contratista: z
        .strictObject({
          id: z.uuid(),
          nombre: z.string(),
          apellido: z.string(),
        })
        .nullable(),
      monto: z.string(),
      aprobadaEn: z.iso.datetime().nullable(),
    }),
  ),
  'Tareas aprobadas a pagar (CA-6.2)',
);

export const tareasDeObra = esquema(
  'TareasDeObra',
  z.array(
    z.strictObject({
      id: z.uuid(),
      titulo: z.string(),
      estado: estadoTarea,
      etapaId: z.uuid(),
      contratista: z
        .strictObject({
          id: z.uuid(),
          nombre: z.string(),
          apellido: z.string(),
        })
        .nullable(),
      monto: z.string().nullable(),
      inicio: z.iso.date().nullable(),
      fin: z.iso.date().nullable(),
      inicioReal: z.iso.datetime().nullable(),
      aprobadaEn: z.iso.datetime().nullable(),
      ronda: z.number().int(),
    }),
  ),
  'Tareas de la obra por estado (plan §6); Administración, solo aprobadas o pagadas',
);
