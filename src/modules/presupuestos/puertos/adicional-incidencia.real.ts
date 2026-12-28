import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import type { AdicionalIncidenciaPort } from '../../incidencias/puertos/puertos.js';
import { PresupuestosService } from '../presupuestos.service.js';

/**
 * ADICIONAL_INCIDENCIA real (spec 015 CA-5.1, H15): presupuestos sigue siendo
 * el dueño del alta. Crea en la transacción de la incidencia un presupuesto
 * OBRA en blanco, en BORRADOR, del cliente de la obra y con `obraId` (un
 * adicional de la 003), con el alta de siempre (número, auditoría
 * PRESUPUESTO_CREADO y cliente vigente).
 */
@Injectable()
export class AdicionalIncidenciaReal implements AdicionalIncidenciaPort {
  constructor(private readonly presupuestos: PresupuestosService) {}

  async crear(
    tx: Prisma.TransactionClient,
    d: {
      id: string;
      clienteId: string;
      obraId: string;
      objeto: string;
      direccion: string;
    },
    u: UsuarioActual,
  ): Promise<{ id: string; numero: string }> {
    const { presupuesto } = await this.presupuestos.crearEn(
      tx,
      {
        id: d.id,
        clienteId: d.clienteId,
        obraId: d.obraId,
        tipo: 'OBRA',
        objeto: d.objeto,
        direccion: d.direccion,
        origen: { tipo: 'BLANCO' },
      },
      u,
    );
    return { id: presupuesto.id, numero: presupuesto.numero };
  }
}
