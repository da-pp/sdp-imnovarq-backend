// Apoyo de los e2e de la spec 008: obra con diseño, subidas tus y acciones.
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { Contexto } from './app-de-prueba.js';
import { crearUsuario } from './datos.js';
import { apiObras } from './obras.js';
import { iniciarSesion, type Sesion, sesionComo } from './sesion.js';

const API = '/api/v1';
const TUS = { 'Tus-Resumable': '1.0.0' };
const b64 = (v: string) => Buffer.from(v).toString('base64');
const ruta = (location: string) => location.slice(location.indexOf('/api/v1/'));

/** PNG chico de `ancho` × `alto`. */
export const png = (ancho = 8, alto = 8) =>
  sharp({
    create: { width: ancho, height: alto, channels: 3, background: '#c0c0c0' },
  })
    .png()
    .toBuffer();

/** JPEG con EXIF: orientación 6 (90°) y ubicación, para ver que se limpian. */
export const jpegConExif = () =>
  sharp({
    create: { width: 40, height: 20, channels: 3, background: '#808080' },
  })
    .jpeg()
    .withMetadata({
      orientation: 6,
      exif: {
        IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '34/1 35/1 0/1' },
      },
    })
    .toBuffer();

/** PDF mínimo válido con `n` páginas. */
export function pdf(n = 1): Buffer {
  const objetos: string[] = [];
  const kids = Array.from({ length: n }, (_, i) => `${3 + i} 0 R`).join(' ');
  objetos.push('<< /Type /Catalog /Pages 2 0 R >>');
  objetos.push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  for (let i = 0; i < n; i++)
    objetos.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] >>');
  let cuerpo = '%PDF-1.4\n';
  const offsets: number[] = [];
  objetos.forEach((o, i) => {
    offsets.push(Buffer.byteLength(cuerpo, 'latin1'));
    cuerpo += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(cuerpo, 'latin1');
  cuerpo += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets)
    cuerpo += `${String(off).padStart(10, '0')} 00000 n \n`;
  cuerpo += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(cuerpo, 'latin1');
}

/** DWG de mentira: alcanza con la firma. */
export const dwg = (bytes = 2048) => {
  const b = Buffer.alloc(bytes, 0x20);
  b.write('AC1032', 0, 'latin1');
  return b;
};

export function apiDiseno(ctx: Contexto, arq: Sesion, adm: Sesion) {
  const obras = apiObras(ctx, arq, adm);

  const post = (r: string, cuerpo: object, s: Sesion) =>
    ctx.http().post(`${API}${r}`).set(s.auth).send(cuerpo);
  const get = (r: string, s: Sesion) =>
    ctx.http().get(`${API}${r}`).set(s.auth);

  /**
   * Obra con diseño, su Diseñador y un checklist completo con los ambientes
   * pedidos (un ítem por ambiente).
   */
  async function obraConDiseno(
    ambientes: string[] = ['Cocina', 'Baño'],
    opciones: { checklistPendiente?: string[] } = {},
  ) {
    const o = await obras.obraCreada();
    const dis = await sesionComo(ctx, 'DISENADOR');
    await ctx.prisma.obra.update({
      where: { id: o.obra!.id },
      data: { disenadorId: dis.usuarioId, tieneDiseno: true },
    });
    await ctx.prisma.itemChecklist.deleteMany({
      where: { obraId: o.obra!.id },
    });
    for (const ambiente of ambientes)
      await ctx.prisma.itemChecklist.create({
        data: {
          obraId: o.obra!.id,
          ambiente,
          concepto: `Mesada de ${ambiente}`,
          estado: opciones.checklistPendiente?.includes(ambiente)
            ? 'PENDIENTE'
            : 'COMPLETO',
        },
      });
    return { ...o, obra: o.obra!, dis };
  }

  /** Contacto adicional del cliente con el permiso pedido. */
  async function contacto(
    clienteId: string,
    permiso: 'SOLO_LECTURA' | 'COMPLETO',
  ) {
    const u = await crearUsuario(ctx, { perfil: 'CONTACTO' });
    await ctx.prisma.contactoAdicional.create({
      data: { usuarioId: u.id, clienteId, permiso },
    });
    return iniciarSesion(ctx, u.email);
  }

  const crear = (
    obraId: string,
    ambiente: string,
    s: Sesion,
    extra: object = {},
  ) =>
    post(
      `/obras/${obraId}/diseno/versiones`,
      { id: randomUUID(), ambiente, titulo: `Propuesta ${ambiente}`, ...extra },
      s,
    );

  const versionDe = async (vid: string) =>
    (await ctx.prisma.versionDiseno.findUniqueOrThrow({ where: { id: vid } }))
      .version;

  /** Acción sobre la versión con su `version` vigente. */
  async function accion(vid: string, que: string, s: Sesion, extra = {}) {
    return post(
      `/diseno/versiones/${vid}/${que}`,
      { version: await versionDe(vid), ...extra },
      s,
    );
  }

  function iniciar(
    entidad: string,
    entidadId: string,
    s: Sesion,
    largo: number,
    meta: { nombre: string; tipo: string; archivoId?: string },
  ) {
    const m = { entidad, entidadId, ...meta };
    return ctx
      .http()
      .post(`${API}/archivos/subidas`)
      .set(s.auth)
      .set(TUS)
      .set('Upload-Length', String(largo))
      .set(
        'Upload-Metadata',
        Object.entries(m)
          .map(([k, v]) => `${k} ${b64(v)}`)
          .join(','),
      );
  }

  const trozo = (location: string, s: Sesion, desde: number, b: Buffer) =>
    ctx
      .http()
      .patch(ruta(location))
      .set(s.auth)
      .set(TUS)
      .set('Upload-Offset', String(desde))
      .set('Content-Type', 'application/offset+octet-stream')
      .send(b);

  /** Sube entero; devuelve el status final (204 si se registró). */
  async function subir(
    entidad: string,
    entidadId: string,
    s: Sesion,
    contenido: Buffer,
    meta: { nombre: string; tipo: string; archivoId?: string },
  ) {
    const ini = await iniciar(entidad, entidadId, s, contenido.length, meta);
    if (ini.status !== 201) return ini;
    return trozo(ini.headers.location, s, 0, contenido);
  }

  /** Archivo subido a la versión (id del Archivo), por nombre. */
  const archivoDe = async (vid: string, nombre: string) =>
    (
      await ctx.prisma.archivoVersionDiseno.findFirstOrThrow({
        where: { versionId: vid, archivo: { nombre } },
      })
    ).archivoId;

  async function subirAVersion(
    vid: string,
    s: Sesion,
    contenido?: Buffer,
    meta = { nombre: 'planta.png', tipo: 'image/png' },
  ) {
    const r = await subir(
      'diseno-version',
      vid,
      s,
      contenido ?? (await png(100, 50)),
      meta,
    );
    expect(r.status, r.text).toBe(204);
    return archivoDe(vid, meta.nombre);
  }

  /** v1 del ambiente con un PNG, publicada por Dis (Por liberar). */
  async function v1PorLiberar(
    o: { obra: { id: string }; dis: Sesion },
    ambiente = 'Cocina',
  ) {
    const c = await crear(o.obra.id, ambiente, o.dis);
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const vid = c.body.id as string;
    const archivoId = await subirAVersion(vid, o.dis);
    const p = await accion(vid, 'publicar', o.dis);
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.estado).toBe('POR_LIBERAR');
    return { vid, archivoId };
  }

  /** v1 liberada por la Arquitecta: el cliente ya la ve. */
  async function v1Publicada(
    o: { obra: { id: string }; dis: Sesion },
    ambiente = 'Cocina',
  ) {
    const v = await v1PorLiberar(o, ambiente);
    const l = await accion(v.vid, 'liberar', arq);
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    return v;
  }

  /** Nueva versión (v ≥ 2) publicada directo, con lo que resuelve. */
  async function siguiente(
    o: { obra: { id: string }; dis: Sesion },
    ambiente: string,
    resuelve: string[] = [],
  ) {
    const c = await crear(o.obra.id, ambiente, o.dis);
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const vid = c.body.id as string;
    const archivoId = await subirAVersion(vid, o.dis);
    const p = await accion(vid, 'publicar', o.dis, { resuelve });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    return { vid, archivoId, respuesta: p };
  }

  /** Marcador del cliente (o la Arquitecta, interno) en el centro del archivo. */
  const marcar = (
    vid: string,
    archivoId: string,
    s: Sesion,
    extra: object = {},
  ) =>
    post(
      `/diseno/versiones/${vid}/marcadores`,
      {
        id: randomUUID(),
        archivoId,
        x: 0.5,
        y: 0.5,
        texto: 'Más luz acá',
        ...extra,
      },
      s,
    );

  const marcadorVersion = async (mid: string) =>
    (await ctx.prisma.marcadorDiseno.findUniqueOrThrow({ where: { id: mid } }))
      .version;

  async function observacion(
    mid: string,
    accion: string,
    s: Sesion,
    extra: object = {},
  ) {
    return post(
      `/diseno/marcadores/${mid}/transiciones`,
      { version: await marcadorVersion(mid), accion, ...extra },
      s,
    );
  }

  /** v publicada y marcada lista para aprobar; el cliente la aprueba. */
  async function aprobarAmbiente(
    o: { obra: { id: string }; dis: Sesion; cliente: Sesion },
    ambiente: string,
  ) {
    const { vid } = await v1Publicada(o, ambiente);
    const l = await accion(vid, 'lista-para-aprobar', o.dis);
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    const a = await accion(vid, 'aprobar', o.cliente, { confirmo: true });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    return { vid, respuesta: a };
  }

  return {
    ...obras,
    post,
    get,
    obraConDiseno,
    contacto,
    crear,
    accion,
    iniciar,
    subir,
    subirAVersion,
    archivoDe,
    v1PorLiberar,
    v1Publicada,
    siguiente,
    marcar,
    observacion,
    aprobarAmbiente,
  };
}
