import { open, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileStore } from '@tus/file-store';
import { Server, type ServerOptions } from '@tus/server';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { tipar } from '../../config/configuracion.module.js';
import { PREFIJO_API } from '../../configurar-app.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { PermisosGuard } from '../permisos/permisos.guard.js';
import { ArchivosService, ENTIDADES } from './archivos.service.js';
import { limiteDe, RegistroEntidadesArchivo } from './registro.js';
import {
  TAMANO_MAXIMO,
  TIPOS_PERMITIDOS,
  tipoDeModelo,
  tipoReal,
} from './tipos.js';

type PedidoTus = Parameters<NonNullable<ServerOptions['onUploadCreate']>>[0];
type Upload = Parameters<NonNullable<ServerOptions['onUploadCreate']>>[1];

/** Error en el formato que tus devuelve al cliente. */
const rechazo = (status_code: number, body: string) => ({
  status_code,
  body: `${body}\n`,
});

const usuarioDe = (req: PedidoTus) =>
  (
    req.runtime?.node?.req as
      (IncomingMessage & { user?: UsuarioActual }) | undefined
  )?.user;

/** Lo que alcanza para reconocer el tipo, sin leer el archivo entero. */
async function primerosBytes(ruta: string): Promise<Buffer> {
  const h = await open(ruta, 'r');
  try {
    const b = Buffer.alloc(4096);
    const { bytesRead } = await h.read(b, 0, b.length, 0);
    return b.subarray(0, bytesRead);
  } finally {
    await h.close();
  }
}

/** Traduce un error de negocio al rechazo de tus. */
function comoRechazo(e: unknown): never {
  if (e instanceof ErrorNegocio) throw rechazo(e.getStatus(), e.message);
  throw e;
}

/**
 * Subida reanudable tus (CA-5.3): los trozos quedan en un área temporal del
 * disco y, al completarse, el archivo pasa al AlmacenamientoPort. Las subidas
 * sin terminar vencen a las 24 h.
 */
@Injectable()
export class SubidasTus {
  private readonly logger = new Logger(SubidasTus.name);
  readonly store: FileStore;
  private readonly server: Server;

  constructor(
    private readonly archivos: ArchivosService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly permisos: PermisosGuard,
    config: ConfigService,
  ) {
    // Spec 002: fotos y adjuntos del relevamiento, con el permiso de siempre.
    for (const entidad of ENTIDADES)
      registro.registrar({
        entidad,
        requiere: { recurso: 'clientes-citas-relevamiento', accion: 'EDITAR' },
        tamanoMaximo: TAMANO_MAXIMO,
        tipos: TIPOS_PERMITIDOS,
        autorizar: async (u, entidadId) =>
          archivos.exigirCompleto(
            u,
            await archivos.clienteDe(entidad, entidadId),
          ),
      });
    const c = tipar(config);
    this.store = new FileStore({
      directory: join(c.get('ALMACENAMIENTO_DIR', { infer: true }), '.subidas'),
      expirationPeriodInMilliseconds: 24 * 3_600_000,
    });
    this.server = new Server({
      path: `/${PREFIJO_API}/archivos/subidas`,
      datastore: this.store,
      // El límite de cada entidad y tipo se valida al crear y al terminar.
      maxSize: () => Math.max(TAMANO_MAXIMO, this.registro.mayorTamano()),
      relativeLocation: true,
      allowedOrigins: c.get('ORIGENES_WEB', { infer: true }),
      allowedCredentials: true,
      disableTerminationForFinishedUploads: true,
      onUploadCreate: (req, upload) => this.alCrear(req, upload),
      onUploadFinish: (_req, upload) => this.alTerminar(upload),
    });
  }

  handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    return this.server.handle(req, res);
  }

  /** Cada subida es de quien la empezó: para el resto no existe. */
  async exigirDuenio(id: string, u: UsuarioActual): Promise<void> {
    const upload = await this.store.getUpload(id).catch(() => null);
    if (upload?.metadata?.usuarioId !== u.id)
      throw new ErrorNegocio('NO_ENCONTRADO');
  }

  private async alCrear(req: PedidoTus, upload: Upload) {
    const u = usuarioDe(req);
    const m = upload.metadata ?? {};
    if (!u) throw rechazo(401, 'Sin sesión');
    const d = this.registro.de(m.entidad);
    if (!d)
      throw rechazo(
        400,
        `entidad debe ser una de: ${this.registro.nombres().join(', ')}`,
      );
    if (!(await this.permisos.permite(u, d.requiere)))
      throw rechazo(403, 'Sin permiso');
    if (!m.nombre?.trim() || m.nombre.length > 255)
      throw rechazo(400, 'Falta el nombre del archivo');
    if (!m.tipo || !d.tipos.includes(m.tipo))
      throw rechazo(415, `Tipos admitidos: ${d.tipos.join(', ')}`);
    if (upload.size !== undefined && upload.size > limiteDe(d, m.tipo))
      throw rechazo(413, 'El archivo supera el tamaño máximo');
    try {
      await d.autorizar(u, m.entidadId ?? '', m);
    } catch (e) {
      comoRechazo(e);
    }
    // Después del permiso: a quien no puede subir se le dice 403, no 400.
    if (
      d.idDelCliente &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        m.archivoId ?? '',
      )
    )
      throw rechazo(400, 'Falta archivoId (uuid)');
    return { metadata: { ...m, usuarioId: u.id } };
  }

  private async alTerminar(upload: Upload) {
    const m = upload.metadata ?? {};
    const d = this.registro.de(m.entidad);
    try {
      if (!d) throw rechazo(400, 'Entidad desconocida');
      const ruta = join(this.store.directory, upload.id);
      const datos = {
        ...(d.idDelCliente && m.archivoId ? { id: m.archivoId } : {}),
        entidad: m.entidad!,
        entidadId: m.entidadId!,
        nombre: m.nombre!.trim(),
        mime: m.tipo!,
        subidoPorId: m.usuarioId!,
      };
      const verificar = (inicio: Buffer, bytes: number) => {
        if (bytes > limiteDe(d, m.tipo!))
          throw rechazo(413, 'El archivo supera el tamaño máximo');
        const real = tipoReal(inicio) ?? tipoDeModelo(inicio, datos.nombre);
        if (real !== m.tipo)
          throw rechazo(415, 'El contenido no coincide con el tipo declarado');
      };
      let archivo;
      if (d.porStreaming?.(m.tipo!)) {
        // 008: modelos grandes, sin pasar por memoria.
        const { size } = await stat(ruta);
        verificar(await primerosBytes(ruta), size);
        archivo = await this.archivos
          .registrarDesdeRuta({ ...datos, ruta, bytes: size })
          .catch(comoRechazo);
      } else {
        let contenido: Buffer = await readFile(ruta);
        verificar(contenido, contenido.length);
        if (d.normalizar) contenido = await d.normalizar(contenido, m.tipo!);
        archivo = await this.archivos
          .registrar({ ...datos, contenido })
          .catch(comoRechazo);
      }
      const creado = archivo;
      if (d.alTerminar)
        await d.alTerminar(creado, m).catch(async (e: unknown) => {
          await this.archivos.borrar(creado.id).catch(() => undefined);
          comoRechazo(e);
        });
    } finally {
      await this.store.remove(upload.id).catch(() => undefined);
    }
    return {};
  }

  async limpiar(): Promise<void> {
    const n = await this.store.deleteExpired();
    if (n) this.logger.log(`Subidas vencidas borradas: ${n}`);
  }
}
