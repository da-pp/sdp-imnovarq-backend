// Semilla de la base (T008, y catálogo base de la spec 003 T003): `npx prisma db seed`.
// Cuenta inicial de Sis desde SEED_SIS_EMAIL, SEED_SIS_NOMBRE, SEED_SIS_APELLIDO y SEED_SIS_PASSWORD.
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { sembrar } from '../src/semilla/sembrar.js';

const env = process.env;
const sis =
  env.SEED_SIS_EMAIL && env.SEED_SIS_PASSWORD
    ? {
        email: env.SEED_SIS_EMAIL,
        nombre: env.SEED_SIS_NOMBRE ?? 'Administrador',
        apellido: env.SEED_SIS_APELLIDO ?? 'del sistema',
        password: env.SEED_SIS_PASSWORD,
      }
    : undefined;

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
});

try {
  const resumen = await sembrar(prisma, { sis });
  console.log(
    `Permisos creados: ${resumen.permisosCreados} · restricciones restablecidas: ${resumen.restriccionesRestablecidas} · cuenta de Sis: ${resumen.sis} · rubros: ${resumen.rubrosCreados} · cláusulas: ${resumen.clausulasCreadas}`,
  );
  if (resumen.sis === 'omitida') {
    console.log(
      'Para crear la cuenta de Sis, definí SEED_SIS_EMAIL y SEED_SIS_PASSWORD.',
    );
  }
} finally {
  await prisma.$disconnect();
}
