import type { PrismaClient } from '../generated/prisma/client.js';
import { hashContrasena } from '../modules/auth/contrasenas.js';
import { filasDePermisos } from '../modules/permisos/matriz-base.js';

export type DatosSis = {
  email: string;
  nombre: string;
  apellido: string;
  password: string;
};

export type ResumenSemilla = {
  permisosCreados: number;
  restriccionesRestablecidas: number;
  sis: 'creada' | 'existente' | 'omitida';
};

/**
 * Carga la matriz de permisos de base y la cuenta inicial de Sis (T008).
 * Se puede correr cuantas veces se quiera:
 * - crea las filas que falten y no toca las que Sis editó;
 * - vuelve a imponer las restricciones duras (no editables);
 * - crea la cuenta de Sis solo si no existe, y nunca cambia su contraseña.
 */
export async function sembrar(
  prisma: PrismaClient,
  opciones: { sis?: DatosSis },
): Promise<ResumenSemilla> {
  const base = filasDePermisos();
  const clave = (f: { perfil: string; recurso: string; accion: string }) =>
    `${f.perfil}|${f.recurso}|${f.accion}`;

  // El hash es lento: se calcula fuera de la transacción.
  const passwordHash = opciones.sis
    ? await hashContrasena(opciones.sis.password)
    : undefined;

  return prisma.$transaction(async (tx) => {
    const existentes = new Map(
      (await tx.permiso.findMany()).map((p) => [clave(p), p] as const),
    );

    const faltantes = base.filter((f) => !existentes.has(clave(f)));
    await tx.permiso.createMany({ data: faltantes });

    let restriccionesRestablecidas = 0;
    for (const f of base.filter((x) => !x.editable)) {
      const actual = existentes.get(clave(f));
      if (actual && (actual.permitido !== f.permitido || actual.editable)) {
        await tx.permiso.update({
          where: {
            perfil_recurso_accion: {
              perfil: f.perfil,
              recurso: f.recurso,
              accion: f.accion,
            },
          },
          data: { permitido: f.permitido, editable: false },
        });
        restriccionesRestablecidas++;
      }
    }

    let sis: ResumenSemilla['sis'] = 'omitida';
    if (opciones.sis && passwordHash) {
      const { email, nombre, apellido } = opciones.sis;
      if (await tx.usuario.findUnique({ where: { email } })) {
        sis = 'existente';
      } else {
        // Activa con contraseña: el 2FA se exige en su primer ingreso (CA-4.1).
        const creada = await tx.usuario.create({
          data: {
            email,
            nombre,
            apellido,
            perfil: 'SISTEMA',
            estado: 'ACTIVA',
            passwordHash,
          },
        });
        await tx.registroAuditoria.create({
          data: {
            accion: 'USUARIO_ALTA',
            entidad: 'usuario',
            entidadId: creada.id,
            detalle: { perfil: 'SISTEMA', origen: 'semilla' },
          },
        });
        sis = 'creada';
      }
    }

    return {
      permisosCreados: faltantes.length,
      restriccionesRestablecidas,
      sis,
    };
  });
}
