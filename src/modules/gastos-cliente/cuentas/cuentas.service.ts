import { Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Moneda } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  AccesoGastosCliente,
  exigirArquitecta,
  exigirEstudio,
  rol,
} from '../acceso.js';
import type { ConfiguracionCuenta } from '../esquemas.js';
import { ParametrosGastosCliente } from '../parametros.js';
import {
  bloquearCuenta,
  bloquearObraCompartida,
  exigirObraConMovimiento,
  resumenEnTx,
} from '../transiciones.js';
import {
  cuentaDeListaVista,
  cuentaVista,
  type Globales,
  INCLUDE_GASTO,
  INCLUDE_LISTA,
  INCLUDE_SALDO,
  INCLUDE_SOLICITUD,
  INCLUDE_VISTA,
  monto,
  puedo,
  vistaObra,
} from '../vistas.js';

type Cambio = { de: string | null; a: string | null };
type Detalle = Partial<
  Record<'modalidad' | 'umbral' | 'minimoReposicion', Cambio>
>;

const POR_ALTA = [{ createdAt: 'asc' }, { id: 'asc' }] as const;

const esUnicoRepetido = (e: unknown) =>
  (e as { code?: string }).code === 'P2002';

/**
 * Cuentas del cliente (RF-1, CA-4.1; plan §6.1): configurar por obra y
 * moneda con historial y auditoría, la vista por obra y la lista del estudio.
 */
@Injectable()
export class CuentasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoGastosCliente,
    private readonly auditoria: AuditoriaService,
    private readonly parametros: ParametrosGastosCliente,
  ) {}

  private get globales(): Globales {
    return {
      umbralPorDefecto: (m) => this.parametros.umbralPorDefecto(m),
      reposicionPct: this.parametros.reposicionPct,
    };
  }

  /**
   * CA-1.1, CA-1.2, H6, H11. Crea la cuenta (`creada`) o la actualiza con la
   * versión vigente. Cambiar la modalidad exige saldo cero y ningún comprobante
   * por validar (409 SALDO_NO_CERO, T019); el umbral y el mínimo se ajustan
   * siempre y aplican hacia adelante (§11). Toda diferencia va al historial y
   * a la auditoría.
   */
  async configurar(
    u: UsuarioActual,
    obraId: string,
    moneda: Moneda,
    c: ConfiguracionCuenta,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    await this.acceso.obraConCuentas(u, obraId);
    const pedido = {
      modalidad: c.modalidad as string,
      umbral: c.umbral === null ? null : monto(c.umbral),
      minimoReposicion:
        c.minimoReposicion === null ? null : monto(c.minimoReposicion),
    };
    try {
      return await this.prisma.$transaction(async (tx) => {
        exigirObraConMovimiento(await bloquearObraCompartida(tx, obraId));
        const existente = await tx.cuentaCliente.findUnique({
          where: { obraId_moneda: { obraId, moneda } },
          select: { id: true },
        });
        let cuentaId: string;
        let detalle: Detalle;
        if (!existente) {
          const nueva = await tx.cuentaCliente.create({
            data: {
              obraId,
              moneda,
              modalidad: c.modalidad,
              umbral: pedido.umbral,
              minimoReposicion: pedido.minimoReposicion,
              creadaPor: u.id,
            },
            select: { id: true },
          });
          cuentaId = nueva.id;
          detalle = { modalidad: { de: null, a: pedido.modalidad } };
          if (pedido.umbral !== null)
            detalle.umbral = { de: null, a: pedido.umbral };
          if (pedido.minimoReposicion !== null)
            detalle.minimoReposicion = { de: null, a: pedido.minimoReposicion };
        } else {
          if (c.version === undefined)
            throw new ErrorNegocio(
              'VALIDACION',
              'version: obligatoria para actualizar la cuenta',
            );
          const actual = await bloquearCuenta(tx, existente.id, c.version);
          cuentaId = actual.id;
          const antes = {
            modalidad: actual.modalidad as string,
            umbral: actual.umbral === null ? null : monto(actual.umbral),
            minimoReposicion:
              actual.minimoReposicion === null
                ? null
                : monto(actual.minimoReposicion),
          };
          detalle = {};
          for (const k of ['modalidad', 'umbral', 'minimoReposicion'] as const)
            if (antes[k] !== pedido[k])
              detalle[k] = { de: antes[k], a: pedido[k] };
          if (detalle.modalidad) {
            const r = await resumenEnTx(
              tx,
              actual.id,
              this.parametros.reposicionPct,
            );
            // T019 (R2): un comprobante por validar movería el saldo después.
            if (r.sentido !== 'CERO' || r.porValidar > 0)
              throw new ErrorNegocio(
                'SALDO_NO_CERO',
                r.sentido === 'CERO'
                  ? 'Hay comprobantes por validar: validalos o rechazalos antes de cambiar la modalidad'
                  : undefined,
                {
                  detalle: { saldo: r.saldo, moneda, porValidar: r.porValidar },
                },
              );
          }
          if (Object.keys(detalle).length > 0)
            await tx.cuentaCliente.update({
              where: { id: actual.id },
              data: {
                modalidad: c.modalidad,
                umbral: pedido.umbral,
                minimoReposicion: pedido.minimoReposicion,
                version: { increment: 1 },
              },
            });
        }
        if (Object.keys(detalle).length > 0) {
          await tx.cambioCuentaCliente.create({
            data: { cuentaId, detalle, usuarioId: u.id },
          });
          await this.auditoria.registrar(
            {
              accion: 'GASTOS_CLIENTE_CUENTA_CONFIGURADA',
              usuarioId: u.id,
              contexto,
              entidad: 'cuenta-cliente',
              entidadId: cuentaId,
              obraId,
              detalle: { moneda, creada: !existente, ...detalle },
            },
            tx,
          );
        }
        const cuenta = await tx.cuentaCliente.findUniqueOrThrow({
          where: { id: cuentaId },
          include: INCLUDE_SALDO,
        });
        return {
          creada: !existente,
          cuenta: cuentaVista(cuenta, this.globales),
        };
      });
    } catch (e) {
      // Dos altas simultáneas de la misma moneda: la segunda choca con el UNIQUE.
      if (esUnicoRepetido(e)) throw new ErrorNegocio('CUENTA_MODIFICADA');
      throw e;
    }
  }

  /** CA-4.1: cuentas de la obra con todo lo que mueve el saldo; ajena, 404. */
  async vista(u: UsuarioActual, obraId: string) {
    const obra = await this.acceso.obraConCuentas(u, obraId);
    const deLaObra = { cuenta: { obraId } };
    const [cuentas, solicitudes, gastos, movimientos] = await Promise.all([
      this.prisma.cuentaCliente.findMany({
        where: { obraId },
        include: INCLUDE_VISTA,
        orderBy: { moneda: 'asc' },
      }),
      this.prisma.solicitudGastoCliente.findMany({
        where: deLaObra,
        include: INCLUDE_SOLICITUD,
        orderBy: [...POR_ALTA],
      }),
      this.prisma.gastoCliente.findMany({
        where: deLaObra,
        include: INCLUDE_GASTO,
        orderBy: [...POR_ALTA],
      }),
      this.prisma.movimientoCuentaCliente.findMany({
        where: deLaObra,
        orderBy: [...POR_ALTA],
      }),
    ]);
    const decide =
      rol(u) === 'CLI' && (await this.acceso.puedeDecidir(u, obra.clienteId));
    return vistaObra({
      obra,
      cuentas,
      solicitudes,
      gastos,
      movimientos,
      globales: this.globales,
      puedo: puedo(u, obra, { hayCuentas: cuentas.length > 0, decide }),
    });
  }

  /** Lista del estudio (plan §6.1): Arquitecta y Administración. */
  async lista(u: UsuarioActual) {
    exigirEstudio(u);
    const cuentas = await this.prisma.cuentaCliente.findMany({
      include: INCLUDE_LISTA,
      orderBy: [
        { obra: { nombre: 'asc' } },
        { obraId: 'asc' },
        { moneda: 'asc' },
      ],
    });
    return cuentas.map((c) =>
      cuentaDeListaVista(c, this.parametros.reposicionPct),
    );
  }
}
