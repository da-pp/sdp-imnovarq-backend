import { Inject, Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AlcanceClientes } from '../../clientes/alcance.js';
import { VigenciaService } from '../jobs/vigencia.service.js';
import { cargar, codigoDe, COMPLETO, entradaCalculo } from '../carga.js';
import { calcular } from '../dominio/calculadora.js';
import type { FiltroPresupuestos } from '../esquemas.js';
import { PresupuestosService } from '../presupuestos.service.js';
import { diasRestantes, totalDelPlan } from './arquitecta.js';
import { vistaCliente } from './cliente.js';
import { planosDe } from '../partidas/planos.js';

/** Qué vista recibe cada perfil (plan §4.4). */
type Alcance =
  { vista: 'ARQUITECTA' } | { vista: 'CLIENTE'; clientes: string[] | 'TODOS' };

/**
 * Lectura de presupuestos por perfil. Solo la Arquitecta ve borradores,
 * costos y márgenes; el cliente y sus contactos activos, sus presupuestos;
 * Administración, la versión cliente de todos. El resto, 403.
 */
@Injectable()
export class VistasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceClientes,
    private readonly vigencia: VigenciaService,
    private readonly presupuestos: PresupuestosService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  private async alcanceDe(u: UsuarioActual): Promise<Alcance> {
    switch (u.perfil) {
      case 'ARQUITECTA':
        return { vista: 'ARQUITECTA' };
      case 'ADMINISTRACION':
        return { vista: 'CLIENTE', clientes: 'TODOS' };
      case 'CLIENTE':
      case 'CONTACTO':
        return { vista: 'CLIENTE', clientes: await this.alcance.propias(u) };
      default:
        // Contratista y Sis llegan con las specs 005 y 007 (plan §4.4).
        throw new ErrorNegocio('SIN_PERMISO');
    }
  }

  private visibles(a: Alcance): Prisma.PresupuestoWhereInput {
    if (a.vista === 'ARQUITECTA') return {};
    return {
      estado: { not: 'BORRADOR' },
      ...(a.clientes === 'TODOS' ? {} : { clienteId: { in: a.clientes } }),
    };
  }

  /**
   * El presupuesto con el alcance del GET (también la descarga del plano de
   * una partida, spec 014): fuera del alcance es 404. true si es la Arquitecta.
   */
  async exigirVisible(id: string, u: UsuarioActual): Promise<boolean> {
    const a = await this.alcanceDe(u);
    if (a.vista === 'ARQUITECTA') return true;
    const visible = await this.prisma.presupuesto.findFirst({
      where: { id, ...this.visibles(a) },
      select: { id: true },
    });
    if (!visible) throw new ErrorNegocio('NO_ENCONTRADO');
    return false;
  }

  async ver(id: string, u: UsuarioActual) {
    await this.alcanceDe(u);
    // El reloj manda: pasada la vigencia, leerlo lo vence (plan §6).
    await this.vigencia.vencerSiCorresponde(id);
    if (await this.exigirVisible(id, u)) return this.presupuestos.vista(id);
    const p = await cargar(this.prisma, id);
    return vistaCliente(p, {
      ahora: this.reloj.ahora(),
      planos: await planosDe(this.prisma, p.partidas),
    });
  }

  async listar(f: FiltroPresupuestos, u: UsuarioActual) {
    const a = await this.alcanceDe(u);
    if (a.vista === 'ARQUITECTA') return this.presupuestos.listar(f);
    const ps = await this.prisma.presupuesto.findMany({
      where: {
        AND: [this.visibles(a), { clienteId: f.clienteId, estado: f.estado }],
      },
      include: COMPLETO,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    const ahora = this.reloj.ahora();
    return ps.map((p) => ({
      id: p.id,
      numero: p.numero,
      version: p.version,
      codigo: codigoDe(p),
      estado: p.estado,
      tipo: p.tipo,
      moneda: p.moneda,
      objeto: p.objeto,
      total: calcular(entradaCalculo(p)).total,
      totalAceptado: totalDelPlan(p),
      venceEn: p.venceEn,
      diasRestantes: diasRestantes(p.venceEn, ahora),
    }));
  }
}
