import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Obra } from '../../../generated/prisma/client.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  dentroDelReglamento,
  franjasDelDia,
  type HorarioPermitido,
} from '../dominio/franjas.js';
import type { ProgramacionEntrega } from '../esquemas.js';
import type { Tx } from '../transiciones.js';

/** Columnas de la entrega que salen de la programación. */
export type DatosProgramacion = {
  fecha: Date;
  franjaDesde: string;
  franjaHasta: string;
  fueraReglamento: boolean;
  motivoFueraReglamento: string | null;
  recibe: ProgramacionEntrega['recibe'];
  receptorUsuarioId: string | null;
  contactoExternoId: string | null;
};

/**
 * Valida y resuelve fecha, franja y quién recibe (CA-3.2, CA-6.2, CA-6.3):
 * - Franja fuera de los horarios permitidos de la ficha: solo con motivo (H6).
 * - Contratista: un usuario contratista con una tarea vigente en la obra.
 * - Encargado: un contacto externo de la obra o de su cliente (H14), sin usuario.
 * - Cliente: el usuario del cliente de la obra. Arquitecta: quien actúa, o la activa.
 */
export async function resolverProgramacion(
  tx: Tx,
  obra: Pick<Obra, 'id' | 'clienteId'>,
  p: ProgramacionEntrega,
  u: UsuarioActual,
): Promise<DatosProgramacion> {
  const ficha = await tx.fichaTecnica.findUnique({
    where: { obraId: obra.id },
    select: { horariosPermitidos: true },
  });
  const horarios = (ficha?.horariosPermitidos ?? null) as
    HorarioPermitido[] | null;
  const dentro = dentroDelReglamento(p.fecha, p.desde, p.hasta, horarios);
  if (!dentro && !p.motivoFueraReglamento)
    throw new ErrorNegocio('FRANJA_FUERA_DE_REGLAMENTO', undefined, {
      franjasPermitidas: franjasDelDia(p.fecha, horarios),
    });

  let contactoExternoId: string | null = null;
  if (p.contactoExternoId) {
    const c = await tx.contactoExterno.findUnique({
      where: { id: p.contactoExternoId },
    });
    if (!c || (c.obraId !== obra.id && c.clienteId !== obra.clienteId))
      throw new ErrorNegocio('VALIDACION', 'El contacto no es de esta obra', {
        errores: [
          { campo: 'contactoExternoId', mensaje: 'no es de esta obra' },
        ],
      });
    contactoExternoId = c.id;
  }

  let receptorUsuarioId: string | null = null;
  switch (p.recibe) {
    case 'CONTRATISTA': {
      const ok =
        p.receptorUsuarioId &&
        (await tx.tarea.count({
          where: {
            obraId: obra.id,
            asignacionVigente: {
              contratistaId: p.receptorUsuarioId,
              cerradaEn: null,
            },
          },
        })) > 0;
      if (!ok)
        throw new ErrorNegocio(
          'VALIDACION',
          'Elegí un contratista con tareas en esta obra',
          {
            errores: [
              {
                campo: 'receptorUsuarioId',
                mensaje: 'no trabaja en esta obra',
              },
            ],
          },
        );
      receptorUsuarioId = p.receptorUsuarioId!;
      break;
    }
    case 'ENCARGADO':
      if (!contactoExternoId)
        throw new ErrorNegocio('VALIDACION', 'Elegí el contacto que recibe', {
          errores: [{ campo: 'contactoExternoId', mensaje: 'obligatorio' }],
        });
      break;
    case 'CLIENTE': {
      const cli = await tx.cliente.findUnique({
        where: { id: obra.clienteId },
        select: { usuarioId: true },
      });
      receptorUsuarioId = cli?.usuarioId ?? null;
      break;
    }
    case 'ARQUITECTA':
      receptorUsuarioId =
        u.perfil === 'ARQUITECTA'
          ? u.id
          : ((
              await tx.usuario.findFirst({
                where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
                select: { id: true },
              })
            )?.id ?? null);
      break;
  }

  return {
    fecha: new Date(`${p.fecha}T00:00:00Z`),
    franjaDesde: p.desde,
    franjaHasta: p.hasta,
    fueraReglamento: !dentro,
    motivoFueraReglamento: dentro ? null : p.motivoFueraReglamento!,
    recibe: p.recibe,
    receptorUsuarioId,
    contactoExternoId,
  };
}
