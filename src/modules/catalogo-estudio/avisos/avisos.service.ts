import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { nombreCliente } from '../../cobros/vistas.js';
import {
  EVENTOS_CATALOGO_ESTUDIO,
  type EventoPagoVenta,
  type EventoVentaCreada,
} from '../eventos.js';
import { monto } from '../vistas.js';

const PERSONA = { id: true, email: true, nombre: true } as const;

const TITULAR = {
  select: {
    nombre: true,
    apellido: true,
    razonSocial: true,
    email: true,
    usuario: { select: PERSONA },
  },
} as const;

type Titular = {
  nombre: string;
  email: string | null;
  usuario: { id: string; email: string | null; nombre: string } | null;
};

type Destino = { id: string | null; email: string; nombre: string };

/** La venta con su descripción, la obra y el titular. */
const VENTA = {
  total: true,
  lineas: {
    select: { descripcion: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  obra: { select: { id: true, nombre: true } },
  cliente: TITULAR,
} satisfies Prisma.VentaSelect;

/** Destinatario del titular de la ficha (H10): su usuario o, si no, el email de la ficha. */
const destinoTitular = (t: Titular): Destino | null => {
  const email = t.usuario?.email ?? t.email;
  return email
    ? {
        id: t.usuario?.id ?? null,
        email,
        nombre: t.usuario?.nombre ?? t.nombre,
      }
    : null;
};

const descripcionDe = (v: { lineas: { descripcion: string }[] }) =>
  v.lineas.map((l) => l.descripcion).join(', ');

/**
 * Avisos de las ventas del catálogo (plan 013 §6.8, H10): consumidor
 * `catalogo-estudio-avisos`, solo email hasta la 018 (regla 6). La venta para
 * pagar va al titular (aunque haya elegido él: es el aviso de cobro); los de
 * pago, a quien lo subió y al titular, sin repetir el email y sin avisarle a
 * quien revisó; los comprobantes, a Administración activa. Un registro que ya
 * no existe no se avisa (no traba el outbox).
 */
@Injectable()
export class AvisosCatalogoEstudio {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  /** CA-4.2: VENTA_PARA_PAGAR al titular, con la descripción y el total. */
  @OnOutboxMessage(EVENTOS_CATALOGO_ESTUDIO.ventaCreada, {
    consumer: 'catalogo-estudio-avisos',
  })
  async alCrearVenta({ ventaId }: EventoVentaCreada): Promise<void> {
    const v = await this.prisma.venta.findUnique({
      where: { id: ventaId },
      select: VENTA,
    });
    const para = v && destinoTitular(v.cliente);
    if (!v || !para) return;
    await this.notificador.enviar({
      tipo: 'VENTA_PARA_PAGAR',
      para: para.email,
      datos: {
        destinatario: para.nombre,
        ventaId,
        obra: v.obra.nombre,
        obraId: v.obra.id,
        descripcion: descripcionDe(v),
        total: monto(v.total),
      },
    });
  }

  /** El pago con su venta y quien lo subió. */
  private pago(id: string) {
    return this.prisma.pagoVenta.findUnique({
      where: { id },
      select: {
        monto: true,
        motivoRechazo: true,
        reciboNumero: true,
        revisadoPor: true,
        subidor: { select: PERSONA },
        venta: { select: { id: true, ...VENTA } },
      },
    });
  }

  /** H10: quien subió el pago y el titular, sin repetir el email ni avisarle a quien revisó. */
  private destinos(p: NonNullable<Awaited<ReturnType<typeof this.pago>>>) {
    const lista: Destino[] = [
      ...(p.subidor.email
        ? [
            {
              id: p.subidor.id as string | null,
              email: p.subidor.email,
              nombre: p.subidor.nombre,
            },
          ]
        : []),
      ...[destinoTitular(p.venta.cliente)].filter((d) => d !== null),
    ];
    const vistos = new Set<string>();
    return lista.filter((d) => {
      if (d.id !== null && d.id === p.revisadoPor) return false;
      if (vistos.has(d.email)) return false;
      vistos.add(d.email);
      return true;
    });
  }

  /** CA-4.2: COMPROBANTE_VENTA_SUBIDO a cada persona de Administración activa. */
  @OnOutboxMessage(EVENTOS_CATALOGO_ESTUDIO.comprobanteSubido, {
    consumer: 'catalogo-estudio-avisos',
  })
  async alSubirComprobante({ pagoId }: EventoPagoVenta): Promise<void> {
    const p = await this.pago(pagoId);
    if (!p) return;
    const admins = await this.prisma.usuario.findMany({
      where: { perfil: 'ADMINISTRACION', estado: 'ACTIVA' },
      select: { email: true, nombre: true },
    });
    for (const a of admins)
      await this.notificador.enviar({
        tipo: 'COMPROBANTE_VENTA_SUBIDO',
        para: a.email,
        datos: {
          destinatario: a.nombre,
          pagoId,
          ventaId: p.venta.id,
          cliente: nombreCliente(p.venta.cliente),
          obra: p.venta.obra.nombre,
          obraId: p.venta.obra.id,
          descripcion: descripcionDe(p.venta),
          total: monto(p.monto),
        },
      });
  }

  /** CA-4.2: COMPROBANTE_VENTA_RECHAZADO a quien lo subió y al titular, con el motivo. */
  @OnOutboxMessage(EVENTOS_CATALOGO_ESTUDIO.comprobanteRechazado, {
    consumer: 'catalogo-estudio-avisos',
  })
  async alRechazarComprobante({ pagoId }: EventoPagoVenta): Promise<void> {
    const p = await this.pago(pagoId);
    if (!p) return;
    for (const para of this.destinos(p))
      await this.notificador.enviar({
        tipo: 'COMPROBANTE_VENTA_RECHAZADO',
        para: para.email,
        datos: {
          destinatario: para.nombre,
          pagoId,
          ventaId: p.venta.id,
          obra: p.venta.obra.nombre,
          obraId: p.venta.obra.id,
          descripcion: descripcionDe(p.venta),
          total: monto(p.monto),
          motivo: p.motivoRechazo,
        },
      });
  }

  /** CA-4.2, H7: PAGO_VENTA_VALIDADO a quien lo subió y al titular, con el recibo. */
  @OnOutboxMessage(EVENTOS_CATALOGO_ESTUDIO.pagoValidado, {
    consumer: 'catalogo-estudio-avisos',
  })
  async alValidarPago({ pagoId }: EventoPagoVenta): Promise<void> {
    const p = await this.pago(pagoId);
    if (!p) return;
    for (const para of this.destinos(p))
      await this.notificador.enviar({
        tipo: 'PAGO_VENTA_VALIDADO',
        para: para.email,
        datos: {
          destinatario: para.nombre,
          pagoId,
          ventaId: p.venta.id,
          obra: p.venta.obra.nombre,
          obraId: p.venta.obra.id,
          descripcion: descripcionDe(p.venta),
          total: monto(p.monto),
          recibo: p.reciboNumero,
        },
      });
  }
}
