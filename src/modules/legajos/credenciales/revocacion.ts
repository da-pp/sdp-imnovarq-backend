// Spec 010, CA-7.2: revocación de credenciales QR con auditoría. La comparten
// Administración (revocar, reemitir), la baja del ayudante y la baja de la
// cuenta (LegajosReal.alDarDeBaja), siempre dentro de la transacción de quien
// llama. El token nunca va a la auditoría.
import type { ContextoPeticion } from '../../../common/contexto.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AuditoriaService } from '../../auditoria/auditoria.service.js';

/** Contratista (su cuenta) o ayudante: una credencial activa por persona. */
export type Persona =
  | { tipo: 'CONTRATISTA'; usuarioId: string }
  | { tipo: 'AYUDANTE'; ayudanteId: string };

export const dePersona = (p: Persona): Prisma.CredencialWhereInput =>
  p.tipo === 'CONTRATISTA'
    ? { usuarioId: p.usuarioId }
    : { ayudanteId: p.ayudanteId };

/** 16 bytes en base64url (H12). */
export const FORMATO_TOKEN = /^[A-Za-z0-9_-]{22}$/;

/**
 * Pasa a REVOCADA las credenciales activas que cumplen `where` (marca
 * condicional: si otra transacción ya la revocó, no se audita dos veces).
 * Devuelve los ids revocados.
 */
export async function revocarCredenciales(
  tx: Prisma.TransactionClient,
  auditoria: AuditoriaService,
  where: Prisma.CredencialWhereInput,
  r: {
    motivo: string;
    autorId: string | null;
    ahora: Date;
    contexto?: ContextoPeticion;
  },
): Promise<string[]> {
  const activas = await tx.credencial.findMany({
    where: { ...where, estado: 'ACTIVA' },
    select: { id: true, usuarioId: true, ayudanteId: true },
  });
  const revocadas: string[] = [];
  for (const c of activas) {
    const { count } = await tx.credencial.updateMany({
      where: { id: c.id, estado: 'ACTIVA' },
      data: {
        estado: 'REVOCADA',
        revocadaEn: r.ahora,
        revocadaPor: r.autorId,
        motivoRevocacion: r.motivo,
      },
    });
    if (!count) continue;
    revocadas.push(c.id);
    await auditoria.registrar(
      {
        accion: 'CREDENCIAL_REVOCADA',
        usuarioId: r.autorId,
        contexto: r.contexto,
        entidad: 'credencial',
        entidadId: c.id,
        detalle: {
          motivo: r.motivo,
          ...(c.usuarioId && { usuarioId: c.usuarioId }),
          ...(c.ayudanteId && { ayudanteId: c.ayudanteId }),
        },
      },
      tx,
    );
  }
  return revocadas;
}
