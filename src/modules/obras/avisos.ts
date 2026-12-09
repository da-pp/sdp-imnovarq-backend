import { Inject, Injectable } from '@nestjs/common';
import {
  NOTIFICADOR,
  type NotificadorPort,
  type TipoMensaje,
} from '../../common/puertos.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import {
  TAREAS_ASIGNADAS,
  type TareasAsignadasPort,
} from './puertos/puertos.js';

export type Participante = {
  email: string;
  nombre: string;
  rol: 'CLIENTE' | 'DISENADOR' | 'CONTRATISTA';
};

/**
 * A quiénes se avisa de los cambios de la obra (CA-5.3, CA-6.1, CA-7.2): el
 * cliente, el diseñador y los contratistas con tareas. Cada uno recibe el
 * enlace de su portal.
 */
@Injectable()
export class AvisosObra {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(TAREAS_ASIGNADAS) private readonly tareas: TareasAsignadasPort,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  async participantes(obraId: string): Promise<Participante[]> {
    const obra = await this.prisma.obra.findUniqueOrThrow({
      where: { id: obraId },
      select: {
        cliente: {
          select: {
            nombre: true,
            email: true,
            usuario: { select: { email: true } },
          },
        },
        disenador: { select: { email: true, nombre: true, estado: true } },
      },
    });
    const ids = await this.tareas.contratistas(obraId);
    const contratistas = ids.length
      ? await this.prisma.usuario.findMany({
          where: { id: { in: ids }, estado: 'ACTIVA' },
          select: { email: true, nombre: true },
        })
      : [];
    const lista: Participante[] = [];
    const emailCliente = obra.cliente.usuario?.email ?? obra.cliente.email;
    if (emailCliente)
      lista.push({
        email: emailCliente,
        nombre: obra.cliente.nombre,
        rol: 'CLIENTE',
      });
    if (obra.disenador?.estado === 'ACTIVA')
      lista.push({
        email: obra.disenador.email,
        nombre: obra.disenador.nombre,
        rol: 'DISENADOR',
      });
    for (const c of contratistas)
      lista.push({ email: c.email, nombre: c.nombre, rol: 'CONTRATISTA' });
    return lista;
  }

  /**
   * Avisa a todos. `datosPara` arma los datos de cada uno (por ejemplo, el
   * motivo de una suspensión solo va al cliente si es visible).
   */
  async avisar(
    tipo: TipoMensaje,
    obra: { id: string; nombre: string },
    datosPara: (p: Participante) => Record<string, unknown> = () => ({}),
  ): Promise<void> {
    for (const p of await this.participantes(obra.id))
      await this.notificador.enviar({
        tipo,
        para: p.email,
        datos: {
          obraId: obra.id,
          nombre: obra.nombre,
          destinatario: p.nombre,
          rol: p.rol,
          ruta: p.rol === 'CLIENTE' ? '/mi-obra' : `/obras/${obra.id}`,
          ...datosPara(p),
        },
      });
  }
}
