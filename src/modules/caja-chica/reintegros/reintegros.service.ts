import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { aDia, aFecha } from '../../cronograma/dias.js';
import { CERO, dec, sumar, texto } from '../../presupuestos/dominio/decimal.js';
import { exigirAdministracion, exigirFechaPasada, type Tx } from '../acceso.js';
import { exigirComprobante } from '../archivos/registro.js';
import { transicion } from '../dominio/estados.js';
import type { NuevoReintegro } from '../esquemas.js';
import {
  claveFondo,
  EVENTOS_CAJA_CHICA,
  type EventoReintegroRegistrado,
} from '../eventos.js';
import { bloquearFondo, bloquearGastos, exigir } from '../transiciones.js';
import {
  INCLUDE_MOVIMIENTOS,
  INCLUDE_REINTEGRO,
  type ReintegroConDetalle,
  reintegroVista,
  resumenDe,
} from '../vistas.js';

/**
 * Reintegros de caja chica (RF-4; plan §6.3): Administración repone al fondo
 * la suma exacta de gastos Aprobado (H6), con medio y comprobante, en
 * cualquier estado de la obra (CA-3.3). No se edita ni se borra (H9).
 */
@Injectable()
export class ReintegrosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** CA-4.1, CA-4.2. Idempotente por `id`. */
  async registrar(
    u: UsuarioActual,
    fondoId: string,
    r: NuevoReintegro,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    exigirFechaPasada(r.fecha, this.reloj);
    const fondo = await this.prisma.fondoCajaChica.findUnique({
      where: { id: fondoId },
      select: { id: true, obraId: true },
    });
    if (!fondo) throw new ErrorNegocio('NO_ENCONTRADO');
    const pedido = {
      fondoId,
      gastoIds: [...r.gastoIds].sort(),
      medio: r.medio,
      fecha: r.fecha,
      comprobanteId: r.comprobanteId,
    };
    const publicar = async (x: ReintegroConDetalle, tx: Tx = this.prisma) => ({
      reintegro: reintegroVista(x),
      resumen: resumenDe(
        await tx.fondoCajaChica.findUniqueOrThrow({
          where: { id: x.fondoId },
          include: INCLUDE_MOVIMIENTOS,
        }),
      ),
    });
    return altaIdempotente({
      id: r.id,
      buscar: (id) =>
        this.prisma.reintegroCajaChica.findUnique({
          where: { id },
          include: INCLUDE_REINTEGRO,
        }),
      igual: (x: ReintegroConDetalle) =>
        mismoCuerpo(pedido, {
          fondoId: x.fondoId,
          gastoIds: x.gastos.map((g) => g.id),
          medio: x.medio,
          fecha: aDia(x.fecha),
          comprobanteId: x.comprobanteArchivoId,
        }),
      publicar: (x) => publicar(x),
      crear: async () => {
        const resultado = await this.prisma.$transaction(async (tx) => {
          // 1. Fondo FOR UPDATE y después los gastos, ordenados por id.
          await bloquearFondo(tx, fondoId);
          const gastos = await bloquearGastos(tx, pedido.gastoIds);
          // 2. Del fondo (422) y Aprobado (409); con recibo por construcción.
          if (gastos.some((g) => g.fondoId !== fondoId))
            throw new ErrorNegocio('GASTOS_DE_OTRO_FONDO');
          for (const g of gastos)
            exigir(
              transicion(g.estado, 'REINTEGRAR', 'ADM'),
              'reintegrar el gasto',
            );
          // 3. Suma exacta (H6) y comprobante de la obra, sin usar.
          const monto = texto(
            gastos.reduce((s, g) => sumar(s, dec(g.monto.toString())), CERO),
          );
          await exigirComprobante(tx, fondo.obraId, r.comprobanteId);
          await tx.reintegroCajaChica.create({
            data: {
              id: r.id,
              fondoId,
              monto,
              medio: r.medio,
              fecha: aFecha(r.fecha),
              comprobanteArchivoId: r.comprobanteId,
              registradoPor: u.id,
            },
          });
          // 4. Los gastos pasan a Reintegrado con su reintegro.
          await tx.gastoCajaChica.updateMany({
            where: { id: { in: pedido.gastoIds }, estado: 'APROBADO' },
            data: {
              estado: 'REINTEGRADO',
              reintegroId: r.id,
              version: { increment: 1 },
            },
          });
          await this.auditoria.registrar(
            {
              accion: 'CAJA_CHICA_REINTEGRO_REGISTRADO',
              usuarioId: u.id,
              contexto,
              entidad: 'reintegro-caja-chica',
              entidadId: r.id,
              obraId: fondo.obraId,
              detalle: {
                fondoId,
                gastoIds: pedido.gastoIds,
                monto,
                medio: r.medio,
                fecha: r.fecha,
                comprobanteId: r.comprobanteId,
              },
            },
            tx,
          );
          await this.outbox.add(tx, {
            topic: EVENTOS_CAJA_CHICA.reintegroRegistrado,
            key: claveFondo(fondoId),
            payload: { reintegroId: r.id } satisfies EventoReintegroRegistrado,
          });
          return publicar(
            await tx.reintegroCajaChica.findUniqueOrThrow({
              where: { id: r.id },
              include: INCLUDE_REINTEGRO,
            }),
            tx,
          );
        });
        this.outbox.notify();
        return resultado;
      },
    });
  }
}
