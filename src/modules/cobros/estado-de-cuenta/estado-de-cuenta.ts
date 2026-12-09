import {
  Body,
  Controller,
  Get,
  Injectable,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { Moneda } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { Requiere } from '../../permisos/requiere.js';
import { AccesoCobros } from '../acceso.js';
import * as respuestas from '../respuestas.js';
import {
  CAMPOS_NOMBRE_CLIENTE,
  vistaComprobante,
  vistaCuota,
  vistaPago,
  vistaRecibo,
  vistaClienteEnLista,
} from '../vistas.js';

const esCliente = (u: UsuarioActual) =>
  u.perfil === 'CLIENTE' || u.perfil === 'CONTACTO';

const centavos = (d: { mul(n: number): { toFixed(n: number): string } }) =>
  BigInt(d.mul(100).toFixed(0));
const pesos = (n: bigint) => `${n / 100n}.${String(n % 100n).padStart(2, '0')}`;

/** RF-10 y RF-11: el plan completo del cliente, con saldos por moneda sin conversión. */
@Injectable()
export class EstadoDeCuentaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoCobros,
  ) {}

  /**
   * CA-11.1: de qué clientes ve la cuenta quien entra al portal: el titular,
   * el suyo; un contacto, cada cliente que lo sumó (puede ser más de uno).
   * El estudio no tiene clientes propios: elige desde la lista de clientes.
   */
  async clientes(u: UsuarioActual) {
    if (!esCliente(u)) return [];
    const ids = await this.acceso.propias(u);
    const fichas = await this.prisma.cliente.findMany({
      where: { id: { in: ids } },
      select: CAMPOS_NOMBRE_CLIENTE,
    });
    return fichas
      .map(vistaClienteEnLista)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }

  /** El cliente, su única ficha si no la nombra; el estudio, la que pida. */
  private async ficha(u: UsuarioActual, clienteId?: string) {
    if (!esCliente(u)) {
      if (!clienteId) throw new ErrorNegocio('VALIDACION', 'Falta clienteId');
      return clienteId;
    }
    const propias = await this.acceso.propias(u);
    if (clienteId) {
      if (!propias.includes(clienteId)) throw new ErrorNegocio('NO_ENCONTRADO');
      return clienteId;
    }
    if (propias.length !== 1)
      throw new ErrorNegocio('VALIDACION', 'Elegí de qué cliente (clienteId)');
    return propias[0];
  }

  async ver(u: UsuarioActual, pedido?: string) {
    const clienteId = await this.ficha(u, pedido);
    const presupuestos = await this.prisma.presupuesto.findMany({
      where: { clienteId, cuotasCobro: { some: {} } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        numero: true,
        version: true,
        objeto: true,
        moneda: true,
        obraId: true,
        cuotasCobro: {
          orderBy: { numero: 'asc' },
          include: {
            comprobantes: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
            // Un pago por cuota (único en la base).
            pagos: {
              take: 1,
              include: {
                recibos: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
              },
            },
          },
        },
      },
    });
    // T036: lo que el estudio le devolvió al cancelarse una obra.
    const devoluciones = await this.prisma.devolucion.findMany({
      where: { liquidacion: { obra: { clienteId } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: { liquidacion: { select: { obraId: true } } },
    });
    const saldos = new Map<string, { total: bigint; pagado: bigint }>();
    for (const p of presupuestos)
      for (const c of p.cuotasCobro) {
        // Las anuladas (obra cancelada, N-017) no se deben.
        if (c.estado === 'ANULADA') continue;
        const s = saldos.get(c.moneda) ?? { total: 0n, pagado: 0n };
        s.total += centavos(c.monto);
        if (c.estado === 'PAGADA') s.pagado += centavos(c.monto);
        saldos.set(c.moneda, s);
      }
    return {
      clienteId,
      devoluciones: devoluciones.map((d) => ({
        id: d.id,
        obraId: d.liquidacion.obraId,
        numero: d.numero,
        monto: d.monto.toFixed(2),
        moneda: d.moneda,
        medio: d.medio,
        fecha: d.fecha.toISOString().slice(0, 10),
      })),
      presupuestos: presupuestos.map((p) => ({
        id: p.id,
        codigo: `${p.numero}-v${p.version}`,
        objeto: p.objeto,
        moneda: p.moneda,
        obraId: p.obraId,
        cuotas: p.cuotasCobro.map(({ comprobantes, pagos: [pago], ...c }) => ({
          ...vistaCuota(c),
          comprobantes: comprobantes.map(vistaComprobante),
          pago: pago ? vistaPago(pago) : null,
          recibos: pago ? pago.recibos.map(vistaRecibo) : [],
        })),
      })),
      saldos: [...saldos.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([moneda, s]) => ({
          moneda,
          total: pesos(s.total),
          pagado: pesos(s.pagado),
          pendiente: pesos(s.total - s.pagado),
        })),
    };
  }
}

const filtro = z.strictObject({ clienteId: z.uuid().optional() });

const cuenta = z
  .strictObject({
    moneda: z.enum(Moneda),
    banco: z.string().trim().min(1).max(120),
    titular: z.string().trim().min(1).max(200),
    cuit: z
      .string()
      .trim()
      .regex(/^\d{2}-?\d{8}-?\d$/, 'CUIT de 11 dígitos'),
    cbu: z
      .string()
      .trim()
      .regex(/^\d{22}$/, 'CBU o CVU de 22 dígitos')
      .nullish(),
    alias: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9.-]{6,20}$/, 'alias de 6 a 20 letras, números, . o -')
      .nullish(),
    activa: z.boolean().default(true),
  })
  .refine((c) => c.cbu || c.alias, {
    message: 'hace falta CBU o alias',
    path: ['cbu'],
  });
type Cuenta = z.output<typeof cuenta>;

const id = new IdPipe();

@ApiTags('cobros')
@Controller()
export class EstadoDeCuentaController {
  constructor(
    private readonly estado: EstadoDeCuentaService,
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  @Get('estado-de-cuenta/clientes')
  @Requiere('comprobantes-recibos', 'LEER')
  @Devuelve(respuestas.clientesDeCuenta)
  @ApiOperation({
    summary:
      'Clientes cuya cuenta ve el usuario del portal; un contacto puede tener varios (CA-11.1)',
  })
  clientes(@Actual() u: UsuarioActual) {
    return this.estado.clientes(u);
  }

  @Get('estado-de-cuenta')
  @Requiere('comprobantes-recibos', 'LEER')
  @Devuelve(respuestas.estadoDeCuenta)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary:
      'Plan completo del cliente: cuotas con estado, pagos, comprobantes, recibos y saldo por moneda (CA-11.1, CA-10.1)',
  })
  ver(
    @Query({ schema: filtro }) f: z.infer<typeof filtro>,
    @Actual() u: UsuarioActual,
  ) {
    return this.estado.ver(u, f.clienteId);
  }

  @Get('cuentas-bancarias')
  @Requiere('configuracion', 'LEER')
  @Devuelve(respuestas.cuentasBancarias)
  @ApiOperation({
    summary: 'Cuentas bancarias del estudio, también las inactivas',
  })
  cuentas() {
    return this.prisma.cuentaBancariaEstudio.findMany({
      orderBy: [{ moneda: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      omit: { createdAt: true, updatedAt: true },
    });
  }

  @Post('cuentas-bancarias')
  @Requiere('configuracion', 'EDITAR')
  @Devuelve(respuestas.cuentaBancariaEstudio, [201])
  @ApiOperation({
    summary:
      'Alta de una cuenta del estudio; cada cuota muestra las activas de su moneda (CA-1.1)',
  })
  alta(@Body({ schema: cuenta }) c: Cuenta, @Actual() u: UsuarioActual) {
    // Constitución IV: los cambios de CBU se auditan (es a donde transfieren los clientes).
    return this.prisma.$transaction(async (tx) => {
      const creada = await tx.cuentaBancariaEstudio.create({
        data: { ...c, cbu: c.cbu ?? null, alias: c.alias ?? null },
        omit: { createdAt: true, updatedAt: true },
      });
      await this.auditoria.registrar(
        {
          accion: 'CUENTA_BANCARIA_CREADA',
          usuarioId: u.id,
          entidad: 'cuenta-bancaria',
          entidadId: creada.id,
          detalle: { despues: creada },
        },
        tx,
      );
      return creada;
    });
  }

  @Put('cuentas-bancarias/:id')
  @Requiere('configuracion', 'EDITAR')
  @Devuelve(respuestas.cuentaBancariaEstudio)
  @Errores('NO_ENCONTRADO')
  @ApiOperation({
    summary: 'Edita o desactiva una cuenta del estudio (no se borran)',
  })
  editar(
    @Param('id', id) cuentaId: string,
    @Body({ schema: cuenta }) c: Cuenta,
    @Actual() u: UsuarioActual,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const antes = await tx.cuentaBancariaEstudio.findUnique({
        where: { id: cuentaId },
        omit: { createdAt: true, updatedAt: true },
      });
      if (!antes) throw new ErrorNegocio('NO_ENCONTRADO');
      const despues = await tx.cuentaBancariaEstudio.update({
        where: { id: cuentaId },
        data: { ...c, cbu: c.cbu ?? null, alias: c.alias ?? null },
        omit: { createdAt: true, updatedAt: true },
      });
      await this.auditoria.registrar(
        {
          accion: 'CUENTA_BANCARIA_EDITADA',
          usuarioId: u.id,
          entidad: 'cuenta-bancaria',
          entidadId: cuentaId,
          detalle: { antes, despues },
        },
        tx,
      );
      return despues;
    });
  }
}
