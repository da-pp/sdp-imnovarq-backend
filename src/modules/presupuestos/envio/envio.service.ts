import { Inject, Injectable, Logger } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { actor, type UsuarioActual } from '../../auth/sesion-actual.js';
import { exigirClienteVigente } from '../../clientes/vigente.js';
import { cargar, codigoDe, type PresupuestoCompleto } from '../carga.js';
import { calcular, validarPlan } from '../dominio/calculadora.js';
import { EVENTOS_PRESUPUESTO } from '../eventos.js';
import { cuotasDe } from '../vistas/arquitecta.js';
import { entradaCalculo } from '../carga.js';
import { Enlaces } from './enlace.js';

type Tx = Prisma.TransactionClient;
const DIA = 86_400_000;

/**
 * Antes de congelar la versión, otros módulos pueden validar y completar el
 * presupuesto dentro de la transacción (las cláusulas, T021).
 */
export type AntesDeEnviar = (tx: Tx, p: PresupuestoCompleto) => Promise<void>;

/** Envío (RF-12): congela la versión, genera el link y avisa al cliente. */
@Injectable()
export class EnvioService {
  private readonly logger = new Logger(EnvioService.name);
  readonly antesDeEnviar: AntesDeEnviar[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly outbox: Outbox<Tx>,
    private readonly enlaces: Enlaces,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Algo para cobrar y un plan que suma el total (CA-10.3). */
  private exigirCompleto(p: PresupuestoCompleto) {
    const t = calcular(entradaCalculo(p));
    const vacio =
      t.total === '0.00' ||
      (p.tipo === 'OBRA'
        ? !p.ambientes.some((a) => a.items.length)
        : !p.partidas.length);
    if (vacio) throw new ErrorNegocio('PRESUPUESTO_VACIO');
    const cuotas = cuotasDe(p, t.total);
    if (!cuotas.length)
      throw new ErrorNegocio('PLAN_NO_SUMA_TOTAL', undefined, {
        suma: '0.00',
        total: t.total,
      });
    const [error] = validarPlan(cuotas, t.total);
    if (error) {
      const { codigo, ...extras } = error;
      throw new ErrorNegocio(
        codigo === 'CUOTAS_NO_CORRELATIVAS' ? 'VALIDACION' : codigo,
        undefined,
        extras,
      );
    }
  }

  /**
   * T041: una sola aceptación por número. Si el cliente aceptó la versión
   * anterior después de que se creó esta, esta ya no se envía. La
   * regeneración (CA-19.2) nace después de la aceptación y sí se envía. La
   * fila anterior se bloquea: aceptar la bloquea también, así que aceptar y
   * enviar no se cruzan.
   */
  private async exigirAnteriorSinAceptar(
    tx: Prisma.TransactionClient,
    id: string,
  ) {
    const [anterior] = await tx.$queryRaw<
      { estado: string; aceptada_en: Date | null; creada_en: Date }[]
    >`
      SELECT a.estado::text,
             (SELECT min(ac.created_at) FROM aceptaciones ac WHERE ac.presupuesto_id = a.id) AS aceptada_en,
             p.created_at AS creada_en
      FROM presupuestos p JOIN presupuestos a ON a.id = p.version_anterior_id
      WHERE p.id = ${id}::uuid
      FOR UPDATE OF a`;
    if (
      anterior?.estado === 'ACEPTADO' &&
      anterior.aceptada_en &&
      anterior.aceptada_en > anterior.creada_en
    )
      throw new ErrorNegocio('VERSION_ANTERIOR_ACEPTADA');
  }

  async enviar(id: string, u: UsuarioActual) {
    const ahora = this.reloj.ahora();
    const r = await this.prisma.$transaction(async (tx) => {
      const [fila] = await tx.$queryRaw<
        { estado: string; cliente_id: string }[]
      >`
        SELECT estado::text, cliente_id FROM presupuestos
        WHERE id = ${id}::uuid FOR UPDATE`;
      if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
      if (fila.estado !== 'BORRADOR')
        throw new ErrorNegocio('TRANSICION_INVALIDA');
      await exigirClienteVigente(tx, fila.cliente_id);
      await this.exigirAnteriorSinAceptar(tx, id);
      const p = await cargar(tx, id);
      this.exigirCompleto(p);
      for (const paso of this.antesDeEnviar) await paso(tx, p);

      const enlace = this.enlaces.nuevo();
      const venceEn = new Date(ahora.getTime() + p.vigenciaDias * DIA);
      await tx.presupuesto.update({
        where: { id },
        data: {
          estado: 'ENVIADO',
          enviadoEn: ahora,
          venceEn,
          tokenHash: enlace.tokenHash,
          tokenCifrado: enlace.tokenCifrado,
        },
      });
      // Cada partida vence con su versión (RF-19).
      await tx.partida.updateMany({
        where: { presupuestoId: id },
        data: { venceEn },
      });
      await this.auditoria.registrar(
        {
          accion: 'PRESUPUESTO_ENVIADO',
          usuarioId: actor(u),
          entidad: 'presupuesto',
          entidadId: id,
          detalle: { codigo: codigoDe(p) },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_PRESUPUESTO.enviado,
        key: id,
        payload: { presupuestoId: id, version: p.version, usuarioId: actor(u) },
      });
      const cliente = await tx.cliente.findUniqueOrThrow({
        where: { id: p.clienteId },
        select: { email: true, nombre: true },
      });
      return { p, enlace, venceEn, cliente };
    });
    this.outbox.notify();

    const { p, enlace, venceEn, cliente } = r;
    let emailEnviado = false;
    if (cliente.email) {
      try {
        await this.notificador.enviar({
          tipo: 'PRESUPUESTO_ENVIADO',
          para: cliente.email,
          datos: {
            presupuestoId: p.id,
            link: enlace.link,
            codigo: codigoDe(p),
            venceEn: venceEn.toISOString(),
            nombre: cliente.nombre,
          },
        });
        emailEnviado = true;
      } catch (e) {
        // El envío ya quedó hecho: la Arquitecta puede copiar el link.
        this.logger.error(
          `No se pudo mandar el email del presupuesto ${p.id}`,
          e,
        );
      }
    }
    return {
      estado: 'ENVIADO' as const,
      link: enlace.link,
      venceEn,
      emailEnviado,
    };
  }
}
