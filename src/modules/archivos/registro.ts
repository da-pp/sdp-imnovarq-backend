import { Injectable } from '@nestjs/common';
import type { Archivo } from '../../generated/prisma/client.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import type { Requisito } from '../permisos/requiere.js';

/** Metadatos tus de la subida (todo texto, como llega en Upload-Metadata). */
export type MetadatosSubida = Record<string, string | null | undefined>;

/**
 * Lo que una entidad define para recibir archivos por tus (plan 007 §4): quién
 * sube, cuánto y de qué tipo, cómo se normaliza y qué pasa al terminar.
 */
export type DefinicionEntidadArchivo = {
  entidad: string;
  /** Permiso de la matriz para empezar la subida. */
  requiere: Requisito;
  tamanoMaximo: number;
  tipos: readonly string[];
  /** Lanza ErrorNegocio si `u` no puede subir a esa entidad. */
  autorizar(
    u: UsuarioActual,
    entidadId: string,
    m: MetadatosSubida,
  ): Promise<void>;
  /** Por ejemplo, recomprimir sin EXIF (007 CA-5.3). */
  normalizar?(contenido: Buffer, mime: string): Promise<Buffer>;
  /** Después de registrar el archivo, con sus metadatos. */
  alTerminar?(archivo: Archivo, m: MetadatosSubida): Promise<void>;
};

/** Registro de las entidades que aceptan subidas tus; cada módulo registra la suya. */
@Injectable()
export class RegistroEntidadesArchivo {
  private readonly definiciones = new Map<string, DefinicionEntidadArchivo>();

  registrar(d: DefinicionEntidadArchivo): void {
    this.definiciones.set(d.entidad, d);
  }

  de(entidad: string | null | undefined): DefinicionEntidadArchivo | undefined {
    return entidad ? this.definiciones.get(entidad) : undefined;
  }

  nombres(): string[] {
    return [...this.definiciones.keys()];
  }
}
