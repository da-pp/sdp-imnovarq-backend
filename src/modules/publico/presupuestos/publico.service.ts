import { Inject, Injectable, Logger } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
  type TipoMensaje,
} from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  cargar,
  codigoDe,
  type PresupuestoCompleto,
} from '../../presupuestos/carga.js';
import { DocumentoService } from '../../presupuestos/envio/documento.service.js';
import { Enlaces, hashDeToken } from '../../presupuestos/envio/enlace.js';
import { EVENTOS_PRESUPUESTO } from '../../presupuestos/eventos.js';
import { VigenciaService } from '../../presupuestos/jobs/vigencia.service.js';
import { planosDe } from '../../presupuestos/partidas/planos.js';
import { vistaCliente } from '../../presupuestos/vistas/cliente.js';

type Tx = Prisma.TransactionClient;

/** Estados en los que el cliente todavía puede responder. */
export const ABIERTOS = ['ENVIADO', 'VISTO'];

/** El link público del presupuesto (RF-13, RF-14, RF-16). */
@Injectable()
export class PublicoService {
  private readonly logger = new Logger(PublicoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly enlaces: Enlaces,
    private readonly documentos: DocumentoService,
    private readonly vigencia: VigenciaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** El presupuesto del token; uno que no existe es 404 sin pistas. */
  async porToken(token: string): Promise<PresupuestoCompleto> {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token))
      throw new ErrorNegocio('NO_ENCONTRADO');
    const p = await this.prisma.presupuesto.findUnique({
      where: { tokenHash: hashDeToken(token) },
      select: { id: true },
    });
    if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
    // El reloj manda: pasada la vigencia, abrir o actuar por el link lo vence.
    await this.vigencia.vencerSiCorresponde(p.id);
    return cargar(this.prisma, p.id);
  }

  /** La versión enviada más nueva del mismo número, si la hay (CA-16.3). */
  async versionMasNueva(p: { numero: string; version: number }) {
    const nueva = await this.prisma.presupuesto.findFirst({
      where: {
        numero: p.numero,
        version: { gt: p.version },
        estado: { not: 'BORRADOR' },
      },
      orderBy: { version: 'desc' },
    });
    return nueva
      ? {
          codigo: codigoDe(nueva),
          link: this.enlaces.deCifrado(nueva.tokenCifrado),
        }
      : null;
  }

  /** CA-13.1, CA-14.1: vista Cliente; registra la apertura y la primera pasa a Visto. */
  async ver(token: string, ip: string | null) {
    const p0 = await this.porToken(token);
    await this.prisma.$transaction(async (tx) => {
      await tx.apertura.create({
        data: {
          presupuestoId: p0.id,
          ip: ip ?? 'desconocida',
          createdAt: this.reloj.ahora(),
        },
      });
      const { count } = await tx.presupuesto.updateMany({
        where: { id: p0.id, estado: 'ENVIADO' },
        data: { estado: 'VISTO' },
      });
      if (count)
        await this.outbox.add(tx, {
          topic: EVENTOS_PRESUPUESTO.visto,
          key: p0.id,
          payload: { presupuestoId: p0.id, version: p0.version },
        });
    });
    this.outbox.notify();
    const p = await cargar(this.prisma, p0.id);
    const ficha = await this.prisma.cliente.findUniqueOrThrow({
      where: { id: p.clienteId },
      select: { usuarioId: true },
    });
    const masNueva = await this.versionMasNueva(p);
    const { id: _, ...vista } = vistaCliente(p, {
      ahora: this.reloj.ahora(),
      planos: await planosDe(this.prisma, p.partidas),
    });
    const abierto = ABIERTOS.includes(p.estado) && !masNueva;
    return {
      ...vista,
      requiereSesion: ficha.usuarioId != null,
      versionMasNueva: masNueva,
      acciones: {
        puedeAceptar: abierto,
        puedePedirCambios: abierto,
        puedePedirActualizacion: p.estado === 'VENCIDO' && !masNueva,
        // CA-19.1: encargo aceptado en parte con partidas pendientes vigentes.
        puedeAceptarPendientes:
          p.estado === 'ACEPTADO' &&
          !masNueva &&
          p.partidas.some(
            (x) =>
              x.estado === 'PENDIENTE' &&
              x.venceEn != null &&
              x.venceEn > this.reloj.ahora(),
          ),
      },
    };
  }

  /**
   * D-024: una ficha sin cuenta responde desde el link; con cuenta, con la
   * sesión del cliente o de un contacto activo con permiso Completo.
   */
  async exigirIdentidad(
    tx: Tx,
    clienteId: string,
    u: UsuarioActual | undefined,
  ): Promise<{ usuarioId: string | null; conCuenta: boolean }> {
    const ficha = await tx.cliente.findUniqueOrThrow({
      where: { id: clienteId },
      select: { usuarioId: true },
    });
    if (!ficha.usuarioId) return { usuarioId: null, conCuenta: false };
    if (!u) throw new ErrorNegocio('SESION_REQUERIDA');
    if (u.soporte) throw new ErrorNegocio('PERMISO_INSUFICIENTE');
    if (u.id === ficha.usuarioId) return { usuarioId: u.id, conCuenta: true };
    const contacto = await tx.contactoAdicional.findFirst({
      where: {
        usuarioId: u.id,
        clienteId,
        estado: 'ACTIVO',
        permiso: 'COMPLETO',
      },
    });
    if (!contacto) throw new ErrorNegocio('PERMISO_INSUFICIENTE');
    return { usuarioId: u.id, conCuenta: true };
  }

  /** Estado que permite responder: abierto, vigente y sin una versión más nueva. */
  async exigirAbierto(tx: Tx, id: string) {
    const [fila] = await tx.$queryRaw<
      {
        estado: string;
        numero: string;
        version: number;
        vence_en: Date | null;
      }[]
    >`SELECT estado::text, numero, version, vence_en FROM presupuestos
      WHERE id = ${id}::uuid FOR UPDATE`;
    if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
    if (fila.estado === 'ANULADO')
      throw new ErrorNegocio('PRESUPUESTO_ANULADO');
    if (
      fila.estado === 'VENCIDO' ||
      (ABIERTOS.includes(fila.estado) &&
        fila.vence_en &&
        fila.vence_en <= this.reloj.ahora())
    )
      throw new ErrorNegocio('PRESUPUESTO_VENCIDO');
    if (await this.versionMasNueva(fila))
      throw new ErrorNegocio('VERSION_REEMPLAZADA');
    if (!ABIERTOS.includes(fila.estado))
      throw new ErrorNegocio('TRANSICION_INVALIDA');
  }

  /** CA-16.1, CA-16.2: pasa a Cambios solicitados y avisa con el comentario. */
  async pedirCambios(token: string, comentario: string, u?: UsuarioActual) {
    const p = await this.porToken(token);
    await this.prisma.$transaction(async (tx) => {
      const quien = await this.exigirIdentidad(tx, p.clienteId, u);
      await this.exigirAbierto(tx, p.id);
      await tx.presupuesto.update({
        where: { id: p.id },
        data: { estado: 'CAMBIOS_SOLICITADOS' },
      });
      await tx.solicitudCambios.create({
        data: {
          presupuestoId: p.id,
          version: p.version,
          comentario,
          usuarioId: quien.usuarioId,
        },
      });
      await this.outbox.add(tx, {
        topic: EVENTOS_PRESUPUESTO.cambiosSolicitados,
        key: p.id,
        payload: { presupuestoId: p.id, version: p.version },
      });
    });
    this.outbox.notify();
    await this.avisarArquitecta('PRESUPUESTO_CAMBIOS_SOLICITADOS', p, {
      comentario,
    });
    return { estado: 'CAMBIOS_SOLICITADOS' as const };
  }

  /** CA-17.2: desde un link vencido, el cliente pide una versión actualizada. */
  async pedirActualizacion(token: string) {
    const p = await this.porToken(token);
    if (p.estado !== 'VENCIDO' || (await this.versionMasNueva(p)))
      throw new ErrorNegocio('TRANSICION_INVALIDA');
    await this.avisarArquitecta('PRESUPUESTO_PEDIDO_ACTUALIZACION', p);
    return { estado: p.estado };
  }

  /** CA-14.4: el PDF archivado de la versión. */
  async pdf(token: string) {
    const p = await this.porToken(token);
    if (p.estado === 'ANULADO') throw new ErrorNegocio('PRESUPUESTO_ANULADO');
    return this.documentos.descargar(p.id);
  }

  async avisarArquitecta(
    tipo: TipoMensaje,
    p: { id: string; numero: string; version: number },
    datos: Record<string, unknown> = {},
  ) {
    const a = await this.documentos.firma();
    if (!a) return;
    try {
      await this.notificador.enviar({
        tipo,
        para: a.email,
        datos: { presupuestoId: p.id, codigo: codigoDe(p), ...datos },
      });
    } catch (e) {
      this.logger.error(`No se pudo avisar ${tipo} del presupuesto ${p.id}`, e);
    }
  }
}
