// Spec 010 (H24): legajos de prueba directo en la base. Un contratista nace con
// el legajo completo y vigente para que la habilitación real no cambie los e2e
// de la 006 a la 009; los e2e de legajos arman los casos con estos helpers.
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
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

const API = '/api/v1';
const TUS = { 'Tus-Resumable': '1.0.0' };
const b64 = (v: string) => Buffer.from(v).toString('base64');
const rutaTus = (location: string) =>
  location.slice(location.indexOf('/api/v1/'));

/** PDF mínimo para documentos (CA-1.2). */
export const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n',
);

/** Día de hoy en Argentina, "AAAA-MM-DD", corrido `dias` días. */
export function diaArgentina(dias = 0): string {
  const hoy = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(new Date());
  const d = new Date(`${hoy}T00:00:00Z`);
  return new Date(d.getTime() + dias * 86_400_000).toISOString().slice(0, 10);
}

type SesionMinima = { auth: { Authorization: string } };

/** Acciones de los e2e de legajos por la API (spec 010). */
export function apiLegajos(ctx: Contexto) {
  const get = (ruta: string, s: SesionMinima) =>
    ctx.http().get(`${API}${ruta}`).set(s.auth);
  const post = (ruta: string, cuerpo: object, s: SesionMinima) =>
    ctx.http().post(`${API}${ruta}`).set(s.auth).send(cuerpo);
  const patch = (ruta: string, cuerpo: object, s: SesionMinima) =>
    ctx.http().patch(`${API}${ruta}`).set(s.auth).send(cuerpo);

  const legajoDe = (usuarioId: string) =>
    ctx.prisma.legajo.findUniqueOrThrow({ where: { usuarioId } });
  const versionLegajo = async (legajoId: string) =>
    (await ctx.prisma.legajo.findUniqueOrThrow({ where: { id: legajoId } }))
      .version;
  const versionAyudante = async (ayudanteId: string) =>
    (await ctx.prisma.ayudante.findUniqueOrThrow({ where: { id: ayudanteId } }))
      .version;

  /** PATCH /legajos/:id con la versión vigente. */
  const editar = async (legajoId: string, cuerpo: object, s: SesionMinima) =>
    patch(
      `/legajos/${legajoId}`,
      { version: await versionLegajo(legajoId), ...cuerpo },
      s,
    );

  /** Sube un archivo entero por tus; devuelve la respuesta final y el id. */
  async function subir(
    entidad: string,
    entidadId: string,
    s: SesionMinima,
    contenido: Buffer,
    meta: { nombre: string; tipo: string },
  ) {
    const archivoId = randomUUID();
    const m = { entidad, entidadId, archivoId, ...meta };
    const ini = await ctx
      .http()
      .post(`${API}/archivos/subidas`)
      .set(s.auth)
      .set(TUS)
      .set('Upload-Length', String(contenido.length))
      .set(
        'Upload-Metadata',
        Object.entries(m)
          .map(([k, v]) => `${k} ${b64(v)}`)
          .join(','),
      );
    if (ini.status !== 201) return { res: ini, archivoId };
    const res = await ctx
      .http()
      .patch(rutaTus(ini.headers.location))
      .set(s.auth)
      .set(TUS)
      .set('Upload-Offset', '0')
      .set('Content-Type', 'application/offset+octet-stream')
      .send(contenido);
    return { res, archivoId };
  }

  const jpeg = () =>
    sharp({
      create: { width: 8, height: 8, channels: 3, background: '#808080' },
    })
      .jpeg()
      .toBuffer();

  /** Foto del legajo por tus (devuelve el id del archivo). */
  async function subirFoto(legajoId: string, s: SesionMinima) {
    const { res, archivoId } = await subir(
      'legajo-foto',
      legajoId,
      s,
      await jpeg(),
      { nombre: 'foto.jpg', tipo: 'image/jpeg' },
    );
    if (res.status !== 204) throw new Error(`foto: ${res.status} ${res.text}`);
    return archivoId;
  }

  /** Documento PDF por tus (devuelve el id del archivo). */
  async function subirDocumento(legajoId: string, s: SesionMinima) {
    const { res, archivoId } = await subir(
      'legajo-documento',
      legajoId,
      s,
      PDF,
      { nombre: 'art.pdf', tipo: 'application/pdf' },
    );
    if (res.status !== 204)
      throw new Error(`documento: ${res.status} ${res.text}`);
    return archivoId;
  }

  /** Sube y registra un documento; devuelve la respuesta del POST. */
  async function cargarDocumento(
    legajoId: string,
    s: SesionMinima,
    datos: {
      tipo: TipoDocumentoLegajo;
      vencimiento?: string;
      ayudanteId?: string;
    },
  ) {
    const archivoId = await subirDocumento(legajoId, s);
    return post(
      `/legajos/${legajoId}/documentos`,
      {
        id: randomUUID(),
        tipo: datos.tipo,
        archivoId,
        vencimiento: datos.vencimiento ?? VENCIMIENTO_LEJANO,
        ...(datos.ayudanteId && { ayudanteId: datos.ayudanteId }),
      },
      s,
    );
  }

  return {
    get,
    post,
    patch,
    legajoDe,
    versionLegajo,
    versionAyudante,
    editar,
    subir,
    jpeg,
    subirFoto,
    subirDocumento,
    cargarDocumento,
  };
}
