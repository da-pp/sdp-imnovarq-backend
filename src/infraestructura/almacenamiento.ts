import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  access,
  copyFile,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { drive, type drive_v3 } from '@googleapis/drive';
import { ConfigService } from '@nestjs/config';
import { GoogleAuth } from 'google-auth-library';
import { type AlmacenamientoPort, ArchivoAusente } from '../common/puertos.js';
import { tipar } from '../config/configuracion.module.js';

type Nuevo = {
  nombre: string;
  tipo: string;
  contenido: Buffer;
  carpeta?: string;
};

const extension = (nombre: string) => {
  const e = nombre.includes('.') ? nombre.split('.').pop()! : '';
  return /^[a-z0-9]{1,10}$/i.test(e) ? e.toLowerCase() : 'bin';
};

/** Traduce "no existe" del disco (ENOENT) o de Drive (404) a `ArchivoAusente`. */
async function siEsta<T>(leer: () => Promise<T>): Promise<T> {
  try {
    return await leer();
  } catch (e) {
    const x = e as { code?: unknown; status?: unknown };
    if (
      x?.code === 'ENOENT' ||
      Number(x?.code) === 404 ||
      Number(x?.status) === 404
    )
      throw new ArchivoAusente();
    throw e;
  }
}

const carpetaSegura = (c: string) => c.replace(/[^a-zA-Z0-9_-]/g, '_');

/** Disco local (VPS). La key es la ruta relativa a ALMACENAMIENTO_DIR. */
export class AlmacenamientoLocal implements AlmacenamientoPort {
  private readonly raiz: string;

  constructor(config: ConfigService) {
    this.raiz = resolve(
      tipar(config).get('ALMACENAMIENTO_DIR', { infer: true }),
    );
  }

  /** La key nunca sale de la raíz (viene de la base, pero por las dudas). */
  private ruta(key: string): string {
    const r = resolve(this.raiz, key);
    if (!r.startsWith(this.raiz + sep)) throw new Error('Key inválida');
    return r;
  }

  async guardar(archivo: Nuevo): Promise<{ key: string }> {
    const nombre = `${randomUUID()}.${extension(archivo.nombre)}`;
    const key = archivo.carpeta
      ? `${carpetaSegura(archivo.carpeta)}/${nombre}`
      : nombre;
    const r = this.ruta(key);
    await mkdir(dirname(r), { recursive: true });
    await writeFile(r, archivo.contenido);
    return { key };
  }

  async descargar(key: string): Promise<Buffer> {
    const r = this.ruta(key);
    return siEsta(() => readFile(r));
  }

  async guardarDesdeRuta(archivo: Omit<Nuevo, 'contenido'> & { ruta: string }) {
    const nombre = `${randomUUID()}.${extension(archivo.nombre)}`;
    const key = archivo.carpeta
      ? `${carpetaSegura(archivo.carpeta)}/${nombre}`
      : nombre;
    const r = this.ruta(key);
    await mkdir(dirname(r), { recursive: true });
    await copyFile(archivo.ruta, r);
    return { key };
  }

  /** Falla antes de crear el stream si el archivo no existe (ENOENT, N-041). */
  async abrir(key: string): Promise<NodeJS.ReadableStream> {
    const r = this.ruta(key);
    await siEsta(() => access(r));
    return createReadStream(r);
  }

  async borrar(key: string): Promise<void> {
    await rm(this.ruta(key), { force: true });
  }

  async mover(key: string, carpeta: string): Promise<{ key: string }> {
    const destino = `${carpetaSegura(carpeta)}/${basename(key)}`;
    const r = this.ruta(destino);
    await mkdir(dirname(r), { recursive: true });
    await rename(this.ruta(key), r);
    return { key: destino };
  }
}

/**
 * Google Drive con cuenta de servicio (D-011): debajo de la carpeta raíz, una
 * subcarpeta por cliente u obra. La key es el id del archivo en Drive; nunca
 * se exponen enlaces: las descargas pasan por la API.
 */
export class AlmacenamientoDrive implements AlmacenamientoPort {
  private readonly api: drive_v3.Drive;
  private readonly raiz: string;
  private readonly carpetas = new Map<string, Promise<string>>();

  constructor(config: ConfigService) {
    const c = tipar(config);
    this.raiz = c.get('GOOGLE_DRIVE_CARPETA', { infer: true })!;
    const auth = new GoogleAuth({
      keyFile: c.get('GOOGLE_DRIVE_CREDENCIALES', { infer: true }),
      scopes: ['https://www.googleapis.com/auth/drive'],
    });
    this.api = drive({ version: 'v3', auth });
  }

  /** Id de la subcarpeta; la crea si no existe. Cacheada por proceso. */
  private carpeta(nombre?: string): Promise<string> {
    if (!nombre) return Promise.resolve(this.raiz);
    const n = carpetaSegura(nombre);
    let id = this.carpetas.get(n);
    if (!id) {
      id = this.buscarOCrear(n).catch((e) => {
        this.carpetas.delete(n);
        throw e;
      });
      this.carpetas.set(n, id);
    }
    return id;
  }

  private async buscarOCrear(nombre: string): Promise<string> {
    const { data } = await this.api.files.list({
      q: `'${this.raiz}' in parents and name = '${nombre}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: 'files(id)',
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    const existente = data.files?.[0]?.id;
    if (existente) return existente;
    const creada = await this.api.files.create({
      requestBody: {
        name: nombre,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [this.raiz],
      },
      fields: 'id',
      supportsAllDrives: true,
    });
    return creada.data.id!;
  }

  async guardar(archivo: Nuevo): Promise<{ key: string }> {
    const { data } = await this.api.files.create({
      requestBody: {
        name: `${randomUUID()}.${extension(archivo.nombre)}`,
        parents: [await this.carpeta(archivo.carpeta)],
      },
      media: { mimeType: archivo.tipo, body: Readable.from(archivo.contenido) },
      fields: 'id',
      supportsAllDrives: true,
    });
    if (!data.id) throw new Error('Drive no devolvió el id del archivo');
    return { key: data.id };
  }

  async guardarDesdeRuta(archivo: Omit<Nuevo, 'contenido'> & { ruta: string }) {
    const { data } = await this.api.files.create({
      requestBody: {
        name: `${randomUUID()}.${extension(archivo.nombre)}`,
        parents: [await this.carpeta(archivo.carpeta)],
      },
      media: { mimeType: archivo.tipo, body: createReadStream(archivo.ruta) },
      fields: 'id',
      supportsAllDrives: true,
    });
    if (!data.id) throw new Error('Drive no devolvió el id del archivo');
    return { key: data.id };
  }

  async abrir(key: string): Promise<NodeJS.ReadableStream> {
    const res = await siEsta(() =>
      this.api.files.get(
        { fileId: key, alt: 'media', supportsAllDrives: true },
        { responseType: 'stream' },
      ),
    );
    return res.data as NodeJS.ReadableStream;
  }

  async descargar(key: string): Promise<Buffer> {
    const res = await siEsta(() =>
      this.api.files.get(
        { fileId: key, alt: 'media', supportsAllDrives: true },
        { responseType: 'arraybuffer' },
      ),
    );
    return Buffer.from(res.data as ArrayBuffer);
  }

  async borrar(key: string): Promise<void> {
    try {
      await this.api.files.delete({ fileId: key, supportsAllDrives: true });
    } catch (e) {
      if ((e as { code?: number }).code !== 404) throw e;
    }
  }

  async mover(key: string, carpeta: string): Promise<{ key: string }> {
    const { data } = await this.api.files.get({
      fileId: key,
      fields: 'parents',
      supportsAllDrives: true,
    });
    await this.api.files.update({
      fileId: key,
      addParents: await this.carpeta(carpeta),
      removeParents: (data.parents ?? []).join(','),
      supportsAllDrives: true,
    });
    return { key };
  }
}

/** Drive si hay carpeta configurada; si no, disco local. */
export function almacenamiento(config: ConfigService): AlmacenamientoPort {
  return tipar(config).get('GOOGLE_DRIVE_CARPETA', { infer: true })
    ? new AlmacenamientoDrive(config)
    : new AlmacenamientoLocal(config);
}
