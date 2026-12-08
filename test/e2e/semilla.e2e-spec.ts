import { PrismaPg } from '@prisma/adapter-pg';
import argon2 from 'argon2';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { filasDePermisos } from '../../src/modules/permisos/matriz-base.js';
import { sembrar } from '../../src/semilla/sembrar.js';

// T008: semilla de la matriz de permisos y de la cuenta inicial de Sis.
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const SIS = {
  email: 'sis@studioinnovarq.com',
  nombre: 'Admin',
  apellido: 'Sistema',
  password: 'una-clave-larga-de-prueba',
};

beforeAll(async () => {
  await prisma.permiso.deleteMany();
});

afterAll(async () => {
  await prisma.permiso.deleteMany();
  // La cuenta de Sis queda: tiene auditoría y la auditoría no se borra.
  await prisma.$disconnect();
});

describe('Semilla (T008)', () => {
  it('carga toda la matriz de base y la cuenta de Sis', async () => {
    const resumen = await sembrar(prisma, { sis: SIS });

    expect(await prisma.permiso.count()).toBe(filasDePermisos().length);
    expect(resumen.permisosCreados).toBe(filasDePermisos().length);
    expect(resumen.sis).toBe('creada');

    const sis = await prisma.usuario.findUniqueOrThrow({
      where: { email: SIS.email },
    });
    expect(sis).toMatchObject({
      perfil: 'SISTEMA',
      estado: 'ACTIVA',
      dosfaMetodo: null,
    });
    expect(sis.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await argon2.verify(sis.passwordHash!, SIS.password)).toBe(true);
  });

  it('registra el alta de Sis en la auditoría (CA-1.4)', async () => {
    const sis = await prisma.usuario.findUniqueOrThrow({
      where: { email: SIS.email },
    });
    const alta = await prisma.registroAuditoria.findFirst({
      where: { accion: 'USUARIO_ALTA', entidadId: sis.id },
    });
    expect(alta?.detalle).toMatchObject({
      perfil: 'SISTEMA',
      origen: 'semilla',
    });
  });

  it('es idempotente y respeta lo que Sis editó', async () => {
    const editable = {
      perfil: 'ADMINISTRACION',
      recurso: 'reportes',
      accion: 'EDITAR',
    } as const;
    await prisma.permiso.update({
      where: { perfil_recurso_accion: editable },
      data: { permitido: false },
    });
    const sis = await prisma.usuario.findUniqueOrThrow({
      where: { email: SIS.email },
    });

    const resumen = await sembrar(prisma, {
      sis: { ...SIS, password: 'otra-clave-distinta-123' },
    });

    expect(resumen.permisosCreados).toBe(0);
    expect(resumen.sis).toBe('existente');
    expect(
      (
        await prisma.permiso.findUniqueOrThrow({
          where: { perfil_recurso_accion: editable },
        })
      ).permitido,
    ).toBe(false);
    // No cambia la contraseña de una cuenta existente.
    const despues = await prisma.usuario.findUniqueOrThrow({
      where: { email: SIS.email },
    });
    expect(despues.passwordHash).toBe(sis.passwordHash);
  });

  it('vuelve a imponer las restricciones duras si alguien las alteró', async () => {
    const dura = {
      perfil: 'CLIENTE',
      recurso: 'presupuesto-costos',
      accion: 'LEER',
    } as const;
    await prisma.permiso.update({
      where: { perfil_recurso_accion: dura },
      data: { permitido: true, editable: true },
    });

    const resumen = await sembrar(prisma, {});

    expect(resumen.restriccionesRestablecidas).toBe(1);
    expect(
      await prisma.permiso.findUniqueOrThrow({
        where: { perfil_recurso_accion: dura },
      }),
    ).toMatchObject({ permitido: false, editable: false });
  });

  it('sin datos de Sis no crea la cuenta', async () => {
    expect((await sembrar(prisma, {})).sis).toBe('omitida');
  });

  it('rechaza una contraseña de Sis de menos de 10 caracteres (RNF)', async () => {
    await expect(
      sembrar(prisma, {
        sis: { ...SIS, email: 'otro@studioinnovarq.com', password: 'corta' },
      }),
    ).rejects.toThrow(/10 caracteres/);
  });
});

// T003 (spec 003): rubros con etapa por defecto (CA-1.2) y las 9 cláusulas
// iniciales del MVP §16.4 (CA-4.2). Se cargan solo con la tabla vacía, para
// no pisar ni recrear lo que la Arquitecta editó o borró.
describe('Semilla del catálogo (T003)', () => {
  const vaciar = async () => {
    // La base es compartida: los presupuestos de otros archivos usan rubros
    // y cláusulas, y se van con ellos.
    await prisma.$executeRawUnsafe(
      'TRUNCATE clausulas, rubros RESTART IDENTITY CASCADE',
    );
  };
  beforeAll(vaciar);
  afterAll(vaciar);

  it('carga los rubros base, cada uno con su etapa por defecto', async () => {
    const r = await sembrar(prisma, {});
    expect(r.rubrosCreados).toBe(5);
    const rubros = await prisma.rubro.findMany({ orderBy: { orden: 'asc' } });
    expect(rubros.map((x) => x.nombre)).toEqual([
      'Demolición',
      'Albañilería',
      'Electricidad',
      'Plomería',
      'Pintura',
    ]);
    expect(rubros.every((x) => x.etapaDefecto.length > 0)).toBe(true);
    expect(rubros.find((x) => x.nombre === 'Electricidad')?.etapaDefecto).toBe(
      'Instalaciones',
    );
  });

  it('carga las 9 cláusulas iniciales en orden, con sus variables', async () => {
    const clausulas = await prisma.clausula.findMany({
      orderBy: { orden: 'asc' },
    });
    expect(clausulas).toHaveLength(9);
    expect(clausulas.map((c) => c.orden)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const textos = clausulas.map((c) => c.texto);
    expect(textos[0]).toContain('{N} días');
    expect(textos[2]).toContain('{dias_entrega} días');
    expect(textos[3]).toContain('{plan}');
    expect(textos[5]).toContain('{meses_garantia} meses');
    expect(textos[6]).toMatch(/cotizarse por separado/);
  });

  it('es idempotente y no pisa ni recrea lo que se editó o borró', async () => {
    const primera = await prisma.clausula.findFirstOrThrow({
      where: { orden: 1 },
    });
    await prisma.clausula.update({
      where: { id: primera.id },
      data: { texto: 'Validez: 15 días.' },
    });
    await prisma.clausula.deleteMany({ where: { orden: 9 } });
    await prisma.rubro.updateMany({
      where: { nombre: 'Pintura' },
      data: { nombre: 'Pintura y empapelado' },
    });

    const r = await sembrar(prisma, {});
    expect(r.rubrosCreados).toBe(0);
    expect(r.clausulasCreadas).toBe(0);
    expect(await prisma.clausula.count()).toBe(8);
    expect(
      (await prisma.clausula.findUniqueOrThrow({ where: { id: primera.id } }))
        .texto,
    ).toBe('Validez: 15 días.');
    expect(await prisma.rubro.count({ where: { nombre: 'Pintura' } })).toBe(0);
  });
});
