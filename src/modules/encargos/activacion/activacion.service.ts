import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import {
  CUOTAS_PRESUPUESTO,
  type CuotasPresupuestoPort,
} from '../../cobros/puertos/cuotas-presupuesto.js';
import { aDiaONull, aFecha } from '../../cronograma/dias.js';
import { EVENTOS_OBRAS, type EventoObra } from '../../obras/eventos.js';
import { fechaEstimada } from '../dominio/plazo.js';
import { diaEnArgentina } from '../fechas.js';
import {
  claveObraEncargos,
  EVENTOS_ENCARGOS,
  type EventoEncargo,
} from '../eventos.js';
import { registrarCambio } from '../transiciones.js';

type Tx = Prisma.TransactionClient;

/** `cobros.adicional-validado` de la 004 (sena.ts). */
type AdicionalValidado = {
  presupuestoId: string;
  obraId: string;
  cuotaId: string;
};

const COBROS_ADICIONAL_VALIDADO = 'cobros.adicional-validado';

/** Plazo del presupuesto (H3): `dias_entrega` (relativo) o `fecha_entrega` (fijo). */
function plazoDe(variables: unknown) {
  const v = (variables ?? {}) as Record<string, unknown>;
  const fecha =
    typeof v.fecha_entrega === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(v.fecha_entrega)
      ? v.fecha_entrega
      : null;
  const dias = Number(v.dias_entrega);
  // Nunca los dos (el PATCH lo impide); si pasara, manda la fecha fija.
  return {
    plazoFecha: fecha,
    plazoDias:
      fecha === null && Number.isInteger(dias) && dias >= 1 && dias <= 3650
        ? dias
        : null,
  };
}

/**
 * Activación del encargo (regla 1, H1, H13, plan §6.4): consumidor `encargos`
 * de `obra.creada` (principal) y `cobros.adicional-validado` (adicional). En
 * una transacción e idempotente por `presupuesto_id` (UNIQUE, más un lock
 * consultivo para los reintentos en paralelo). Comparte la clave `obra-<id>`
 * con los demás `obra.*`: nunca lanza errores (N-031); lo que no aplica, o
 * un fallo inesperado, queda en el log y el mensaje se da por consumido; la
 * reconciliación periódica (T019, R1) vuelve a intentar los que no nacieron.
 * Con la obra Cancelada no se activa (R6); un plazo fijo ya pasado al
 * activarse deja la fecha a confirmar.
 */
@Injectable()
export class ActivacionEncargos {
  private readonly log = new Logger(ActivacionEncargos.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    @Inject(CUOTAS_PRESUPUESTO) private readonly cuotas: CuotasPresupuestoPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Despierta al outbox después de activar fuera de un consumidor. */
  notificar(): void {
    this.outbox.notify();
  }

  @OnOutboxMessage(EVENTOS_OBRAS.creada, { consumer: 'encargos' })
  async alCrearObra({ obraId, presupuestoId }: EventoObra): Promise<void> {
    await this.seguro(presupuestoId, () =>
      this.activar(presupuestoId, obraId, false),
    );
  }

  @OnOutboxMessage(COBROS_ADICIONAL_VALIDADO, { consumer: 'encargos' })
  async alValidarAdicional({
    presupuestoId,
    obraId,
  }: AdicionalValidado): Promise<void> {
    await this.seguro(presupuestoId, () =>
      this.activar(presupuestoId, obraId, true),
    );
  }

  private async seguro(presupuestoId: string, f: () => Promise<boolean>) {
    try {
      if (await f()) this.outbox.notify();
    } catch (e) {
      this.log.error(
        `No se pudo activar el encargo del presupuesto ${presupuestoId}`,
        e instanceof Error ? e.stack : String(e),
      );
    }
  }

  /** true si creó el encargo. */
  async activar(
    presupuestoId: string,
    obraId: string,
    esAdicional: boolean,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const p = await tx.presupuesto.findUnique({
        where: { id: presupuestoId },
        select: {
          tipo: true,
          clienteId: true,
          moneda: true,
          objeto: true,
          proveedorId: true,
          variables: true,
        },
      });
      if (!p || p.tipo !== 'ENCARGO') return false;
      const obra = await tx.obra.findUnique({
        where: { id: obraId },
        select: { id: true, clienteId: true, estado: true },
      });
      if (!obra || obra.clienteId !== p.clienteId) {
        // H13: el adicional con una obra inexistente o de otro cliente.
        this.log.warn(
          `Encargo del presupuesto ${presupuestoId} sin activar: la obra ${obraId} no existe o es de otro cliente`,
        );
        return false;
      }
      if (obra.estado === 'CANCELADA') {
        this.log.warn(
          `Encargo del presupuesto ${presupuestoId} sin activar: la obra ${obraId} está cancelada`,
        );
        return false;
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`encargo-${presupuestoId}`}))`;
      if (await tx.encargo.findUnique({ where: { presupuestoId } }))
        return false;
      const anticipo = await this.cuotas.anticipo(presupuestoId, tx);
      if (!anticipo) {
        this.log.warn(
          `Encargo del presupuesto ${presupuestoId} sin activar: el anticipo no está pago`,
        );
        return false;
      }
      const plazo = plazoDe(p.variables);
      const estimada = fechaEstimada(
        plazo,
        anticipo.fechaAcreditacion,
        diaEnArgentina(this.reloj.ahora()),
      );
      if (plazo.plazoFecha && !estimada)
        this.log.warn(
          `Encargo del presupuesto ${presupuestoId}: el plazo fijo ${plazo.plazoFecha} ya pasó, la entrega queda a confirmar`,
        );
      const e = await tx.encargo.create({
        data: {
          obraId,
          presupuestoId,
          esAdicional,
          proveedorId: p.proveedorId,
          moneda: p.moneda,
          titulo: p.objeto.slice(0, 300),
          plazoDias: plazo.plazoDias,
          plazoFecha: plazo.plazoFecha ? aFecha(plazo.plazoFecha) : null,
          fechaAnticipo: aFecha(anticipo.fechaAcreditacion),
          fechaEstimada: estimada ? aFecha(estimada) : null,
          fechaEntrega: estimada ? aFecha(estimada) : null,
        },
      });
      await registrarCambio(tx, e.id, {
        de: null,
        a: 'EN_FABRICACION',
        fechaNueva: e.fechaEntrega,
      });
      await this.auditoria.registrar(
        {
          accion: 'ENCARGO_ACTIVADO',
          usuarioId: null,
          entidad: 'encargo',
          entidadId: e.id,
          obraId,
          detalle: {
            presupuestoId,
            esAdicional,
            fechaAnticipo: anticipo.fechaAcreditacion,
            fechaEstimada: aDiaONull(e.fechaEstimada),
          },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_ENCARGOS.activado,
        key: claveObraEncargos(obraId),
        payload: {
          obraId,
          encargoId: e.id,
          usuarioId: null,
        } satisfies EventoEncargo,
      });
      return true;
    });
  }
}
