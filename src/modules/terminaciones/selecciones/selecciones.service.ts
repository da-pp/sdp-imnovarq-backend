import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ArchivoInvalido422 } from '../../../common/errores/archivo-invalido-422.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type {
  ComentarioSeleccion,
  Obra,
  Prisma,
  Seleccion,
} from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  VENTAS_CATALOGO,
  type VentasCatalogoPort,
} from '../../catalogo-estudio/puertos/ventas-catalogo.js';
import { aDia, aFecha } from '../../cronograma/dias.js';
import {
  AccesoTerminaciones,
  exigirArquitecta,
  hoy,
  rol,
  type Tx,
} from '../acceso.js';
import { exigirFotoOpcion } from '../archivos/registro.js';
import {
  transicionCompra,
  transicionSeleccion,
  viaDeCompra,
} from '../dominio/estados.js';
import { admiteMovimiento } from '../dominio/obra.js';
import { validarOpciones } from '../dominio/opciones.js';
import type {
  Compra,
  ConMotivo,
  Eleccion,
  NuevaSeleccion,
  NuevoComentario,
  Prorroga,
} from '../esquemas.js';
import {
  claveObraTerminaciones,
  EVENTOS_TERMINACIONES,
  type EventoComentario,
  type EventoSeleccion,
} from '../eventos.js';
import {
  bloquearObraCompartida,
  bloquearSeleccion,
  exigir,
  exigirObraConMovimiento,
  exigirObraParaCompra,
  registrarCambio,
} from '../transiciones.js';
import {
  comentarioVista,
  INCLUDE_SELECCION,
  monto,
  type SeleccionConDetalle,
  seleccionVista,
  visitaVista,
} from '../vistas.js';

const ENTIDAD = 'seleccion';

/**
 * Selecciones de terminaciones (RF-1, RF-2, plan §6.3): la Arquitecta crea con
 * 2 a 4 opciones (las del catálogo, por VENTAS_CATALOGO, congelan el precio),
 * prorroga, cancela, reabre y marca la compra; el titular o un contacto
 * Completo elige (la venta del catálogo nace en la misma transacción) y
 * comenta. Orden de bloqueo: obra (`FOR SHARE`) → selección (`FOR UPDATE`) →
 * producto o venta (puerto).
 */
@Injectable()
export class SeleccionesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly archivos: ArchivosService,
    private readonly acceso: AccesoTerminaciones,
    @Inject(VENTAS_CATALOGO) private readonly ventas: VentasCatalogoPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Proyecta selecciones con el rol de `u`, las ventas y `puedo`. */
  private async proyectar(
    u: UsuarioActual,
    obra: Pick<Obra, 'clienteId' | 'estado'>,
    ss: SeleccionConDetalle[],
    db: Tx = this.prisma,
  ) {
    const r = rol(u);
    if (r === null) throw new ErrorNegocio('SIN_PERMISO');
    const ventaIds = ss.map((s) => s.ventaId).filter((v) => v !== null);
    const ventas =
      r === 'DIS' ? new Map() : await this.ventas.resumen(ventaIds, db);
    const productos = await this.ventas.productos(
      ss.flatMap((s) => s.opciones.flatMap((o) => o.productoId ?? [])),
      db,
    );
    const decide =
      r === 'CLI' && (await this.acceso.puedeDecidir(u, obra.clienteId));
    const aprueba = decide && (await this.acceso.aprueba(u));
    const ctx = {
      rol: r,
      decide,
      aprueba,
      estadoObra: obra.estado,
      hoy: hoy(this.reloj),
      ventas,
      productos,
    };
    return ss.map((s) => seleccionVista(s, ctx));
  }

  private async publicar(u: UsuarioActual, id: string, db: Tx = this.prisma) {
    const s = await db.seleccion.findUniqueOrThrow({
      where: { id },
      include: { ...INCLUDE_SELECCION, obra: true },
    });
    const [v] = await this.proyectar(u, s.obra, [s], db);
    return v;
  }

  /** GET /obras/:obraId/terminaciones (plan §6.3). */
  async vista(u: UsuarioActual, obraId: string) {
    const obra = await this.acceso.obra(u, obraId);
    const ss = await this.prisma.seleccion.findMany({
      where: { obraId },
      include: INCLUDE_SELECCION,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const selecciones = await this.proyectar(u, obra, ss);
    const arq = rol(u) === 'ARQ' && admiteMovimiento(obra.estado);
    const base = {
      obra: { id: obra.id, nombre: obra.nombre, estado: obra.estado },
      selecciones,
      puedo: { crear: arq, agendar: arq },
    };
    if (rol(u) === 'DIS') return base;
    const ahora = this.reloj.ahora();
    const visitas = await this.prisma.visitaCompras.findMany({
      where: { obraId },
      orderBy: [{ inicio: 'asc' }, { id: 'asc' }],
    });
    return { ...base, visitas: visitas.map((v) => visitaVista(v, ahora)) };
  }

  /** GET /selecciones/:id. */
  async detalle(u: UsuarioActual, id: string) {
    await this.acceso.seleccion(u, id);
    return this.publicar(u, id);
  }

  private exigirDesdeHoy(fecha: string) {
    if (fecha < hoy(this.reloj))
      throw new ErrorNegocio(
        'VALIDACION',
        'fechaLimite: tiene que ser hoy o después',
      );
  }

  /** CA-1.1, CA-1.2: alta ABIERTA con sus opciones, idempotente por id. */
  async crear(
    u: UsuarioActual,
    obraId: string,
    p: NuevaSeleccion,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    await this.acceso.obra(u, obraId);
    const pedido = {
      obraId,
      ubicacion: p.ubicacion,
      titulo: p.titulo,
      descripcion: p.descripcion ?? null,
      fechaLimite: p.fechaLimite,
    };
    const r = await altaIdempotente({
      id: p.id,
      buscar: (id) => this.prisma.seleccion.findUnique({ where: { id } }),
      igual: (x: Seleccion) =>
        mismoCuerpo(pedido, {
          obraId: x.obraId,
          ubicacion: x.ubicacion,
          titulo: x.titulo,
          descripcion: x.descripcion,
          fechaLimite: aDia(x.fechaLimite),
        }),
      publicar: (x) => this.publicar(u, x.id),
      crear: async () => {
        this.exigirDesdeHoy(p.fechaLimite);
        const v = validarOpciones(p.opciones);
        if (!v.ok) throw new ErrorNegocio('VALIDACION', v.motivo);
        const fotos = p.opciones.flatMap((o) => (o.fotoId ? [o.fotoId] : []));
        if (new Set(fotos).size !== fotos.length)
          throw new ArchivoInvalido422('La misma foto en dos opciones');
        return this.prisma.$transaction(async (tx) => {
          exigirObraConMovimiento(await bloquearObraCompartida(tx, obraId));
          const opciones: Prisma.OpcionSeleccionCreateManyInput[] = [];
          for (const [i, o] of p.opciones.entries()) {
            const base = {
              id: o.id ?? randomUUID(),
              seleccionId: p.id,
              orden: i + 1,
              recomendada: o.recomendada,
              notas: o.notas ?? null,
            };
            if (o.productoId) {
              const ofrecido = await this.ventas.ofrecer(tx, o.productoId);
              opciones.push({
                ...base,
                titulo: ofrecido.nombre,
                medidas: ofrecido.medidas,
                productoId: o.productoId,
                cantidad: monto(o.cantidad!),
                precioVenta: ofrecido.precioVenta,
              });
            } else {
              if (o.fotoId) await exigirFotoOpcion(tx, obraId, o.fotoId, u);
              opciones.push({
                ...base,
                titulo: o.titulo!,
                medidas: o.medidas ?? null,
                fotoArchivoId: o.fotoId ?? null,
                link: o.link ?? null,
                precioOrientativo: o.precioOrientativo
                  ? monto(o.precioOrientativo)
                  : null,
              });
            }
          }
          await tx.seleccion.create({
            data: {
              id: p.id,
              obraId,
              ubicacion: p.ubicacion,
              titulo: p.titulo,
              descripcion: p.descripcion ?? null,
              fechaLimite: aFecha(p.fechaLimite),
              creadaPor: u.id,
            },
          });
          await tx.opcionSeleccion.createMany({ data: opciones });
          await registrarCambio(tx, {
            seleccionId: p.id,
            de: null,
            a: 'ABIERTA',
            usuarioId: u.id,
          });
          await this.auditoria.registrar(
            {
              accion: 'TERMINACIONES_SELECCION_CREADA',
              usuarioId: u.id,
              contexto,
              entidad: ENTIDAD,
              entidadId: p.id,
              obraId,
              detalle: {
                ...pedido,
                opciones: opciones.map((o) => ({
                  id: o.id,
                  titulo: o.titulo,
                  productoId: o.productoId ?? null,
                })),
              },
            },
            tx,
          );
          await this.outbox.add(tx, {
            topic: EVENTOS_TERMINACIONES.seleccionEnviada,
            key: claveObraTerminaciones(obraId),
            payload: { seleccionId: p.id } satisfies EventoSeleccion,
          });
          return this.publicar(u, p.id, tx);
        });
      },
    });
    if (!r.existente) this.outbox.notify();
    return r;
  }

  /** H12: prórroga en ABIERTA, con fecha desde hoy; rearma los avisos. */
  async prorrogar(
    u: UsuarioActual,
    id: string,
    p: Prorroga,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const obra = await this.acceso.seleccion(u, id);
    this.exigirDesdeHoy(p.fechaLimite);
    return this.prisma.$transaction(async (tx) => {
      const s = await bloquearSeleccion(tx, id, p.version);
      if (s.estado !== 'ABIERTA')
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Solo se prorroga una selección abierta',
        );
      await tx.seleccion.update({
        where: { id },
        data: {
          fechaLimite: aFecha(p.fechaLimite),
          recordatorioEnviadoEn: null,
          vencimientoAvisadoEn: null,
          version: { increment: 1 },
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'TERMINACIONES_SELECCION_PRORROGADA',
          usuarioId: u.id,
          contexto,
          entidad: ENTIDAD,
          entidadId: id,
          obraId: obra.id,
          detalle: { de: aDia(s.fechaLimite), a: p.fechaLimite },
        },
        tx,
      );
      return this.publicar(u, id, tx);
    });
  }

  /** H3: ABIERTA → CANCELADA con motivo; final. */
  async cancelar(
    u: UsuarioActual,
    id: string,
    p: ConMotivo,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const obra = await this.acceso.seleccion(u, id);
    return this.prisma.$transaction(async (tx) => {
      const s = await bloquearSeleccion(tx, id, p.version);
      const a = exigir(
        transicionSeleccion(s.estado, 'CANCELAR', 'ARQ'),
        'cancelar la selección',
      );
      await tx.seleccion.update({
        where: { id },
        data: {
          estado: a,
          canceladaPor: u.id,
          canceladaEn: this.reloj.ahora(),
          motivoCancelacion: p.motivo,
          version: { increment: 1 },
        },
      });
      await registrarCambio(tx, {
        seleccionId: id,
        de: s.estado,
        a,
        usuarioId: u.id,
        motivo: p.motivo,
      });
      await this.auditoria.registrar(
        {
          accion: 'TERMINACIONES_SELECCION_CANCELADA',
          usuarioId: u.id,
          contexto,
          entidad: ENTIDAD,
          entidadId: id,
          obraId: obra.id,
          detalle: { de: s.estado, a, motivo: p.motivo },
        },
        tx,
      );
      return this.publicar(u, id, tx);
    });
  }

  /**
   * CA-2.1, CA-4.2: el titular o un contacto Completo elige una opción de la
   * selección ABIERTA (también vencida, H4). Si es del catálogo, la venta
   * nace en la misma transacción (VENTAS_CATALOGO.crearVenta).
   */
  async elegir(
    u: UsuarioActual,
    id: string,
    p: Eleccion,
    contexto?: ContextoPeticion,
  ) {
    const obra = await this.acceso.seleccion(u, id);
    if (rol(u) !== 'CLI') throw new ErrorNegocio('SIN_PERMISO');
    await this.acceso.exigirClienteQueDecide(u, obra.clienteId);
    const r = await this.prisma.$transaction(async (tx) => {
      exigirObraConMovimiento(await bloquearObraCompartida(tx, obra.id));
      const s = await bloquearSeleccion(tx, id, p.version);
      const a = exigir(
        transicionSeleccion(s.estado, 'ELEGIR', 'CLI'),
        'elegir',
      );
      const opcion = s.opciones.find((o) => o.id === p.opcionId);
      if (!opcion) throw new ErrorNegocio('OPCION_INVALIDA');
      const ventaId = opcion.productoId
        ? await this.ventas.crearVenta(tx, {
            obraId: obra.id,
            clienteId: obra.clienteId,
            productoId: opcion.productoId,
            descripcion: opcion.titulo,
            cantidad: monto(opcion.cantidad!),
            precioUnitario: monto(opcion.precioVenta!),
            usuarioId: u.id,
            contexto,
          })
        : null;
      await tx.seleccion.update({
        where: { id },
        data: {
          estado: a,
          opcionElegidaId: opcion.id,
          elegidaPor: u.id,
          elegidaEn: this.reloj.ahora(),
          estadoCompra: 'POR_COMPRAR',
          ventaId,
          viaCompra: ventaId ? 'CATALOGO' : null,
          version: { increment: 1 },
        },
      });
      await registrarCambio(tx, {
        seleccionId: id,
        de: s.estado,
        a,
        usuarioId: u.id,
        opcionId: opcion.id,
        estadoCompra: 'POR_COMPRAR',
      });
      await this.auditoria.registrar(
        {
          accion: 'TERMINACIONES_ELECCION',
          usuarioId: u.id,
          contexto,
          entidad: ENTIDAD,
          entidadId: id,
          obraId: obra.id,
          detalle: { opcionId: opcion.id, titulo: opcion.titulo, ventaId },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_TERMINACIONES.eleccion,
        key: claveObraTerminaciones(obra.id),
        payload: { seleccionId: id } satisfies EventoSeleccion,
      });
      return this.publicar(u, id, tx);
    });
    this.outbox.notify();
    return r;
  }

  /**
   * H5: la Arquitecta reabre con motivo una ELEGIDA con la compra Por
   * comprar, con la obra en movimiento (H11); si tiene venta, la anula (409
   * VENTA_CON_COBRO si tiene pago).
   */
  async reabrir(
    u: UsuarioActual,
    id: string,
    p: ConMotivo,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const obra = await this.acceso.seleccion(u, id);
    const r = await this.prisma.$transaction(async (tx) => {
      exigirObraConMovimiento(await bloquearObraCompartida(tx, obra.id));
      const s = await bloquearSeleccion(tx, id, p.version);
      const a = exigir(
        transicionSeleccion(s.estado, 'REABRIR', 'ARQ', {
          estadoCompra: s.estadoCompra,
        }),
        'reabrir la selección',
      );
      if (s.ventaId)
        await this.ventas.anular(tx, s.ventaId, p.motivo, u.id, contexto);
      await tx.seleccion.update({
        where: { id },
        data: {
          estado: a,
          opcionElegidaId: null,
          elegidaPor: null,
          elegidaEn: null,
          estadoCompra: null,
          viaCompra: null,
          compraActualizadaPor: null,
          compraActualizadaEn: null,
          ventaId: null,
          version: { increment: 1 },
        },
      });
      await registrarCambio(tx, {
        seleccionId: id,
        de: s.estado,
        a,
        usuarioId: u.id,
        motivo: p.motivo,
      });
      await this.auditoria.registrar(
        {
          accion: 'TERMINACIONES_SELECCION_REABIERTA',
          usuarioId: u.id,
          contexto,
          entidad: ENTIDAD,
          entidadId: id,
          obraId: obra.id,
          detalle: {
            de: s.estado,
            a,
            motivo: p.motivo,
            opcionId: s.opcionElegidaId,
            ventaAnulada: s.ventaId,
          },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_TERMINACIONES.seleccionReabierta,
        key: claveObraTerminaciones(obra.id),
        payload: { seleccionId: id } satisfies EventoSeleccion,
      });
      return this.publicar(u, id, tx);
    });
    this.outbox.notify();
    return r;
  }

  /** CA-2.1, H16: la Arquitecta, el titular o un contacto Completo; inmutable e idempotente. */
  async comentar(u: UsuarioActual, id: string, p: NuevoComentario) {
    const r0 = rol(u);
    if (r0 !== 'ARQ' && r0 !== 'CLI') throw new ErrorNegocio('SIN_PERMISO');
    const obra = await this.acceso.seleccion(u, id);
    if (r0 === 'CLI')
      await this.acceso.exigirClienteQueComenta(u, obra.clienteId);
    const publicar = async (c: { id: string }, db: Tx = this.prisma) =>
      comentarioVista(
        await db.comentarioSeleccion.findUniqueOrThrow({
          where: { id: c.id },
          include: INCLUDE_SELECCION.comentarios.include,
        }),
      );
    const r = await altaIdempotente({
      id: p.id,
      buscar: (cid) =>
        this.prisma.comentarioSeleccion.findUnique({ where: { id: cid } }),
      igual: (x: ComentarioSeleccion) =>
        mismoCuerpo(
          { seleccionId: id, autorId: u.id, texto: p.texto },
          { seleccionId: x.seleccionId, autorId: x.autorId, texto: x.texto },
        ),
      publicar: (x) => publicar(x),
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          const s = await bloquearSeleccion(tx, id);
          if (s.estado !== 'ABIERTA' && s.estado !== 'ELEGIDA')
            throw new ErrorNegocio(
              'TRANSICION_INVALIDA',
              'La selección está cancelada',
            );
          await tx.comentarioSeleccion.create({
            data: { id: p.id, seleccionId: id, autorId: u.id, texto: p.texto },
          });
          await this.outbox.add(tx, {
            topic: EVENTOS_TERMINACIONES.comentario,
            key: claveObraTerminaciones(obra.id),
            payload: { comentarioId: p.id } satisfies EventoComentario,
          });
          return publicar({ id: p.id }, tx);
        }),
    });
    if (!r.existente) this.outbox.notify();
    return r;
  }

  /**
   * CA-2.3, CA-2.4, H9: la Arquitecta marca la compra de la elección hacia
   * adelante, con la vía. No crea compras de la 009 ni gastos de la 012.
   */
  async marcarCompra(
    u: UsuarioActual,
    id: string,
    p: Compra,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const obra = await this.acceso.seleccion(u, id);
    return this.prisma.$transaction(async (tx) => {
      exigirObraParaCompra(await bloquearObraCompartida(tx, obra.id));
      const s = await bloquearSeleccion(tx, id, p.version);
      if (s.estado !== 'ELEGIDA' || s.estadoCompra === null)
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Solo se marca la compra de una selección elegida',
        );
      const nuevo = exigir(
        transicionCompra(s.estadoCompra, p.estado, 'ARQ'),
        'marcar la compra',
      );
      const opcion = s.opciones.find((o) => o.id === s.opcionElegidaId);
      const v = viaDeCompra({
        delCatalogo: Boolean(opcion?.productoId),
        viaActual: s.viaCompra,
        via: p.via,
      });
      if (!v.ok)
        throw new ErrorNegocio(
          'VALIDACION',
          'via: obligatoria en una opción libre (ESTUDIO, CUENTA_CLIENTE o COMPRA_DIRECTA); CATALOGO en una del catálogo',
        );
      await tx.seleccion.update({
        where: { id },
        data: {
          estadoCompra: nuevo,
          viaCompra: v.via,
          compraActualizadaPor: u.id,
          compraActualizadaEn: this.reloj.ahora(),
          version: { increment: 1 },
        },
      });
      await registrarCambio(tx, {
        seleccionId: id,
        de: s.estado,
        a: s.estado,
        usuarioId: u.id,
        estadoCompra: nuevo,
      });
      await this.auditoria.registrar(
        {
          accion: 'TERMINACIONES_COMPRA_ACTUALIZADA',
          usuarioId: u.id,
          contexto,
          entidad: ENTIDAD,
          entidadId: id,
          obraId: obra.id,
          detalle: { de: s.estadoCompra, a: nuevo, via: v.via },
        },
        tx,
      );
      return this.publicar(u, id, tx);
    });
  }

  /**
   * La foto propia de la opción o una del producto ofrecido (CA-4.1); con el
   * alcance de la obra. Cualquier otra: 404.
   */
  async foto(
    u: UsuarioActual,
    opcionId: string,
    archivoId: string,
    miniatura: boolean,
  ) {
    const o = await this.prisma.opcionSeleccion.findUnique({
      where: { id: opcionId },
      select: {
        fotoArchivoId: true,
        productoId: true,
        seleccion: { select: { obraId: true } },
      },
    });
    if (rol(u) === null) throw new ErrorNegocio('SIN_PERMISO');
    if (!o) throw new ErrorNegocio('NO_ENCONTRADO');
    await this.acceso.obra(u, o.seleccion.obraId);
    const propia = o.fotoArchivoId === archivoId;
    const delProducto =
      !propia &&
      o.productoId !== null &&
      (await this.ventas.esFotoDeProducto(o.productoId, archivoId));
    if (!propia && !delProducto) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(archivoId, miniatura);
  }
}
