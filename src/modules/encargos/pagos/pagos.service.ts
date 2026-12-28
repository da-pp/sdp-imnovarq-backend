import { Inject, Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  CUOTAS_PRESUPUESTO,
  type CuotasPresupuestoPort,
} from '../../cobros/puertos/cuotas-presupuesto.js';
import { aFecha } from '../../cronograma/dias.js';
import { dec, texto } from '../../presupuestos/dominio/decimal.js';
import {
  AccesoEncargos,
  esUuid,
  exigirAdministracion,
  rol,
} from '../acceso.js';
import { exigirComprobantePago } from '../archivos/registro.js';
import { transicionPagoProveedor } from '../dominio/estados.js';
import { pagado } from '../dominio/margen.js';
import type { AnulacionPago, NuevoPagoProveedor } from '../esquemas.js';
import { diaEnArgentina } from '../fechas.js';
import { bloquearPago } from '../transiciones.js';

type FilaPago = {
  id: string;
  encargoId: string;
  monto: { toString(): string };
  moneda: 'ARS' | 'USD';
  fecha: Date;
  medio: 'TRANSFERENCIA' | 'EFECTIVO';
  comprobanteArchivoId: string;
  notas: string | null;
  estado: 'REGISTRADO' | 'ANULADO';
  motivoAnulacion: string | null;
  anuladoEn: Date | null;
  version: number;
};

const monto = (v: { toString(): string }) => texto(dec(v.toString()));

/** Pago al proveedor (plan §6.5), igual que en la vista del encargo. */
export const pagoVista = (p: FilaPago) => ({
  id: p.id,
  monto: monto(p.monto),
  moneda: p.moneda,
  fecha: p.fecha.toISOString().slice(0, 10),
  medio: p.medio,
  notas: p.notas,
  estado: p.estado,
  motivoAnulacion: p.motivoAnulacion,
  anuladoEn: p.anuladoEn,
  version: p.version,
});

/**
 * Pagos al proveedor (RF-5, H9, N-071): solo Administración los registra,
 * con comprobante obligatorio, moneda libre y fecha no futura, en cualquier
 * estado de la obra; se anulan con motivo y no se borran. Lo cobrado sale del
 * puerto CUOTAS_PRESUPUESTO (cobros).
 */
@Injectable()
export class PagosProveedorEncargos {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoEncargos,
    private readonly auditoria: AuditoriaService,
    private readonly archivos: ArchivosService,
    @Inject(CUOTAS_PRESUPUESTO) private readonly cuotas: CuotasPresupuestoPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Cobrado al cliente y pagado vigente al proveedor, por moneda (CA-5.1). */
  private async resumen(encargoId: string) {
    const e = await this.prisma.encargo.findUniqueOrThrow({
      where: { id: encargoId },
      select: {
        presupuestoId: true,
        pagos: { select: { moneda: true, monto: true, estado: true } },
      },
    });
    const r = (await this.cuotas.resumen([e.presupuestoId])).get(
      e.presupuestoId,
    );
    return { cobrado: r?.cobrado ?? [], pagado: pagado(e.pagos) };
  }

  /** POST /encargos/:id/pagos-proveedor: alta idempotente con el id del cliente. */
  async registrar(
    u: UsuarioActual,
    encargoId: string,
    p: NuevoPagoProveedor,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    const { encargoId: id, obra } = await this.acceso.encargoConObra(
      u,
      encargoId,
    );
    if (p.fecha > diaEnArgentina(this.reloj.ahora()))
      throw new ErrorNegocio('VALIDACION', 'fecha: no puede ser futura');
    const conResumen = async (pago: FilaPago) => ({
      pago: pagoVista(pago),
      resumen: await this.resumen(id),
    });
    return altaIdempotente({
      id: p.id,
      buscar: (pagoId) =>
        this.prisma.pagoProveedor.findUnique({ where: { id: pagoId } }),
      igual: (g) =>
        mismoCuerpo(
          {
            encargoId: id,
            monto: texto(dec(p.monto)),
            moneda: p.moneda,
            fecha: p.fecha,
            medio: p.medio,
            comprobanteId: p.comprobanteId,
            notas: p.notas,
          },
          {
            encargoId: g.encargoId,
            monto: monto(g.monto),
            moneda: g.moneda,
            fecha: g.fecha.toISOString().slice(0, 10),
            medio: g.medio,
            comprobanteId: g.comprobanteArchivoId,
            notas: g.notas,
          },
        ),
      publicar: conResumen,
      crear: async () => {
        const pago = await this.prisma.$transaction(async (tx) => {
          const [e] = await tx.$queryRaw<{ proveedor_id: string | null }[]>`
            SELECT proveedor_id FROM encargos WHERE id = ${id}::uuid FOR SHARE`;
          if (!e) throw new ErrorNegocio('NO_ENCONTRADO');
          if (!e.proveedor_id) throw new ErrorNegocio('ENCARGO_SIN_PROVEEDOR');
          await exigirComprobantePago(tx, id, p.comprobanteId, u);
          const fila = await tx.pagoProveedor.create({
            data: {
              id: p.id,
              encargoId: id,
              monto: texto(dec(p.monto)),
              moneda: p.moneda,
              fecha: aFecha(p.fecha),
              medio: p.medio,
              comprobanteArchivoId: p.comprobanteId,
              notas: p.notas ?? null,
              registradoPor: u.id,
            },
          });
          await this.auditoria.registrar(
            {
              accion: 'ENCARGO_PAGO_PROVEEDOR',
              usuarioId: u.id,
              contexto,
              entidad: 'pago-proveedor',
              entidadId: fila.id,
              obraId: obra.id,
              detalle: {
                encargoId: id,
                monto: monto(fila.monto),
                moneda: fila.moneda,
                fecha: p.fecha,
                medio: fila.medio,
              },
            },
            tx,
          );
          return fila;
        });
        return conResumen(pago);
      },
    });
  }

  /** El pago con el alcance de la obra de su encargo; ajeno o inexistente, 404. */
  private async pago(u: UsuarioActual, pagoId: string) {
    const p = esUuid(pagoId)
      ? await this.prisma.pagoProveedor.findUnique({ where: { id: pagoId } })
      : null;
    if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
    const { obra } = await this.acceso.encargoConObra(u, p.encargoId);
    return { p, obra };
  }

  /** POST /pagos-proveedor/:id/anular: REGISTRADO → ANULADO con motivo (H9). */
  async anular(
    u: UsuarioActual,
    pagoId: string,
    c: AnulacionPago,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    const { obra } = await this.pago(u, pagoId);
    const fila = await this.prisma.$transaction(async (tx) => {
      const p = await bloquearPago(tx, pagoId, c.version);
      const t = transicionPagoProveedor(p.estado, 'ANULAR', 'ADM');
      if (!t.ok) throw new ErrorNegocio(t.error);
      const anulado = await tx.pagoProveedor.update({
        where: { id: pagoId },
        data: {
          estado: t.a,
          anuladoPor: u.id,
          anuladoEn: this.reloj.ahora(),
          motivoAnulacion: c.motivo,
          version: { increment: 1 },
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'ENCARGO_PAGO_PROVEEDOR_ANULADO',
          usuarioId: u.id,
          contexto,
          entidad: 'pago-proveedor',
          entidadId: pagoId,
          obraId: obra.id,
          detalle: { encargoId: p.encargoId, motivo: c.motivo },
        },
        tx,
      );
      return anulado;
    });
    return pagoVista(fila);
  }

  /** GET /pagos-proveedor/:id/comprobante: solo la Arquitecta y Administración; el resto, 404. */
  async comprobante(u: UsuarioActual, pagoId: string) {
    const r = rol(u);
    if (r !== 'ARQ' && r !== 'ADM') throw new ErrorNegocio('NO_ENCONTRADO');
    const { p } = await this.pago(u, pagoId);
    return this.archivos.abrir(p.comprobanteArchivoId);
  }
}
