import { Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import type {
  Prisma,
  ProductoCatalogo,
} from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { exigirArquitecta } from '../acceso.js';
import type {
  EdicionProducto,
  FiltroProductos,
  NuevoProducto,
} from '../esquemas.js';
import { INCLUDE_PRODUCTO, monto, productoVista } from '../vistas.js';

const ENTIDAD = 'producto-catalogo';

/** Lo editable del producto, normalizado (para la idempotencia y la auditoría). */
const datosDe = (p: ProductoCatalogo) => ({
  nombre: p.nombre,
  descripcion: p.descripcion,
  categoria: p.categoria,
  medidas: p.medidas,
  precioVenta: monto(p.precioVenta),
  costo: monto(p.costo),
  proveedor: p.proveedor,
  estado: p.estado,
});

/**
 * Productos del catálogo del estudio (RF-3, plan §6.1): solo la Arquitecta
 * (H15, CA-4.1). Precio y costo en ARS; los cambios valen hacia adelante: no
 * tocan opciones ofrecidas ni ventas (N-064). Las fotos llegan por tus
 * (`archivos/registro.ts`) y quitarlas borra el vínculo, no el archivo (H17).
 */
@Injectable()
export class ProductosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly archivos: ArchivosService,
  ) {}

  private async publicar(db: Prisma.TransactionClient, id: string) {
    return productoVista(
      await db.productoCatalogo.findUniqueOrThrow({
        where: { id },
        include: INCLUDE_PRODUCTO,
      }),
    );
  }

  async listar(u: UsuarioActual, f: FiltroProductos) {
    exigirArquitecta(u);
    const ps = await this.prisma.productoCatalogo.findMany({
      where: {
        categoria: f.categoria,
        estado: f.estado,
        ...(f.q && { nombre: { contains: f.q, mode: 'insensitive' } }),
      },
      include: INCLUDE_PRODUCTO,
      orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    return ps.map(productoVista);
  }

  /** CA-3.1: alta ACTIVO, idempotente por id. */
  async crear(u: UsuarioActual, p: NuevoProducto, contexto?: ContextoPeticion) {
    exigirArquitecta(u);
    const pedido = {
      nombre: p.nombre,
      descripcion: p.descripcion ?? null,
      categoria: p.categoria,
      medidas: p.medidas ?? null,
      precioVenta: monto(p.precioVenta),
      costo: monto(p.costo),
      proveedor: p.proveedor,
    };
    return altaIdempotente({
      id: p.id,
      buscar: (id) =>
        this.prisma.productoCatalogo.findUnique({ where: { id } }),
      igual: (x: ProductoCatalogo) => {
        const { estado: _e, ...guardado } = datosDe(x);
        return mismoCuerpo(pedido, guardado);
      },
      publicar: (x) => this.publicar(this.prisma, x.id),
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          await tx.productoCatalogo.create({
            data: { id: p.id, ...pedido, creadoPor: u.id },
          });
          await this.auditoria.registrar(
            {
              accion: 'CATALOGO_PRODUCTO_CREADO',
              usuarioId: u.id,
              contexto,
              entidad: ENTIDAD,
              entidadId: p.id,
              detalle: pedido,
            },
            tx,
          );
          return this.publicar(tx, p.id);
        }),
    });
  }

  /** Edita, activa o inactiva con versión (409 PRODUCTO_MODIFICADO); hacia adelante (N-064). */
  async editar(
    u: UsuarioActual,
    id: string,
    e: EdicionProducto,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const { version, ...cambios } = e;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM productos_catalogo WHERE id = ${id}::uuid FOR UPDATE`;
      const actual = await tx.productoCatalogo.findUnique({ where: { id } });
      if (!actual) throw new ErrorNegocio('NO_ENCONTRADO');
      if (actual.version !== version)
        throw new ErrorNegocio('PRODUCTO_MODIFICADO');
      const nuevo = await tx.productoCatalogo.update({
        where: { id },
        data: {
          ...cambios,
          ...(cambios.precioVenta !== undefined && {
            precioVenta: monto(cambios.precioVenta),
          }),
          ...(cambios.costo !== undefined && { costo: monto(cambios.costo) }),
          version: { increment: 1 },
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'CATALOGO_PRODUCTO_EDITADO',
          usuarioId: u.id,
          contexto,
          entidad: ENTIDAD,
          entidadId: id,
          detalle: { antes: datosDe(actual), despues: datosDe(nuevo) },
        },
        tx,
      );
      return this.publicar(tx, id);
    });
  }

  /** H17: borra el vínculo; el archivo queda. */
  async quitarFoto(u: UsuarioActual, productoId: string, archivoId: string) {
    exigirArquitecta(u);
    const { count } = await this.prisma.fotoProductoCatalogo.deleteMany({
      where: { productoId, archivoId },
    });
    if (count === 0) throw new ErrorNegocio('NO_ENCONTRADO');
  }

  /** La foto (o su miniatura) si es de ese producto; si no, 404. */
  async foto(
    u: UsuarioActual,
    productoId: string,
    archivoId: string,
    miniatura: boolean,
  ) {
    exigirArquitecta(u);
    const f = await this.prisma.fotoProductoCatalogo.findFirst({
      where: { productoId, archivoId },
      select: { id: true },
    });
    if (!f) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(archivoId, miniatura);
  }
}
