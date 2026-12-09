import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';

// T007: restricciones del modelo de la spec 001 que viven en la base.
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const email = () => `u-${randomUUID()}@prueba.com`;

// Cada test borra solo lo que creó: la base es compartida con otros e2e.
let creados: string[] = [];

async function usuario(
  datos: Partial<Parameters<typeof prisma.usuario.create>[0]['data']> = {},
) {
  const u = await prisma.usuario.create({
    data: {
      email: email(),
      nombre: 'Ana',
      apellido: 'Paz',
      perfil: 'DISENADOR',
      ...datos,
    },
  });
  creados.push(u.id);
  return u;
}

afterEach(async () => {
  const deEllos = { usuarioId: { in: creados } };
  await prisma.sesion.deleteMany({ where: deEllos });
  await prisma.codigoVerificacion.deleteMany({ where: deEllos });
  await prisma.historialDatoUsuario.deleteMany({ where: deEllos });
  await prisma.solicitudSoporte.deleteMany({ where: deEllos });
  await prisma.contactoAdicional.deleteMany({ where: deEllos });
  await prisma.usuario.deleteMany({ where: { id: { in: creados } } });
  creados = [];
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('Modelo de usuarios (spec 001)', () => {
  it('crea un usuario Invitada con id UUID v7 y fechas', async () => {
    const u = await usuario();
    expect(u.estado).toBe('INVITADA');
    expect(u.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
    expect(u.createdAt).toBeInstanceOf(Date);
    expect(u.updatedAt).toBeInstanceOf(Date);
  });

  it('acepta un id generado en el cliente (Constitución VI)', async () => {
    const id = randomUUID();
    expect((await usuario({ id })).id).toBe(id);
  });

  it('el email es único sin distinguir mayúsculas', async () => {
    await usuario({ email: 'Ana.Paz@Estudio.com' });
    await expect(usuario({ email: 'ana.paz@estudio.com' })).rejects.toThrow();
  });

  it('rechaza emails de más de 254 caracteres', async () => {
    await expect(
      usuario({ email: `${'a'.repeat(250)}@x.com` }),
    ).rejects.toThrow();
  });

  it('una cuenta de Google se vincula a un solo usuario', async () => {
    await usuario({ googleSub: 'google-123' });
    await expect(usuario({ googleSub: 'google-123' })).rejects.toThrow();
  });

  // La base es compartida: otros e2e dejan una Arquitecta activa.
  async function arquitectaActiva() {
    return (
      (await prisma.usuario.findFirst({
        where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      })) ?? (await usuario({ perfil: 'ARQUITECTA', estado: 'ACTIVA' }))
    );
  }

  it('solo puede haber una Arquitecta activa (CA-6.4, regla 2)', async () => {
    await arquitectaActiva();
    await expect(
      usuario({ perfil: 'ARQUITECTA', estado: 'ACTIVA' }),
    ).rejects.toThrow();
  });

  it('una Arquitecta dada de baja o invitada no cuenta como activa', async () => {
    await arquitectaActiva();
    await usuario({ perfil: 'ARQUITECTA', estado: 'BAJA' });
    await usuario({ perfil: 'ARQUITECTA', estado: 'INVITADA' });
    expect(
      await prisma.usuario.count({
        where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      }),
    ).toBe(1);
  });

  it('guarda sesiones, códigos, historial, contactos y solicitudes de soporte', async () => {
    const u = await usuario({ perfil: 'CONTACTO' });
    const sis = await usuario({ perfil: 'SISTEMA' });
    const vence = new Date(Date.now() + 60_000);

    await prisma.sesion.create({
      data: {
        usuarioId: u.id,
        refreshHash: 'h',
        familia: randomUUID(),
        expiraAt: vence,
      },
    });
    await prisma.codigoVerificacion.create({
      data: {
        usuarioId: u.id,
        tipo: 'RECUPERACION',
        hash: 'h',
        expiraAt: vence,
      },
    });
    await prisma.historialDatoUsuario.create({
      data: {
        usuarioId: u.id,
        campo: 'telefono',
        antes: '1',
        despues: '2',
        porId: u.id,
      },
    });
    await prisma.contactoAdicional.create({
      data: {
        usuarioId: u.id,
        clienteId: (
          await prisma.cliente.create({
            data: { nombre: 'Ficha', apellido: 'De prueba', email: email() },
          })
        ).id,
        relacion: 'Pareja',
        permiso: 'SOLO_LECTURA',
      },
    });
    const solicitud = await prisma.solicitudSoporte.create({
      data: { solicitanteId: sis.id, usuarioId: u.id, motivo: 'No ve su obra' },
    });
    expect(solicitud.estado).toBe('PENDIENTE');
  });

  it('un permiso es único por perfil, recurso y acción', async () => {
    const recurso = `prueba-${randomUUID()}`;
    await prisma.permiso.create({
      data: {
        perfil: 'CLIENTE',
        recurso,
        accion: 'LEER',
        permitido: true,
        editable: true,
      },
    });
    await expect(
      prisma.permiso.create({
        data: {
          perfil: 'CLIENTE',
          recurso,
          accion: 'LEER',
          permitido: false,
          editable: true,
        },
      }),
    ).rejects.toThrow();
    await prisma.permiso.deleteMany({ where: { recurso } });
  });
});

describe('Auditoría append-only (CA-10.3)', () => {
  it('permite insertar y leer', async () => {
    const r = await prisma.registroAuditoria.create({
      data: {
        accion: 'LOGIN_FALLIDO',
        ip: '127.0.0.1',
        userAgent: 'test',
        detalle: { email: 'x' },
      },
    });
    expect(
      await prisma.registroAuditoria.findUnique({ where: { id: r.id } }),
    ).not.toBeNull();
  });

  it.each([
    ['UPDATE', `UPDATE registro_auditoria SET accion = 'X'`],
    ['DELETE', `DELETE FROM registro_auditoria`],
    ['TRUNCATE', `TRUNCATE registro_auditoria`],
  ])('rechaza %s aunque lo intente el dueño de la tabla', async (_op, sql) => {
    await prisma.registroAuditoria.create({
      data: { accion: 'LOGIN', ip: '::1' },
    });
    await expect(prisma.$executeRawUnsafe(sql)).rejects.toThrow(
      /solo admite INSERT/,
    );
  });
});
