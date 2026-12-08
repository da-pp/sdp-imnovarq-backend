import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../common/idempotencia.js';
import type {
  AmbienteRelevado,
  Archivo,
  Prisma,
  Relevamiento,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import {
  ArchivosService,
  archivoPublico,
} from '../archivos/archivos.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { AlcanceClientes } from '../clientes/alcance.js';
import { exigirClienteVigente } from '../clientes/vigente.js';
import {
  type AltaAmbiente,
  type AltaRelevamiento,
  CAMPOS_RELEVAMIENTO,
  type EdicionRelevamiento,
} from './esquemas.js';
import type {
  AmbienteParaPresupuesto,
  AmbientesParaPresupuestoPort,
  DatosParaFicha,
  RelevamientoParaFichaPort,
} from './puertos.js';

const dec = (d: Prisma.Decimal | null) => (d ? d.toFixed(2) : null);
/** Un decimal del pedido («3.2», «003.20») con el formato de `dec`, para comparar (T033). */
const dec2 = (v: string | null | undefined) => {
  if (v == null) return null;
  const [enteros, decimales = ''] = v.split('.');
  return `${BigInt(enteros)}.${decimales.padEnd(2, '0')}`;
};
const DECIMALES_RELEVAMIENTO = ['superficieTotal', 'superficieIntervenir'];
const MEDIDAS = ['largo', 'ancho', 'alto'] as const;
const json = <T>(v: Prisma.JsonValue) => (v ?? null) as T | null;
/** null de la API → borra el JSON en la base. */
const aJson = (v: object | null | undefined) =>
  v === null ? ('DbNull' as const) : v;

type ConAmbientes = Relevamiento & { ambientes: AmbienteRelevado[] };

/** Relevamiento en el lugar (RF-5). Solo la Arquitecta: es material de trabajo. */
@Injectable()
export class RelevamientosService
  implements RelevamientoParaFichaPort, AmbientesParaPresupuestoPort
{
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceClientes,
    private readonly archivos: ArchivosService,
  ) {}

  /** La ficha del cliente a nivel COMPLETO; el cliente sobre una ajena, 404. */
  private async exigir(u: UsuarioActual, clienteId: string): Promise<void> {
    if ((await this.alcance.de(u, clienteId)) !== 'COMPLETO')
      throw new ErrorNegocio('SIN_PERMISO');
  }

  private async cargar(id: string): Promise<ConAmbientes> {
    const r = await this.prisma.relevamiento.findUnique({
      where: { id },
      include: { ambientes: { orderBy: { createdAt: 'asc' } } },
    });
    if (!r) throw new ErrorNegocio('NO_ENCONTRADO');
    return r;
  }

  private ambientePublico(a: AmbienteRelevado, archivos: Archivo[]) {
    return {
      id: a.id,
      tipo: a.tipo,
      nombre: a.nombre,
      largo: dec(a.largo),
      ancho: dec(a.ancho),
      alto: dec(a.alto),
      observaciones: a.observaciones,
      archivos: archivos
        .filter((f) => f.entidadId === a.id)
        .map(archivoPublico),
      actualizadoEn: a.updatedAt,
    };
  }

  private async publico(r: ConAmbientes) {
    const [deAmbientes, propios] = await Promise.all([
      this.archivos.de(
        'ambiente',
        r.ambientes.map((a) => a.id),
      ),
      this.archivos.de('relevamiento', [r.id]),
    ]);
    return {
      id: r.id,
      clienteId: r.clienteId,
      citaId: r.citaId,
      direccion: r.direccion,
      tipoInmueble: r.tipoInmueble,
      piso: r.piso,
      ascensor: r.ascensor,
      superficieTotal: dec(r.superficieTotal),
      superficieIntervenir: dec(r.superficieIntervenir),
      estructura: r.estructura,
      estadoPrevio: r.estadoPrevio,
      servicios: json<Record<string, boolean>>(r.servicios),
      acopio: r.acopio,
      reglamento: json<Record<string, string>>(r.reglamento),
      ambientes: r.ambientes.map((a) => this.ambientePublico(a, deAmbientes)),
      archivos: propios.map(archivoPublico),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  /**
   * Los campos del alta, para comparar un reintento con el mismo id (T033):
   * del pedido (`r` ausente) o del relevamiento guardado.
   */
  private huellaRelevamiento(d: AltaRelevamiento, r?: Relevamiento) {
    const fuente = (r ?? d) as Record<string, unknown>;
    const huella: Record<string, unknown> = {
      clienteId: fuente.clienteId,
      citaId: fuente.citaId,
    };
    for (const k of CAMPOS_RELEVAMIENTO) {
      const v = fuente[k];
      huella[k] = !DECIMALES_RELEVAMIENTO.includes(k)
        ? v
        : r
          ? dec(v as Prisma.Decimal | null)
          : dec2(v as string | null | undefined);
    }
    return huella;
  }

  /**
   * CA-5.1, CA-5.4. La cita, si viene, tiene que ser del mismo cliente.
   * Idempotente con el id del cliente (T033); el permiso se exige antes.
   */
  async crear(datos: AltaRelevamiento, u: UsuarioActual) {
    const cliente = await this.prisma.cliente.findUnique({
      where: { id: datos.clienteId },
      select: { id: true },
    });
    if (!cliente) throw new ErrorNegocio('NO_ENCONTRADO');
    await this.exigir(u, cliente.id);
    return altaIdempotente({
      id: datos.id,
      buscar: (id) =>
        this.prisma.relevamiento.findUnique({
          where: { id },
          include: { ambientes: { orderBy: { createdAt: 'asc' } } },
        }),
      igual: (r) =>
        mismoCuerpo(
          this.huellaRelevamiento(datos),
          this.huellaRelevamiento(datos, r),
        ),
      publicar: (r) => this.publico(r),
      crear: () => this.insertar(datos, cliente.id),
    });
  }

  private async insertar(datos: AltaRelevamiento, clienteId: string) {
    const cliente = { id: clienteId };
    if (datos.citaId) {
      const cita = await this.prisma.cita.findUnique({
        where: { id: datos.citaId },
        select: { clienteId: true },
      });
      if (!cita) throw new ErrorNegocio('NO_ENCONTRADO', 'La cita no existe');
      if (cita.clienteId !== cliente.id)
        throw new ErrorNegocio('CONFLICTO', 'La cita es de otro cliente');
    }
    const { servicios, reglamento, ...resto } = datos;
    const r = await this.prisma.$transaction(async (tx) => {
      await exigirClienteVigente(tx, cliente.id);
      return tx.relevamiento.create({
        data: {
          ...resto,
          servicios: aJson(servicios),
          reglamento: aJson(reglamento),
        },
        include: { ambientes: true },
      });
    });
    return this.publico(r);
  }

  async ver(id: string, u: UsuarioActual) {
    const r = await this.cargar(id);
    await this.exigir(u, r.clienteId);
    return this.publico(r);
  }

  async editar(id: string, cambios: EdicionRelevamiento, u: UsuarioActual) {
    const actual = await this.cargar(id);
    await this.exigir(u, actual.clienteId);
    const { servicios, reglamento, ...resto } = cambios;
    await this.prisma.relevamiento.update({
      where: { id },
      data: {
        ...resto,
        ...(servicios !== undefined && { servicios: aJson(servicios) }),
        ...(reglamento !== undefined && { reglamento: aJson(reglamento) }),
      },
    });
    return this.publico(await this.cargar(id));
  }

  /**
   * CA-5.2. Las fotos se suben después, por tus, con entidad `ambiente`.
   * Idempotente con el id del cliente (T033): el reintento con mala señal no
   * duplica el ambiente. El mismo id en otro relevamiento es otro cuerpo.
   */
  async agregarAmbiente(id: string, datos: AltaAmbiente, u: UsuarioActual) {
    const r = await this.cargar(id);
    await this.exigir(u, r.clienteId);
    const pedido = {
      relevamientoId: id,
      tipo: datos.tipo,
      nombre: datos.nombre,
      observaciones: datos.observaciones,
      ...Object.fromEntries(MEDIDAS.map((k) => [k, dec2(datos[k])])),
    };
    return altaIdempotente({
      id: datos.id,
      buscar: (aid) =>
        this.prisma.ambienteRelevado.findUnique({ where: { id: aid } }),
      igual: (a) =>
        mismoCuerpo(pedido, {
          relevamientoId: a.relevamientoId,
          tipo: a.tipo,
          nombre: a.nombre,
          observaciones: a.observaciones,
          ...Object.fromEntries(MEDIDAS.map((k) => [k, dec(a[k])])),
        }),
      publicar: async (a) =>
        this.ambientePublico(a, await this.archivos.de('ambiente', [a.id])),
      crear: async () =>
        this.ambientePublico(
          await this.prisma.ambienteRelevado.create({
            data: { ...datos, relevamientoId: id },
          }),
          [],
        ),
    });
  }

  // ─── Puertos para las specs 003 y 005 ─────────────────────────────────────

  async datos(relevamientoId: string): Promise<DatosParaFicha | null> {
    const r = await this.prisma.relevamiento.findUnique({
      where: { id: relevamientoId },
      include: { ambientes: { select: { id: true } } },
    });
    if (!r) return null;
    const archivos = [
      ...(await this.archivos.de(
        'ambiente',
        r.ambientes.map((a) => a.id),
      )),
      ...(await this.archivos.de('relevamiento', [r.id])),
    ];
    return {
      relevamientoId: r.id,
      clienteId: r.clienteId,
      direccion: r.direccion,
      tipoInmueble: r.tipoInmueble,
      piso: r.piso,
      ascensor: r.ascensor,
      superficieTotal: dec(r.superficieTotal),
      superficieIntervenir: dec(r.superficieIntervenir),
      estructura: r.estructura,
      estadoPrevio: r.estadoPrevio,
      servicios: json(r.servicios),
      acopio: r.acopio,
      reglamento: json(r.reglamento),
      archivoIds: archivos.map((f) => f.id),
    };
  }

  async de(relevamientoId: string): Promise<AmbienteParaPresupuesto[]> {
    const ambientes = await this.prisma.ambienteRelevado.findMany({
      where: { relevamientoId },
      orderBy: { createdAt: 'asc' },
    });
    return ambientes.map((a) => ({
      ambienteId: a.id,
      tipo: a.tipo,
      nombre: a.nombre,
      largo: dec(a.largo),
      ancho: dec(a.ancho),
      alto: dec(a.alto),
      observaciones: a.observaciones,
    }));
  }
}
