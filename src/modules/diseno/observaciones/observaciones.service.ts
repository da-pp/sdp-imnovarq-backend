import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoDiseno } from '../acceso.js';
import { puntoValido } from '../dominio/archivos.js';
import { transicionObservacion } from '../dominio/estados.js';
import type {
  FiltroObservaciones,
  NuevoMarcador,
  NuevoMensaje,
  TransicionObservacion,
} from '../esquemas.js';
import {
  claveAmbiente,
  EVENTOS_DISENO,
  type EventoObservacion,
} from '../eventos.js';
import { ENTIDAD_ADJUNTO } from '../archivos/registro.js';
import {
  bloquearAmbiente,
  bloquearMarcador,
  cambiarObservacion,
  exigir,
  respondioElCliente,
  type Tx,
} from '../transiciones.js';
import { INCLUIR_HILO, marcadorConHilo, nombresDeAutores } from '../vistas.js';

/**
 * Marcadores y su hilo (RF-3, RF-4). El cliente marca la versión publicada;
 * la Arquitecta deja marcadores internos (I-n) que el cliente no ve (CA-2.1).
 */
@Injectable()
export class ObservacionesDiseno {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly acceso: AccesoDiseno,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  private async conHilo(where: object) {
    const ms = await this.prisma.marcadorDiseno.findMany({
      where,
      include: INCLUIR_HILO,
      orderBy: [{ interno: 'asc' }, { numero: 'asc' }, { createdAt: 'asc' }],
    });
    const nombres = await nombresDeAutores(this.prisma, ms);
    return ms.map((m) => marcadorConHilo(m, nombres));
  }

  async deVersion(u: UsuarioActual, versionId: string) {
    const { rol } = await this.acceso.version(u, versionId);
    return this.conHilo({
      versionId,
      ...(rol === 'CLI' ? { interno: false } : {}),
    });
  }

  async deObra(u: UsuarioActual, obraId: string, f: FiltroObservaciones) {
    const { rol } = await this.acceso.obra(u, obraId);
    return this.conHilo({
      ambiente: { obraId },
      ...(f.ambienteId ? { ambienteId: f.ambienteId } : {}),
      ...(f.estado ? { estado: f.estado } : {}),
      ...(rol === 'CLI'
        ? { interno: false, versionDiseno: { publicadaEn: { not: null } } }
        : {}),
    });
  }

  private async uno(u: UsuarioActual, marcadorId: string) {
    const [m] = await this.conHilo({ id: marcadorId });
    if (!m) throw new ErrorNegocio('NO_ENCONTRADO');
    return m;
  }

  /** El adjunto es una foto subida por el mismo usuario a esa versión y sin usar. */
  private async exigirAdjunto(
    tx: Tx,
    u: UsuarioActual,
    versionId: string,
    adjuntoId?: string,
  ) {
    if (!adjuntoId) return;
    const a = await tx.archivo.findUnique({ where: { id: adjuntoId } });
    const usado = await tx.mensajeMarcador.count({
      where: { adjuntoArchivoId: adjuntoId },
    });
    if (
      !a ||
      a.entidad !== ENTIDAD_ADJUNTO ||
      a.entidadId !== versionId ||
      a.subidoPorId !== u.id ||
      usado
    )
      throw new ErrorNegocio('VALIDACION', 'Adjunto inválido', {
        errores: [{ campo: 'adjuntoId', mensaje: 'Subí la foto otra vez' }],
      });
  }

  /** CA-3.1 a 3.3: un marcador nuevo con su primer mensaje. */
  async marcar(u: UsuarioActual, versionId: string, d: NuevoMarcador) {
    const { version, obra, rol } = await this.acceso.version(u, versionId);
    const previo = await this.prisma.marcadorDiseno.findUnique({
      where: { id: d.id },
    });
    if (previo) {
      if (previo.autorId !== u.id || previo.versionId !== versionId)
        throw new ErrorNegocio('CONFLICTO', 'El id ya existe');
      return this.uno(u, previo.id);
    }
    this.acceso.exigirRol(rol, 'CLI', 'ARQ');
    this.acceso.exigirEscritura(obra);
    const interno = rol === 'ARQ';
    const ahora = this.reloj.ahora();
    await this.prisma.$transaction(async (tx) => {
      const a = await bloquearAmbiente(tx, version.ambienteId);
      if (a.estado !== 'ABIERTO') throw new ErrorNegocio('AMBIENTE_CERRADO');
      const v = await tx.versionDiseno.findUniqueOrThrow({
        where: { id: versionId },
      });
      // El cliente marca la publicada; la Arquitecta también la v1 por liberar.
      const estados = interno ? ['POR_LIBERAR', 'PUBLICADA'] : ['PUBLICADA'];
      if (!estados.includes(v.estado))
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Solo se marca la versión vigente',
        );
      const archivo = await tx.archivoVersionDiseno.findFirst({
        where: { versionId, archivoId: d.archivoId },
      });
      if (!archivo || !puntoValido(archivo, d))
        throw new ErrorNegocio('VALIDACION', 'El punto no está en el archivo', {
          errores: [
            {
              campo: archivo ? 'pagina' : 'archivoId',
              mensaje: archivo
                ? 'Marcá dentro de una imagen o una página del PDF'
                : 'El archivo no es de esta versión',
            },
          ],
        });
      await this.exigirAdjunto(tx, u, versionId, d.adjuntoId);
      const max = await tx.marcadorDiseno.aggregate({
        where: { versionId, interno },
        _max: { numero: true },
      });
      await tx.marcadorDiseno.create({
        data: {
          id: d.id,
          versionId,
          ambienteId: a.id,
          archivoVersionId: archivo.id,
          pagina: d.pagina ?? null,
          x: d.x,
          y: d.y,
          numero: (max._max.numero ?? 0) + 1,
          interno,
          autorId: u.id,
        },
      });
      await tx.mensajeMarcador.create({
        data: {
          marcadorId: d.id,
          autorId: u.id,
          texto: d.texto,
          adjuntoArchivoId: d.adjuntoId ?? null,
        },
      });
      if (!interno) await respondioElCliente(tx, a.id, ahora);
      await this.evento(tx, EVENTOS_DISENO.observacionCreada, {
        obraId: v.obraId,
        ambienteId: a.id,
        versionId,
        marcadorId: d.id,
        usuarioId: u.id,
      });
    });
    this.outbox.notify();
    return this.uno(u, d.id);
  }

  /** CA-4.2: respuesta en el hilo. Los internos, solo entre Arq y Dis. */
  async responder(u: UsuarioActual, marcadorId: string, d: NuevoMensaje) {
    const { marcador, obra, rol } = await this.acceso.marcador(u, marcadorId);
    const previo = await this.prisma.mensajeMarcador.findUnique({
      where: { id: d.id },
    });
    if (previo) {
      if (previo.autorId !== u.id || previo.marcadorId !== marcadorId)
        throw new ErrorNegocio('CONFLICTO', 'El id ya existe');
      return this.mensaje(previo.id);
    }
    await this.acceso.exigirEscribir(u, rol);
    this.acceso.exigirEscritura(obra);
    await this.prisma.$transaction(async (tx) => {
      const a = await bloquearAmbiente(tx, marcador.ambienteId);
      if (a.estado !== 'ABIERTO') throw new ErrorNegocio('AMBIENTE_CERRADO');
      await this.exigirAdjunto(tx, u, marcador.versionId, d.adjuntoId);
      await tx.mensajeMarcador.create({
        data: {
          id: d.id,
          marcadorId,
          autorId: u.id,
          texto: d.texto,
          adjuntoArchivoId: d.adjuntoId ?? null,
        },
      });
      if (rol === 'CLI') await respondioElCliente(tx, a.id, this.reloj.ahora());
    });
    return this.mensaje(d.id);
  }

  private async mensaje(id: string) {
    const x = await this.prisma.mensajeMarcador.findUniqueOrThrow({
      where: { id },
    });
    const nombres = await nombresDeAutores(this.prisma, [{ mensajes: [x] }]);
    return {
      id: x.id,
      autorId: x.autorId,
      autor: nombres.get(x.autorId) ?? '',
      texto: x.texto,
      adjuntoId: x.adjuntoArchivoId,
      createdAt: x.createdAt.toISOString(),
    };
  }

  /** CA-4.1, CA-4.3: el Diseñador revisa y corrige; el cliente aprueba o devuelve. */
  async transicion(
    u: UsuarioActual,
    marcadorId: string,
    d: TransicionObservacion,
  ) {
    const { marcador, obra, rol } = await this.acceso.marcador(u, marcadorId);
    await this.acceso.exigirEscribir(u, rol);
    this.acceso.exigirEscritura(obra);
    if (d.accion === 'DEVOLVER' && !d.comentario)
      throw new ErrorNegocio('VALIDACION', 'Contá qué falta corregir', {
        errores: [{ campo: 'comentario', mensaje: 'Contá qué falta corregir' }],
      });
    await this.prisma.$transaction(async (tx) => {
      const a = await bloquearAmbiente(tx, marcador.ambienteId);
      if (a.estado !== 'ABIERTO') throw new ErrorNegocio('AMBIENTE_CERRADO');
      const m = await bloquearMarcador(tx, marcadorId, d.version);
      const destino = exigir(
        transicionObservacion(d.accion, m.estado, rol, m.interno),
        'cambiar la observación',
      );
      await cambiarObservacion(tx, m, destino, {
        usuarioId: u.id,
        comentario: d.comentario ?? null,
      });
      if (rol === 'CLI') await respondioElCliente(tx, a.id, this.reloj.ahora());
      if (d.accion === 'DEVOLVER')
        await this.evento(tx, EVENTOS_DISENO.observacionDevuelta, {
          obraId: a.obraId,
          ambienteId: a.id,
          versionId: m.versionId,
          marcadorId,
          usuarioId: u.id,
          comentario: d.comentario ?? null,
        });
    });
    this.outbox.notify();
    return this.uno(u, marcadorId);
  }

  private evento(tx: Tx, topico: string, e: EventoObservacion) {
    return this.outbox.add(tx, {
      topic: topico,
      key: claveAmbiente(e.ambienteId),
      payload: e,
    });
  }
}
