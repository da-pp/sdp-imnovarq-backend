// Spec 010: esquemas de respuesta (OpenAPI) de legajos, ayudantes y cambios de CBU.
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';

const dia = z.iso.date();
const instante = z.iso.datetime();
const tipoDocumento = z.enum(['ART', 'SEGURO_RC', 'ANTECEDENTES']);
const motivo = z.enum([
  'LEGAJO_INCOMPLETO',
  'ART_VENCIDA',
  'SEGURO_VENCIDO',
  'ANTECEDENTES_VENCIDOS',
]);
const perfil = z.enum(['CONTRATISTA', 'DISENADOR']);
const gremio = z.strictObject({ id: z.uuid(), nombre: z.string() });

const cuenta = z.strictObject({
  id: z.uuid(),
  nombre: z.string(),
  apellido: z.string(),
  email: z.string(),
  telefono: z.string().nullable(),
  perfil,
  estado: z.string(),
});

const habilitacion = {
  faltantes: z
    .array(z.string())
    .describe('Campos o documentos que faltan para completar el legajo'),
  habilitado: z
    .boolean()
    .nullable()
    .describe('Habilitado hoy para recibir tareas; null para diseñadores'),
  motivos: z.array(motivo),
};

const historial = z
  .strictObject({
    obras: z.number().int().describe('Obras con alguna tarea suya aprobada'),
    tareasRealizadas: z.number().int().describe('Tareas aprobadas que entregó'),
    pctCorrecciones: z
      .string()
      .nullable()
      .describe('% de tareas entregadas con correcciones (007 CA-7.2)'),
    diasAtraso: z.number().int().describe('Días de atraso acumulados'),
  })
  .nullable()
  .describe(
    'Historial (CA-5.1), con los mismos números que los candidatos; null para diseñadores',
  );

const base = {
  id: z.uuid(),
  version: z.number().int(),
  usuario: cuenta,
  tieneFoto: z.boolean(),
  nombreFantasia: z.string().nullable(),
  condicionIva: z.enum(['MONOTRIBUTO', 'RESPONSABLE_INSCRIPTO']).nullable(),
  banco: z.string().nullable(),
  gremios: z.array(gremio),
  zona: z.string().nullable(),
  cantidadAyudantes: z.number().int().nullable(),
  ...habilitacion,
  historial,
};

const documentoBase = {
  id: z.uuid(),
  tipo: tipoDocumento,
  vencimiento: dia,
  vigente: z.boolean(),
};
const documentoCompleto = z.strictObject({
  ...documentoBase,
  archivo: z.strictObject({ nombre: z.string(), mime: z.string() }),
});
const documentoSinArchivo = z.strictObject(documentoBase);

const ayudanteBase = {
  id: z.uuid(),
  nombre: z.string(),
  tieneFoto: z.boolean(),
  activo: z.boolean(),
  bajaEn: instante.nullable(),
  art: z
    .strictObject({ id: z.uuid(), vencimiento: dia, vigente: z.boolean() })
    .nullable(),
  version: z.number().int(),
};
const ayudanteCompleto = z.strictObject({ ...ayudanteBase, dni: z.string() });
const ayudanteSinDni = z.strictObject(ayudanteBase);

const cambioCbuBase = z.strictObject({
  id: z.uuid(),
  legajoId: z.uuid(),
  cbuAnterior: z.string().nullable(),
  aliasAnterior: z.string().nullable(),
  cbuNuevo: z.string().nullable(),
  aliasNuevo: z.string().nullable(),
  estado: z.enum(['PENDIENTE', 'CONFIRMADO', 'RECHAZADO']),
  solicitadoPor: z.uuid(),
  solicitadoEn: instante,
  resueltoPor: z.uuid().nullable(),
  resueltoEn: instante.nullable(),
  motivoRechazo: z.string().nullable(),
});

export const cambioCbu = esquema(
  'CambioCbu',
  cambioCbuBase,
  'Cambio de CBU o alias, con los valores completos (CA-4.2)',
);

export const cambiosCbu = esquema(
  'CambiosCbu',
  z.array(
    cambioCbuBase.extend({
      usuario: z.strictObject({
        id: z.uuid(),
        nombre: z.string(),
        apellido: z.string(),
      }),
    }),
  ),
  'Cambios de CBU para Administración (CA-4.2)',
);

export const legajoCompleto = esquema(
  'LegajoCompleto',
  z.strictObject({
    ...base,
    dni: z.string().nullable(),
    fechaNacimiento: dia.nullable(),
    cuit: z.string().nullable(),
    cbu: z.string().nullable(),
    alias: z.string().nullable(),
    documentos: z.array(documentoCompleto),
    ayudantes: z.array(ayudanteCompleto),
    cambioCbuPendiente: cambioCbuBase.nullable(),
  }),
  'Legajo con datos sensibles: Administración y el titular (CA-1.1)',
);

export const legajoParaArquitecta = esquema(
  'LegajoParaArquitecta',
  z.strictObject({
    ...base,
    documentos: z.array(documentoSinArchivo),
    ayudantes: z.array(ayudanteSinDni),
    calificacion: z
      .string()
      .nullable()
      .describe('Promedio de calidad, puntualidad y limpieza (CA-5.2)'),
  }),
  'Legajo para la Arquitecta: sin DNI, CUIT, CBU, alias ni fecha de nacimiento (CA-1.7)',
);

export const legajo = esquema(
  'Legajo',
  z.union([legajoCompleto, legajoParaArquitecta]),
  'Legajo según quién lo lee (plan 010 §6.5)',
);

export const gremios = esquema(
  'GremiosLegajo',
  z.array(gremio),
  'Rubros del catálogo que se pueden elegir como gremios del legajo (N-041)',
);

export const resumenesLegajo = esquema(
  'ResumenesLegajo',
  z.array(
    z.strictObject({
      id: z.uuid(),
      usuario: cuenta.omit({ telefono: true }),
      gremios: z.array(gremio),
      ...habilitacion,
      documentos: z
        .array(
          z.strictObject({
            id: z.uuid(),
            tipo: tipoDocumento,
            vencimiento: dia,
            vencido: z.boolean(),
            ayudante: z
              .strictObject({ id: z.uuid(), nombre: z.string() })
              .nullable(),
          }),
        )
        .describe('Documentos vencidos o por vencer (también de ayudantes)'),
    }),
  ),
  'Legajos con su habilitación de hoy y lo pendiente (CA-1.6)',
);

export const ayudante = esquema(
  'Ayudante',
  ayudanteCompleto,
  'Ayudante de un contratista, sin cuenta (CA-2.1, CA-2.2)',
);
