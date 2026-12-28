// Spec 010 (H24): legajos de prueba directo en la base. Un contratista nace con
// el legajo completo y vigente para que la habilitación real no cambie los e2e
// de la 006 a la 009; los e2e de legajos arman los casos con estos helpers.
import { randomUUID } from 'node:crypto';
import type { TipoDocumentoLegajo } from '../../../src/generated/prisma/enums.js';
import type { Contexto } from './app-de-prueba.js';

/** Vencimiento lejano: vigente para cualquier `RelojFalso` razonable. */
export const VENCIMIENTO_LEJANO = '2099-12-31';

/** Datos válidos (CBU con dígitos verificadores, CUIT módulo 11). */
export const DATOS_LEGAJO = {
  dni: '12345678',
  fechaNacimiento: '1985-04-12',
  cuit: '20123456786',
  condicionIva: 'MONOTRIBUTO',
  banco: 'Banco de pruebas',
  cbu: '2850590940090418135201',
  zona: 'Zona de pruebas',
  cantidadAyudantes: 0,
} as const;

const TIPOS: readonly TipoDocumentoLegajo[] = [
  'ART',
  'SEGURO_RC',
  'ANTECEDENTES',
];

const fecha = (dia: string) => new Date(`${dia}T00:00:00.000Z`);

/** Rubro compartido que sirve de gremio por defecto (H3). */
export async function gremioDePrueba(ctx: Contexto) {
  return ctx.prisma.rubro.upsert({
    where: { nombre: 'Gremio de pruebas (legajos)' },
    update: {},
    create: {
      nombre: 'Gremio de pruebas (legajos)',
      etapaDefecto: 'Obra gruesa',
    },
  });
}

/** Fila en `archivos` (sin bytes en el almacenamiento), como otros fixtures. */
export async function archivoDePrueba(
  ctx: Contexto,
  datos: {
    entidad: string;
    entidadId: string;
    subidoPorId: string;
    mime?: string;
    nombre?: string;
  },
) {
  return ctx.prisma.archivo.create({
    data: {
      entidad: datos.entidad,
      entidadId: datos.entidadId,
      storageKey: `pruebas/${datos.entidad}/${randomUUID()}`,
      nombre: datos.nombre ?? 'documento.pdf',
      mime: datos.mime ?? 'application/pdf',
      bytes: 10,
      subidoPorId: datos.subidoPorId,
    },
  });
}

/** Legajo vacío (como el `crearVacio` del alta o la migración). */
export async function legajoVacio(ctx: Contexto, usuarioId: string) {
  return ctx.prisma.legajo.upsert({
    where: { usuarioId },
    update: {},
    create: { usuarioId },
  });
}

/**
 * Documento de un legajo o de un ayudante. Si es actual (por defecto), el
 * anterior de esa persona y ese tipo deja de serlo (no se borra).
 */
export async function documento(
  ctx: Contexto,
  legajoId: string,
  datos: {
    tipo: TipoDocumentoLegajo;
    vencimiento?: string;
    ayudanteId?: string | null;
    actual?: boolean;
    cargadoPor: string;
  },
) {
  const actual = datos.actual ?? true;
  const ayudanteId = datos.ayudanteId ?? null;
  const archivo = await archivoDePrueba(ctx, {
    entidad: 'legajo-documento',
    entidadId: legajoId,
    subidoPorId: datos.cargadoPor,
  });
  if (actual) {
    await ctx.prisma.documentoLegajo.updateMany({
      where: { legajoId, ayudanteId, tipo: datos.tipo, actual: true },
      data: { actual: false },
    });
  }
  return ctx.prisma.documentoLegajo.create({
    data: {
      legajoId,
      ayudanteId,
      tipo: datos.tipo,
      archivoId: archivo.id,
      vencimiento: fecha(datos.vencimiento ?? VENCIMIENTO_LEJANO),
      actual,
      cargadoPor: datos.cargadoPor,
    },
  });
}

/** Ayudante (sin cuenta, CA-2.2) con su ART, salvo `art: null`. */
export async function ayudante(
  ctx: Contexto,
  legajoId: string,
  datos: {
    cargadoPor: string;
    nombre?: string;
    dni?: string;
    art?: string | null;
    baja?: boolean;
  },
) {
  const a = await ctx.prisma.ayudante.create({
    data: {
      contratistaLegajoId: legajoId,
      nombre: datos.nombre ?? 'Ayudante De prueba',
      dni: datos.dni ?? '23456789',
      bajaEn: datos.baja ? new Date() : null,
      bajaPor: datos.baja ? datos.cargadoPor : null,
    },
  });
  if (datos.art !== null) {
    await documento(ctx, legajoId, {
      tipo: 'ART',
      ayudanteId: a.id,
      vencimiento: datos.art,
      cargadoPor: datos.cargadoPor,
    });
  }
  return a;
}

/**
 * Legajo completo y vigente de un contratista (H24): todos los campos de
 * completitud, teléfono en la cuenta si no tenía, al menos un gremio, foto y
 * los tres documentos actuales. `perfil: 'DISENADOR'` omite gremios, zona,
 * ayudantes y documentos (CA-1.4).
 */
export async function legajoCompleto(
  ctx: Contexto,
  usuarioId: string,
  opciones: {
    perfil?: 'CONTRATISTA' | 'DISENADOR';
    gremioIds?: string[];
    vencimiento?: string;
  } = {},
) {
  const contratista = (opciones.perfil ?? 'CONTRATISTA') === 'CONTRATISTA';
  await ctx.prisma.usuario.updateMany({
    where: { id: usuarioId, telefono: null },
    data: {
      telefono: `+54911${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
    },
  });
  const base = await legajoVacio(ctx, usuarioId);
  const foto = await archivoDePrueba(ctx, {
    entidad: 'legajo-foto',
    entidadId: base.id,
    subidoPorId: usuarioId,
    mime: 'image/jpeg',
    nombre: 'foto.jpg',
  });
  const legajo = await ctx.prisma.legajo.update({
    where: { id: base.id },
    data: {
      dni: DATOS_LEGAJO.dni,
      fechaNacimiento: fecha(DATOS_LEGAJO.fechaNacimiento),
      fotoArchivoId: foto.id,
      cuit: DATOS_LEGAJO.cuit,
      condicionIva: DATOS_LEGAJO.condicionIva,
      banco: DATOS_LEGAJO.banco,
      cbu: DATOS_LEGAJO.cbu,
      ...(contratista && {
        zona: DATOS_LEGAJO.zona,
        cantidadAyudantes: DATOS_LEGAJO.cantidadAyudantes,
      }),
    },
  });
  if (!contratista) return legajo;

  const gremioIds = opciones.gremioIds ?? [(await gremioDePrueba(ctx)).id];
  await ctx.prisma.legajoGremio.createMany({
    data: gremioIds.map((rubroId) => ({ legajoId: legajo.id, rubroId })),
    skipDuplicates: true,
  });
  for (const tipo of TIPOS) {
    await documento(ctx, legajo.id, {
      tipo,
      vencimiento: opciones.vencimiento,
      cargadoPor: usuarioId,
    });
  }
  return legajo;
}
