import { Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import {
  type Archivo,
  type FichaTecnica,
  Prisma,
} from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { tipoReal } from '../../archivos/tipos.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoObras, esCliente } from '../acceso.js';
import { EVENTOS_OBRAS } from '../eventos.js';
import type { EdicionFicha } from './esquemas.js';

export const TAMANO_MAXIMO_ADJUNTO = 10 * 1024 * 1024;

export type ArchivoSubido = {
  originalname: string;
  buffer: Buffer;
};

const vistaArchivo = (a: Archivo) => ({
  id: a.id,
  nombre: a.nombre,
  mime: a.mime,
  bytes: a.bytes,
  createdAt: a.createdAt.toISOString(),
});

const dec = (d: Prisma.Decimal | null) => (d ? d.toFixed(2) : null);

/** Campos de la ficha y el de la obra que la ficha muestra (garantía). */
type Campo = keyof EdicionFicha;

/** Valor comparable y guardable en el historial (JSON). */
function valorDe(
  campo: Campo,
  f: FichaTecnica,
  mesesGarantia: number,
): Prisma.JsonValue {
  if (campo === 'mesesGarantia') return mesesGarantia;
  if (campo === 'superficieTotal' || campo === 'superficieIntervenir')
    return dec(f[campo]);
  if (campo === 'horariosPermitidos') return f.horariosPermitidos ?? [];
  if (campo === 'franjasRuido') return f.franjasRuido ?? null;
  if (campo === 'reglamento') return f.reglamento ?? {};
  if (campo === 'permisos') return f.permisos ?? [];
  return (f[campo] ?? null) as Prisma.JsonValue;
}

const normalizar = (campo: Campo, v: unknown): Prisma.JsonValue =>
  (campo === 'superficieTotal' || campo === 'superficieIntervenir') &&
  typeof v === 'string'
    ? Number(v).toFixed(2)
    : ((v ?? null) as Prisma.JsonValue);

const iguales = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** La ficha de una obra cancelada o cerrada no cambia (como el equipo y el checklist). */
function exigirEditable(estado: string) {
  if (estado === 'CANCELADA' || estado === 'CERRADA')
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      'La ficha de una obra cancelada o cerrada no cambia',
    );
}

/**
 * RF-2: la ficha técnica. La edita la Arquitecta; cada campo cambiado queda
 * en el historial (CA-2.4). Lectura por perfil: completa para la Arquitecta,
 * Administración y el diseñador de la obra; el contratista, solo dirección,
 * horarios y reglamento; el cliente no la ve (ve el resumen de su obra).
 */
@Injectable()
export class FichaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoObras,
    private readonly archivos: ArchivosService,
    private readonly outbox: Outbox<Prisma.TransactionClient>,
  ) {}

  private async obraConFicha(u: UsuarioActual, obraId: string) {
    const obra = await this.acceso.obra(u, obraId);
    if (esCliente(u)) throw new ErrorNegocio('SIN_PERMISO');
    const ficha = await this.prisma.fichaTecnica.findUniqueOrThrow({
      where: { obraId },
    });
    return { obra, ficha };
  }

  async ver(u: UsuarioActual, obraId: string) {
    const { obra, ficha } = await this.obraConFicha(u, obraId);
    const parte = {
      obraId,
      direccion: ficha.direccion,
      horariosPermitidos: ficha.horariosPermitidos ?? [],
      reglamento: ficha.reglamento ?? {},
    };
    if (u.perfil === 'CONTRATISTA') return parte;
    const { fotos, adjuntos } = await this.archivosDe(obraId, u);
    return {
      ...parte,
      superficieTotal: dec(ficha.superficieTotal),
      superficieIntervenir: dec(ficha.superficieIntervenir),
      tipoInmueble: ficha.tipoInmueble,
      piso: ficha.piso,
      ascensor: ficha.ascensor,
      estructura: ficha.estructura,
      estadoPrevio: ficha.estadoPrevio,
      servicios: ficha.servicios,
      acopio: ficha.acopio,
      gremios: ficha.gremios,
      permisos: ficha.permisos ?? [],
      franjasRuido: ficha.franjasRuido ?? null,
      mesesGarantia: obra.mesesGarantia,
      fotos: fotos.map(vistaArchivo),
      adjuntos: adjuntos.map(vistaArchivo),
      updatedAt: ficha.updatedAt.toISOString(),
    };
  }

  /** Fotos del relevamiento (y de sus ambientes) y adjuntos de la obra. */
  /** Administración no ve fotos del relevamiento (permisos.md filas 18 y 30). */
  private async archivosDe(obraId: string, u: UsuarioActual) {
    const obra = await this.prisma.obra.findUniqueOrThrow({
      where: { id: obraId },
      select: {
        presupuesto: {
          select: {
            relevamiento: {
              select: { id: true, ambientes: { select: { id: true } } },
            },
          },
        },
      },
    });
    const r =
      u.perfil === 'ADMINISTRACION' ? null : obra.presupuesto.relevamiento;
    const [fotos, adjuntos] = await Promise.all([
      r
        ? this.prisma.archivo.findMany({
            where: {
              OR: [
                { entidad: 'relevamiento', entidadId: r.id },
                {
                  entidad: 'ambiente',
                  entidadId: { in: r.ambientes.map((a) => a.id) },
                },
              ],
            },
            orderBy: { createdAt: 'asc' },
          })
        : [],
      this.prisma.archivo.findMany({
        where: { entidad: 'obra', entidadId: obraId },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return { fotos, adjuntos };
  }

  async editar(u: UsuarioActual, obraId: string, datos: EdicionFicha) {
    await this.prisma.$transaction(async (tx) => {
      const [fila] = await tx.$queryRaw<
        { meses_garantia: number; estado: string }[]
      >`
        SELECT meses_garantia, estado::text AS estado FROM obras WHERE id = ${obraId}::uuid FOR UPDATE`;
      if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
      exigirEditable(fila.estado);
      const ficha = await tx.fichaTecnica.findUniqueOrThrow({
        where: { obraId },
      });
      const cambios: Prisma.HistorialFichaCreateManyInput[] = [];
      for (const campo of Object.keys(datos) as Campo[]) {
        const antes = valorDe(campo, ficha, fila.meses_garantia);
        const despues = normalizar(campo, datos[campo]);
        if (iguales(antes, despues)) continue;
        cambios.push({
          obraId,
          campo,
          antes: antes ?? Prisma.DbNull,
          despues: despues ?? Prisma.DbNull,
          usuarioId: u.id,
        } as Prisma.HistorialFichaCreateManyInput);
      }
      if (!cambios.length) return;
      const { mesesGarantia, servicios, franjasRuido, ...resto } = datos;
      if (mesesGarantia !== undefined)
        await tx.obra.update({
          where: { id: obraId },
          data: { mesesGarantia },
        });
      await tx.fichaTecnica.update({
        where: { obraId },
        data: {
          ...resto,
          ...(servicios !== undefined
            ? { servicios: servicios ?? Prisma.DbNull }
            : {}),
          ...(franjasRuido !== undefined
            ? { franjasRuido: franjasRuido ?? Prisma.DbNull }
            : {}),
        },
      });
      await tx.historialFicha.createMany({ data: cambios });
      // 006 (CA-1.7, CA-2.3): los horarios mueven los turnos del cronograma.
      if (
        cambios.some(
          (c) => c.campo === 'horariosPermitidos' || c.campo === 'franjasRuido',
        )
      )
        await this.outbox.add(tx, {
          topic: EVENTOS_OBRAS.fichaHorariosCambiados,
          key: `ficha-${obraId}`,
          payload: { obraId },
        });
    });
    this.outbox.notify();
    return this.ver(u, obraId);
  }

  async historial(u: UsuarioActual, obraId: string) {
    await this.obraConFicha(u, obraId);
    if (u.perfil === 'CONTRATISTA') throw new ErrorNegocio('SIN_PERMISO');
    const filas = await this.prisma.historialFicha.findMany({
      where: { obraId },
      orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
    });
    return filas.map((h) => ({
      id: h.id,
      campo: h.campo,
      antes: h.antes,
      despues: h.despues,
      usuarioId: h.usuarioId,
      fecha: h.fecha.toISOString(),
    }));
  }

  async adjuntar(
    u: UsuarioActual,
    obraId: string,
    archivo: ArchivoSubido | undefined,
  ) {
    const { obra } = await this.obraConFicha(u, obraId);
    exigirEditable(obra.estado);
    const mime = archivo ? tipoReal(archivo.buffer) : null;
    if (!archivo || !mime || archivo.buffer.length > TAMANO_MAXIMO_ADJUNTO)
      throw new ErrorNegocio('ARCHIVO_INVALIDO');
    const a = await this.archivos.registrar({
      entidad: 'obra',
      entidadId: obraId,
      nombre: archivo.originalname || 'adjunto',
      mime,
      contenido: archivo.buffer,
      subidoPorId: u.id,
    });
    // CA-2.4: el adjunto también queda en el historial.
    await this.prisma.historialFicha.create({
      data: {
        obraId,
        campo: 'adjuntos',
        antes: Prisma.DbNull,
        despues: { id: a.id, nombre: a.nombre },
        usuarioId: u.id,
      },
    });
    return vistaArchivo(a);
  }

  /** Una foto o adjunto de la ficha, para quien ve la ficha completa. */
  async archivo(u: UsuarioActual, obraId: string, archivoId: string) {
    await this.obraConFicha(u, obraId);
    if (u.perfil === 'CONTRATISTA') throw new ErrorNegocio('SIN_PERMISO');
    const { fotos, adjuntos } = await this.archivosDe(obraId, u);
    if (![...fotos, ...adjuntos].some((a) => a.id === archivoId))
      throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.contenido(archivoId);
  }
}
