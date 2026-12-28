import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import {
  ALMACENAMIENTO,
  type AlmacenamientoPort,
  ArchivoAusente,
} from '../../common/puertos.js';
import type { Archivo } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { AlcanceClientes } from '../clientes/alcance.js';
import { RASTER } from './imagenes.js';
import { RegistroEntidadesArchivo } from './registro.js';

export const COLA_ARCHIVOS = 'archivos';
export const ENTIDADES = ['ambiente', 'relevamiento'] as const;
export type Entidad = (typeof ENTIDADES)[number];
/** En Drive, una subcarpeta por cliente: el original y su miniatura van juntos. */
export const carpetaDeCliente = (clienteId: string) => `cliente-${clienteId}`;

/** N-041: si el objeto ya no está en el almacenamiento, 404 en vez de 500. */
async function delAlmacenamiento<T>(leer: Promise<T>): Promise<T> {
  try {
    return await leer;
  } catch (e) {
    if (e instanceof ArchivoAusente) throw new ErrorNegocio('NO_ENCONTRADO');
    throw e;
  }
}

export const archivoPublico = (a: Archivo) => ({
  id: a.id,
  nombre: a.nombre,
  mime: a.mime,
  bytes: a.bytes,
  miniatura: Boolean(a.miniaturaKey),
  createdAt: a.createdAt,
});

/**
 * Tabla común de archivos (plan §5): fotos y adjuntos del relevamiento y el
 * PDF de cada versión enviada de un presupuesto (spec 003, CA-12.4);
 * el permiso es el de la ficha del cliente a nivel COMPLETO (la Arquitecta).
 */
@Injectable()
export class ArchivosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceClientes,
    @Inject(ALMACENAMIENTO) private readonly almacenamiento: AlmacenamientoPort,
    @InjectQueue(COLA_ARCHIVOS) private readonly cola: Queue,
    private readonly registro: RegistroEntidadesArchivo,
  ) {}

  /**
   * Carpeta del almacenamiento (010, H22): la que declara la entidad o, si no
   * la declara, la del cliente dueño (002–009). 404 si la entidad no existe.
   */
  async carpetaDe(entidad: string, entidadId: string): Promise<string> {
    const d = this.registro.de(entidad);
    if (d?.carpeta) return d.carpeta(entidadId);
    return carpetaDeCliente(await this.clienteDe(entidad, entidadId));
  }

  /** Cliente dueño de la entidad; 404 si no existe. */
  async clienteDe(entidad: string, entidadId: string): Promise<string> {
    const uuid = /^[0-9a-f-]{36}$/i.test(entidadId);
    if (uuid && entidad === 'relevamiento') {
      const r = await this.prisma.relevamiento.findUnique({
        where: { id: entidadId },
        select: { clienteId: true },
      });
      if (r) return r.clienteId;
    }
    if (uuid && entidad === 'ambiente') {
      const a = await this.prisma.ambienteRelevado.findUnique({
        where: { id: entidadId },
        select: { relevamiento: { select: { clienteId: true } } },
      });
      if (a) return a.relevamiento.clienteId;
    }
    if (uuid && entidad === 'presupuesto') {
      const p = await this.prisma.presupuesto.findUnique({
        where: { id: entidadId },
        select: { clienteId: true },
      });
      if (p) return p.clienteId;
    }
    // Spec 004: comprobantes de una cuota.
    if (uuid && entidad === 'cuota') {
      const c = await this.prisma.cuota.findUnique({
        where: { id: entidadId },
        select: { presupuesto: { select: { clienteId: true } } },
      });
      if (c) return c.presupuesto.clienteId;
    }
    if (uuid && entidad === 'recibo') {
      const r = await this.prisma.recibo.findUnique({
        where: { id: entidadId },
        select: {
          pago: {
            select: {
              cuota: {
                select: { presupuesto: { select: { clienteId: true } } },
              },
            },
          },
        },
      });
      if (r) return r.pago.cuota.presupuesto.clienteId;
    }
    // Spec 005: foto de un ítem del checklist.
    if (uuid && entidad === 'item-checklist') {
      const i = await this.prisma.itemChecklist.findUnique({
        where: { id: entidadId },
        select: { obra: { select: { clienteId: true } } },
      });
      if (i) return i.obra.clienteId;
    }
    // Spec 005: adjuntos de la ficha técnica de una obra.
    if (uuid && entidad === 'obra') {
      const o = await this.prisma.obra.findUnique({
        where: { id: entidadId },
        select: { clienteId: true },
      });
      if (o) return o.clienteId;
    }
    // Spec 007: planos y fotos de una tarea, en la carpeta del cliente de la obra.
    // Spec 008: archivos de una versión del diseño y adjuntos de sus marcadores.
    if (
      uuid &&
      (entidad === 'diseno-version' || entidad === 'diseno-adjunto')
    ) {
      const v = await this.prisma.versionDiseno.findUnique({
        where: { id: entidadId },
        select: { obra: { select: { clienteId: true } } },
      });
      if (v) return v.obra.clienteId;
    }
    // Spec 009: comprobantes y facturas de la obra; fotos de la recepción de una entrega.
    if (
      uuid &&
      (entidad === 'compra-comprobante' || entidad === 'compra-directa-factura')
    ) {
      const o = await this.prisma.obra.findUnique({
        where: { id: entidadId },
        select: { clienteId: true },
      });
      if (o) return o.clienteId;
    }
    if (uuid && entidad === 'entrega-foto') {
      const e = await this.prisma.entregaMaterial.findUnique({
        where: { id: entidadId },
        select: { obra: { select: { clienteId: true } } },
      });
      if (e) return e.obra.clienteId;
    }
    if (uuid && (entidad === 'tarea' || entidad === 'tarea-plano')) {
      const t = await this.prisma.tarea.findUnique({
        where: { id: entidadId },
        select: { obra: { select: { clienteId: true } } },
      });
      if (t) return t.obra.clienteId;
    }
    throw new ErrorNegocio('NO_ENCONTRADO');
  }

  async exigirCompleto(u: UsuarioActual, clienteId: string): Promise<void> {
    if ((await this.alcance.de(u, clienteId)) !== 'COMPLETO')
      throw new ErrorNegocio('SIN_PERMISO');
  }

  /** Pasa el archivo completo al almacenamiento y lo registra; las imágenes van a miniatura. */
  async registrar(datos: {
    id?: string;
    entidad: string;
    entidadId: string;
    nombre: string;
    mime: string;
    contenido: Buffer;
    subidoPorId: string;
  }): Promise<Archivo> {
    const carpeta = await this.carpetaDe(datos.entidad, datos.entidadId);
    const { key } = await this.almacenamiento.guardar({
      nombre: datos.nombre,
      tipo: datos.mime,
      contenido: datos.contenido,
      carpeta,
    });
    try {
      const archivo = await this.prisma.archivo.create({
        data: {
          ...(datos.id ? { id: datos.id } : {}),
          entidad: datos.entidad,
          entidadId: datos.entidadId,
          storageKey: key,
          nombre: datos.nombre,
          mime: datos.mime,
          bytes: datos.contenido.length,
          subidoPorId: datos.subidoPorId,
        },
      });
      if (RASTER.includes(datos.mime))
        await this.cola.add(
          'miniatura',
          { archivoId: archivo.id },
          {
            jobId: `miniatura-${archivo.id}`,
            attempts: 3,
            backoff: { type: 'exponential', delay: 5_000 },
            removeOnComplete: true,
            removeOnFail: 1000,
          },
        );
      return archivo;
    } catch (e) {
      await this.almacenamiento.borrar(key);
      throw e;
    }
  }

  /** 008: como `registrar`, desde un archivo del disco y sin cargarlo en memoria. */
  async registrarDesdeRuta(datos: {
    id?: string;
    entidad: string;
    entidadId: string;
    nombre: string;
    mime: string;
    ruta: string;
    bytes: number;
    subidoPorId: string;
  }): Promise<Archivo> {
    const clienteId = await this.clienteDe(datos.entidad, datos.entidadId);
    const { key } = await this.almacenamiento.guardarDesdeRuta({
      nombre: datos.nombre,
      tipo: datos.mime,
      ruta: datos.ruta,
      carpeta: carpetaDeCliente(clienteId),
    });
    try {
      return await this.prisma.archivo.create({
        data: {
          ...(datos.id ? { id: datos.id } : {}),
          entidad: datos.entidad,
          entidadId: datos.entidadId,
          storageKey: key,
          nombre: datos.nombre,
          mime: datos.mime,
          bytes: datos.bytes,
          subidoPorId: datos.subidoPorId,
        },
      });
    } catch (e) {
      await this.almacenamiento.borrar(key);
      throw e;
    }
  }

  /** 008: stream del original o la miniatura; el módulo dueño ya validó el permiso. */
  async abrir(id: string, miniatura = false) {
    const archivo = await this.prisma.archivo.findUnique({ where: { id } });
    if (!archivo) throw new ErrorNegocio('NO_ENCONTRADO');
    if (miniatura && !archivo.miniaturaKey)
      throw new ErrorNegocio('NO_ENCONTRADO', 'La miniatura todavía no está');
    const stream = await delAlmacenamiento(
      this.almacenamiento.abrir(
        miniatura ? archivo.miniaturaKey! : archivo.storageKey,
      ),
    );
    return { archivo, stream, mime: miniatura ? 'image/webp' : archivo.mime };
  }

  /** CA-5.3: la descarga pasa por la API, que valida el permiso. */
  async descargar(id: string, u: UsuarioActual, miniatura = false) {
    const archivo = await this.prisma.archivo.findUnique({ where: { id } });
    if (!archivo) throw new ErrorNegocio('NO_ENCONTRADO');
    await this.exigirCompleto(
      u,
      await this.clienteDe(archivo.entidad, archivo.entidadId),
    );
    if (miniatura && !archivo.miniaturaKey)
      throw new ErrorNegocio('NO_ENCONTRADO', 'La miniatura todavía no está');
    const contenido = await delAlmacenamiento(
      this.almacenamiento.descargar(
        miniatura ? archivo.miniaturaKey! : archivo.storageKey,
      ),
    );
    return {
      archivo,
      contenido,
      mime: miniatura ? 'image/webp' : archivo.mime,
    };
  }

  /** Borra registro, original y miniatura; el módulo dueño ya validó el permiso (007, planos). */
  async borrar(id: string) {
    const archivo = await this.prisma.archivo.delete({ where: { id } });
    await this.almacenamiento.borrar(archivo.storageKey);
    if (archivo.miniaturaKey)
      await this.almacenamiento.borrar(archivo.miniaturaKey);
  }

  /** Sin control de permiso: el módulo dueño de la entidad ya lo validó (004, comprobantes). */
  async contenido(id: string, miniatura = false) {
    const archivo = await this.prisma.archivo.findUnique({ where: { id } });
    if (!archivo) throw new ErrorNegocio('NO_ENCONTRADO');
    if (miniatura && !archivo.miniaturaKey)
      throw new ErrorNegocio('NO_ENCONTRADO', 'La miniatura todavía no está');
    const contenido = await delAlmacenamiento(
      this.almacenamiento.descargar(
        miniatura ? archivo.miniaturaKey! : archivo.storageKey,
      ),
    );
    return {
      archivo,
      contenido,
      mime: miniatura ? 'image/webp' : archivo.mime,
    };
  }

  async de(entidad: Entidad, ids: string[]) {
    if (!ids.length) return [];
    return this.prisma.archivo.findMany({
      where: { entidad, entidadId: { in: ids } },
      orderBy: { createdAt: 'asc' },
    });
  }
}
