import { Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../common/contexto.js';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../common/idempotencia.js';
import type { Prisma, Proveedor } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { exigirEstudio } from './acceso.js';
import type {
  EdicionProveedor,
  FiltroProveedores,
  NuevoProveedor,
} from './esquemas.js';
import { enUso, INCLUDE_PROVEEDOR, proveedorVista } from './vistas.js';

const ENTIDAD = 'proveedor';

type Tx = Prisma.TransactionClient;

/**
 * Un contacto externo que no existe es 422 VALIDACION (plan §6.1): el cuerpo
 * está bien formado pero no se puede usar. Mismo código, status 422 (como
 * ArchivoInvalido422).
 */
class ContactoInexistente422 extends ErrorNegocio {
  constructor() {
    super('VALIDACION', 'contactoExternoId: no existe ese contacto externo');
  }

  override getStatus(): number {
    return 422;
  }
}

/** Lo editable del proveedor, normalizado (idempotencia y auditoría). */
const datosDe = (p: Proveedor) => ({
  nombre: p.nombre,
  cuit: p.cuit,
  telefono: p.telefono,
  email: p.email,
  contactoExternoId: p.contactoExternoId,
  notas: p.notas,
  estado: p.estado,
});

/** El índice único del CUIT (o de la FK del contacto) traducido a su error. */
function traducir(e: unknown): never {
  const err = e as { code?: string; meta?: unknown; message?: string };
  const texto = JSON.stringify(err.meta ?? err.message ?? '');
  if (err.code === 'P2002' && texto.includes('cuit'))
    throw new ErrorNegocio('PROVEEDOR_DUPLICADO');
  throw e;
}

/**
 * Proveedores del estudio (RF-6, plan §6.1, H14): la Arquitecta y
 * Administración los dan de alta, editan, inactivan y borran. Se borran solo
 * si nunca se usaron (sin presupuestos ni encargos); si no, se inactivan
 * (CA-6.2). Inactivar no toca presupuestos ni encargos existentes.
 */
@Injectable()
export class ProveedoresService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  private async publicar(db: Tx, id: string) {
    return proveedorVista(
      await db.proveedor.findUniqueOrThrow({
        where: { id },
        include: INCLUDE_PROVEEDOR,
      }),
    );
  }

  private async exigirContacto(db: Tx, id: string | null | undefined) {
    if (!id) return;
    if (!(await db.contactoExterno.count({ where: { id } })))
      throw new ContactoInexistente422();
  }

  private async exigirCuitLibre(db: Tx, cuit: string | null, id: string) {
    if (!cuit) return;
    const otro = await db.proveedor.findUnique({
      where: { cuit },
      select: { id: true },
    });
    if (otro && otro.id !== id) throw new ErrorNegocio('PROVEEDOR_DUPLICADO');
  }

  async listar(u: UsuarioActual, f: FiltroProveedores) {
    exigirEstudio(u);
    const ps = await this.prisma.proveedor.findMany({
      where: {
        estado: f.estado,
        ...(f.q && { nombre: { contains: f.q, mode: 'insensitive' } }),
      },
      include: INCLUDE_PROVEEDOR,
      orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    return ps.map(proveedorVista);
  }

  /** CA-6.1: alta ACTIVO, idempotente por id. */
  async crear(
    u: UsuarioActual,
    p: NuevoProveedor,
    contexto?: ContextoPeticion,
  ) {
    exigirEstudio(u);
    const pedido = {
      nombre: p.nombre,
      cuit: p.cuit ?? null,
      telefono: p.telefono ?? null,
      email: p.email ?? null,
      contactoExternoId: p.contactoExternoId ?? null,
      notas: p.notas ?? null,
    };
    return altaIdempotente({
      id: p.id,
      buscar: (id) => this.prisma.proveedor.findUnique({ where: { id } }),
      igual: (x: Proveedor) => {
        const { estado: _e, ...guardado } = datosDe(x);
        return mismoCuerpo(pedido, guardado);
      },
      publicar: (x) => this.publicar(this.prisma, x.id),
      crear: () =>
        this.prisma
          .$transaction(async (tx) => {
            await this.exigirContacto(tx, pedido.contactoExternoId);
            await this.exigirCuitLibre(tx, pedido.cuit, p.id ?? '');
            const nuevo = await tx.proveedor.create({
              data: { id: p.id, ...pedido, creadoPor: u.id },
            });
            await this.auditoria.registrar(
              {
                accion: 'PROVEEDOR_CREADO',
                usuarioId: u.id,
                contexto,
                entidad: ENTIDAD,
                entidadId: nuevo.id,
                detalle: pedido,
              },
              tx,
            );
            return this.publicar(tx, nuevo.id);
          })
          .catch(traducir),
    });
  }

  /** Edita, inactiva o activa con versión (409 PROVEEDOR_MODIFICADO). */
  async editar(
    u: UsuarioActual,
    id: string,
    e: EdicionProveedor,
    contexto?: ContextoPeticion,
  ) {
    exigirEstudio(u);
    const { version, ...cambios } = e;
    return this.prisma
      .$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM proveedores WHERE id = ${id}::uuid FOR UPDATE`;
        const actual = await tx.proveedor.findUnique({ where: { id } });
        if (!actual) throw new ErrorNegocio('NO_ENCONTRADO');
        if (actual.version !== version)
          throw new ErrorNegocio('PROVEEDOR_MODIFICADO');
        await this.exigirContacto(tx, cambios.contactoExternoId);
        if (cambios.cuit !== undefined)
          await this.exigirCuitLibre(tx, cambios.cuit, id);
        const nuevo = await tx.proveedor.update({
          where: { id },
          data: { ...cambios, version: { increment: 1 } },
        });
        await this.auditoria.registrar(
          {
            accion: 'PROVEEDOR_EDITADO',
            usuarioId: u.id,
            contexto,
            entidad: ENTIDAD,
            entidadId: id,
            detalle: { antes: datosDe(actual), despues: datosDe(nuevo) },
          },
          tx,
        );
        return this.publicar(tx, id);
      })
      .catch(traducir);
  }

  /** CA-6.2: solo si nunca se usó; si no, 409 PROVEEDOR_EN_USO. */
  async borrar(u: UsuarioActual, id: string, contexto?: ContextoPeticion) {
    exigirEstudio(u);
    await this.prisma
      .$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM proveedores WHERE id = ${id}::uuid FOR UPDATE`;
        const actual = await tx.proveedor.findUnique({
          where: { id },
          include: INCLUDE_PROVEEDOR,
        });
        if (!actual) throw new ErrorNegocio('NO_ENCONTRADO');
        if (enUso(actual)) throw new ErrorNegocio('PROVEEDOR_EN_USO');
        await tx.proveedor.delete({ where: { id } });
        await this.auditoria.registrar(
          {
            accion: 'PROVEEDOR_BORRADO',
            usuarioId: u.id,
            contexto,
            entidad: ENTIDAD,
            entidadId: id,
            detalle: datosDe(actual),
          },
          tx,
        );
      })
      .catch((e: unknown) => {
        // Una FK RESTRICT que ganó la carrera: alguien lo usó mientras tanto.
        if ((e as { code?: string }).code === 'P2003')
          throw new ErrorNegocio('PROVEEDOR_EN_USO');
        throw e;
      });
  }
}
