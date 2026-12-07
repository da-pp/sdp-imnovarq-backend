import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import {
  ALMACENAMIENTO,
  type AlmacenamientoPort,
} from '../../common/puertos.js';
import { errorDeValidacion } from '../../common/validacion/errores-de-campo.js';
import type { Perfil } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import {
  NOMBRES_TIPOS,
  TIPOS_NOTIFICACION,
  type TipoNotificacion,
} from './notificaciones.js';
import { esquema } from '../../common/openapi/documentar.js';
import { usuarioPublico } from './usuario-publico.js';

const nombre = z.string().trim().min(1).max(100);
const CAMPOS = {
  nombre,
  apellido: nombre,
  telefono: z.string().trim().min(5).max(30).nullable(),
  matricula: z.string().trim().min(1).max(60).nullable(),
} as const;
type Campo = keyof typeof CAMPOS;

/** Perfiles que no pueden quedarse sin teléfono (CA-3.5, T054). */
const TELEFONO_OBLIGATORIO: readonly Perfil[] = ['CLIENTE', 'CONTACTO'];

/** Cuerpo de PATCH /yo para el contrato; la validación por perfil la hace editar(). */
export const edicionPerfil = esquema(
  'EdicionPerfil',
  z.strictObject(CAMPOS).partial(),
  'Campos a cambiar. Cada perfil edita solo los suyos (CA-7.1): la Arquitecta también la matrícula; el Contratista, solo el teléfono',
);

/** CA-7.1 y CA-7.3: qué edita cada perfil en Mi perfil. */
const EDITABLES: Record<Perfil, readonly Campo[]> = {
  ARQUITECTA: ['nombre', 'apellido', 'telefono', 'matricula'],
  DISENADOR: ['nombre', 'apellido', 'telefono'],
  CLIENTE: ['nombre', 'apellido', 'telefono'],
  CONTACTO: ['nombre', 'apellido', 'telefono'],
  ADMINISTRACION: ['nombre', 'apellido', 'telefono'],
  CONTRATISTA: ['telefono'],
  SISTEMA: ['nombre', 'apellido', 'telefono'],
};

export const preferencias = z
  .array(
    z.object({
      tipo: z.enum(NOMBRES_TIPOS),
      email: z.boolean(),
      push: z.boolean(),
    }),
  )
  .min(1)
  .max(NOMBRES_TIPOS.length);

/** Archivo recibido por multer (solo lo que se usa). */
export type ArchivoSubido = {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
};

const FIRMAS: Record<string, Buffer> = {
  'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  'image/jpeg': Buffer.from([0xff, 0xd8, 0xff]),
};

/** RF-7: Mi perfil. */
@Injectable()
export class YoService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ALMACENAMIENTO) private readonly almacenamiento: AlmacenamientoPort,
  ) {}

  async obtener(id: string) {
    return usuarioPublico(
      await this.prisma.usuario.findUniqueOrThrow({ where: { id } }),
    );
  }

  /** Edita los campos permitidos y guarda quién, qué (antes → después) y cuándo (CA-7.2). */
  async editar(id: string, perfil: Perfil, cuerpo: unknown, porId: string) {
    if (
      typeof cuerpo !== 'object' ||
      cuerpo === null ||
      Array.isArray(cuerpo)
    ) {
      errorDeValidacion([{ campo: '', mensaje: 'se esperaba un objeto' }]);
    }
    const permitidos = EDITABLES[perfil];
    const errores: { campo: string; mensaje: string }[] = [];
    const datos: Partial<Record<Campo, string | null>> = {};
    for (const [campo, valor] of Object.entries(cuerpo)) {
      if (!permitidos.includes(campo as Campo)) {
        errores.push({ campo, mensaje: 'no se puede editar desde Mi perfil' });
        continue;
      }
      // T054 · CA-3.5: para clientes y contactos el teléfono es obligatorio.
      if (
        campo === 'telefono' &&
        valor === null &&
        TELEFONO_OBLIGATORIO.includes(perfil)
      ) {
        errores.push({ campo, mensaje: 'el teléfono es obligatorio' });
        continue;
      }
      const r = CAMPOS[campo as Campo].safeParse(valor);
      if (r.success) datos[campo as Campo] = r.data;
      else
        errores.push({
          campo,
          mensaje: r.error.issues[0]?.message ?? 'inválido',
        });
    }
    if (errores.length > 0) errorDeValidacion(errores);

    const actual = await this.prisma.usuario.findUniqueOrThrow({
      where: { id },
    });
    const cambios = (Object.entries(datos) as [Campo, string | null][]).filter(
      ([c, v]) => actual[c] !== v,
    );
    if (cambios.length === 0) return usuarioPublico(actual);

    const actualizado = await this.prisma.$transaction(async (tx) => {
      await tx.historialDatoUsuario.createMany({
        data: cambios.map(([campo, despues]) => ({
          usuarioId: id,
          campo,
          antes: actual[campo],
          despues,
          porId,
        })),
      });
      return tx.usuario.update({
        where: { id },
        data: Object.fromEntries(cambios),
      });
    });
    return usuarioPublico(actualizado);
  }

  /** CA-7.3: firma digitalizada de la Arquitecta (PNG o JPG). */
  async subirFirma(
    id: string,
    perfil: Perfil,
    archivo: ArchivoSubido | undefined,
    porId: string,
  ) {
    if (perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    const firma = archivo && FIRMAS[archivo.mimetype];
    if (
      !archivo ||
      !firma ||
      !archivo.buffer.subarray(0, firma.length).equals(firma)
    ) {
      errorDeValidacion([
        { campo: 'archivo', mensaje: 'debe ser una imagen PNG o JPG' },
      ]);
    }
    const { key } = await this.almacenamiento.guardar({
      nombre: archivo.originalname,
      tipo: archivo.mimetype,
      contenido: archivo.buffer,
    });
    const actual = await this.prisma.usuario.findUniqueOrThrow({
      where: { id },
    });
    const actualizado = await this.prisma.$transaction(async (tx) => {
      await tx.historialDatoUsuario.create({
        data: {
          usuarioId: id,
          campo: 'firma',
          antes: actual.firmaKey,
          despues: key,
          porId,
        },
      });
      return tx.usuario.update({ where: { id }, data: { firmaKey: key } });
    });
    return usuarioPublico(actualizado);
  }

  async notificaciones(id: string) {
    const guardadas = new Map(
      (
        await this.prisma.preferenciaNotificacion.findMany({
          where: { usuarioId: id },
        })
      ).map((p) => [p.tipo, p]),
    );
    return TIPOS_NOTIFICACION.map(({ tipo, obligatoria }) => {
      const p = guardadas.get(tipo);
      return {
        tipo,
        obligatoria,
        email: obligatoria || (p?.email ?? true),
        push: obligatoria || (p?.push ?? true),
      };
    });
  }

  /** CA-7.4: las obligatorias no se desactivan. */
  async guardarNotificaciones(id: string, lista: z.infer<typeof preferencias>) {
    const obligatorias = new Set<TipoNotificacion>(
      TIPOS_NOTIFICACION.filter((t) => t.obligatoria).map((t) => t.tipo),
    );
    const desactivada = lista.find(
      (p) => obligatorias.has(p.tipo) && (!p.email || !p.push),
    );
    if (desactivada) {
      throw new ErrorNegocio('NOTIFICACION_OBLIGATORIA', undefined, {
        tipo: desactivada.tipo,
      });
    }
    await this.prisma.$transaction(
      lista.map((p) =>
        this.prisma.preferenciaNotificacion.upsert({
          where: { usuarioId_tipo: { usuarioId: id, tipo: p.tipo } },
          create: { usuarioId: id, tipo: p.tipo, email: p.email, push: p.push },
          update: { email: p.email, push: p.push },
        }),
      ),
    );
    return this.notificaciones(id);
  }
}
