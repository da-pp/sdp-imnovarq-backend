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
export const limiteDe = (d: DefinicionEntidadArchivo, mime: string) =>
  d.tamanoMaximoPara?.(mime) ?? d.tamanoMaximo;

export type DefinicionEntidadArchivo = {
  entidad: string;
  /** Permiso de la matriz para empezar la subida. */
  requiere: Requisito;
  tamanoMaximo: number;
  /** 008 CA-1.1b: límite según el tipo (si no, `tamanoMaximo`). */
  tamanoMaximoPara?(mime: string): number;
  /**
   * El id del archivo viene del cliente en `archivoId` (Const. VI): así sabe
   * con qué id referirlo después (008, foto de referencia de un hilo).
   */
  idDelCliente?: boolean;
  /** Se guarda sin cargarlo en memoria (modelos de hasta 200 MB); sin `normalizar`. */
  porStreaming?(mime: string): boolean;
  tipos: readonly string[];
  /** Lanza ErrorNegocio si `u` no puede subir a esa entidad. */
  autorizar(
    u: UsuarioActual,
    entidadId: string,
    m: MetadatosSubida,
  ): Promise<void>;
  /** Por ejemplo, recomprimir sin EXIF (007 CA-5.3). */
  normalizar?(contenido: Buffer, mime: string): Promise<Buffer>;
  /**
   * 010 (H22): carpeta del almacenamiento para el original y su miniatura (por
   * ejemplo `legajo-<id>`). Sin el hook, la carpeta del cliente de la entidad.
   */
  carpeta?(entidadId: string): Promise<string>;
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

  /** El mayor límite registrado: el que tus aplica antes de saber la entidad. */
  mayorTamano(): number {
    return Math.max(
      0,
      ...[...this.definiciones.values()].map((d) => d.tamanoMaximo),
    );
  }
}
