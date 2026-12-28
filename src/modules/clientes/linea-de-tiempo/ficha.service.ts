import { Inject, Injectable } from '@nestjs/common';
import {
  type HitoDeCliente,
  OBRAS_DE_CLIENTE,
  type ObrasDeClientePort,
  PRESUPUESTOS_DE_CLIENTE,
  type PresupuestosDeClientePort,
} from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { EstadoCliente } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { Nivel } from '../alcance.js';
import { clientePublico } from '../clientes.service.js';

const hito = (h: HitoDeCliente) => ({
  id: h.id,
  fecha: h.fecha,
  estado: h.estado,
  version: h.version ?? null,
  titulo: h.titulo,
});

/** Ficha con su historial, línea de tiempo y búsqueda (RF-2). */
@Injectable()
export class FichaService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(PRESUPUESTOS_DE_CLIENTE)
    private readonly presupuestos: PresupuestosDeClientePort,
    @Inject(OBRAS_DE_CLIENTE) private readonly obras: ObrasDeClientePort,
  ) {}

  /** CA-2.3: por nombre, email, teléfono o dirección; sin estado, sin los inactivos (CA-1.5). */
  async listar(q: {
    q?: string;
    estado?: EstadoCliente;
    limit: number;
    cursor?: string;
  }) {
    const texto = q.q?.trim();
    // N-048: se busca por teléfono solo si lo escrito parece un teléfono
    // (dígitos, espacios, +, -, paréntesis); "Calle 1234" no trae teléfonos.
    const pareceTelefono = !!texto && /^[\d\s()+-]+$/.test(texto);
    const digitos = pareceTelefono ? texto.replace(/\D/g, '') : '';
    const busqueda: Prisma.ClienteWhereInput[] = texto
      ? [
          { nombre: { contains: texto, mode: 'insensitive' } },
          { apellido: { contains: texto, mode: 'insensitive' } },
          { razonSocial: { contains: texto, mode: 'insensitive' } },
          { email: { contains: texto, mode: 'insensitive' } },
          ...(digitos.length >= 4
            ? [{ telefonoE164: { contains: digitos } }]
            : []),
          {
            relevamientos: {
              some: { direccion: { contains: texto, mode: 'insensitive' } },
            },
          },
        ]
      : [];
    const filas = await this.prisma.cliente.findMany({
      where: {
        estado: q.estado ?? { not: 'INACTIVO' },
        ...(busqueda.length ? { OR: busqueda } : {}),
        ...(q.cursor ? { id: { lt: q.cursor } } : {}),
      },
      orderBy: { id: 'desc' },
      take: q.limit + 1,
    });
    const items = filas.slice(0, q.limit);
    return {
      items: items.map(clientePublico),
      siguienteCursor:
        filas.length > q.limit ? items[items.length - 1].id : null,
    };
  }

  async varias(ids: string[]) {
    const filas = await this.prisma.cliente.findMany({
      where: { id: { in: ids } },
      orderBy: { createdAt: 'asc' },
    });
    return { items: filas.map(clientePublico), siguienteCursor: null };
  }

  /**
   * CA-2.1. Administración (FICHA) ve solo los datos; el cliente y sus
   * contactos (PROPIO), sin los relevamientos, que son material de trabajo.
   */
  async ficha(id: string, nivel: Nivel) {
    const c = await this.prisma.cliente.findUniqueOrThrow({
      where: { id },
      include: {
        // Los revocados quedan como historial y en la auditoría, no en la ficha (H21).
        contactos: {
          where: { estado: 'ACTIVO' },
          include: { usuario: true },
          orderBy: { createdAt: 'asc' },
        },
        citas: { orderBy: { inicio: 'desc' } },
        relevamientos: { orderBy: { createdAt: 'desc' } },
      },
    });
    const datos = clientePublico(c);
    if (nivel === 'FICHA') return datos;
    const [presupuestos, obras] = await Promise.all([
      this.presupuestos.deCliente(id),
      this.obras.deCliente(id),
    ]);
    return {
      ...datos,
      contactosAdicionales: c.contactos.map((v) => ({
        id: v.id,
        usuarioId: v.usuarioId,
        nombre: v.usuario.nombre,
        apellido: v.usuario.apellido,
        relacion: v.relacion,
        permiso: v.permiso,
        estado: v.usuario.estado,
      })),
      citas: c.citas.map((cita) => ({
        id: cita.id,
        inicio: cita.inicio,
        duracionMin: cita.duracionMin,
        lugar: cita.lugar,
        link: cita.link,
        motivo: cita.motivo,
        estado: cita.estado,
        citaAnteriorId: cita.citaAnteriorId,
      })),
      ...(nivel === 'COMPLETO'
        ? {
            relevamientos: c.relevamientos.map((r) => ({
              id: r.id,
              direccion: r.direccion,
              tipoInmueble: r.tipoInmueble,
              citaId: r.citaId,
              createdAt: r.createdAt,
            })),
          }
        : {}),
      presupuestos: presupuestos.map(hito),
      obras: obras.map(hito),
    };
  }

  /** CA-2.1: todo lo anterior ordenado por fecha, lo más reciente primero. */
  async lineaDeTiempo(id: string, nivel: Nivel) {
    const [citas, relevamientos, presupuestos, obras] = await Promise.all([
      this.prisma.cita.findMany({ where: { clienteId: id } }),
      nivel === 'COMPLETO'
        ? this.prisma.relevamiento.findMany({ where: { clienteId: id } })
        : Promise.resolve([]),
      this.presupuestos.deCliente(id),
      this.obras.deCliente(id),
    ]);
    const eventos = [
      ...citas.map((c) => ({
        tipo: 'CITA' as const,
        id: c.id,
        fecha: c.inicio,
        estado: c.estado,
        titulo: c.motivo,
      })),
      ...relevamientos.map((r) => ({
        tipo: 'RELEVAMIENTO' as const,
        id: r.id,
        fecha: r.createdAt,
        estado: null,
        titulo: r.direccion,
      })),
      ...presupuestos.map((p) => ({
        tipo: 'PRESUPUESTO' as const,
        id: p.id,
        fecha: p.fecha,
        estado: p.estado,
        titulo: p.titulo,
      })),
      ...obras.map((o) => ({
        tipo: 'OBRA' as const,
        id: o.id,
        fecha: o.fecha,
        estado: o.estado,
        titulo: o.titulo,
      })),
    ].sort((a, b) => b.fecha.getTime() - a.fecha.getTime());
    return { eventos };
  }
}
