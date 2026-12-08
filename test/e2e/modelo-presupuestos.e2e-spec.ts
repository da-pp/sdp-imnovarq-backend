import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';

// T001 (spec 003): restricciones del modelo de catálogo y presupuestos que
// viven en la base (plan §4.5 y §5).
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

// La base es compartida con otros e2e: cada test borra lo que creó.
let clientes: string[] = [];
let presupuestos: string[] = [];
let rubros: string[] = [];
const anios: number[] = [];

const codigo = (p: unknown) => (p as { code?: string }).code;
// Violación de un CHECK: Prisma no la mapea a un código propio.
const esCheck = (e: unknown) =>
  /23514|check constraint/i.test(String((e as Error).message));

async function cliente() {
  const c = await prisma.cliente.create({
    data: { nombre: 'Ana', apellido: 'Paz', email: `c-${randomUUID()}@p.com` },
  });
  clientes.push(c.id);
  return c;
}

async function presupuesto(
  datos: Partial<Parameters<typeof prisma.presupuesto.create>[0]['data']> = {},
) {
  const c = await cliente();
  const p = await prisma.presupuesto.create({
    data: {
      numero: `PRE-2099-${randomUUID().slice(0, 8)}`,
      clienteId: c.id,
      tipo: 'OBRA',
      objeto: 'Reforma de baño',
      direccion: 'Calle 123',
      vigenciaDias: 7,
      ...datos,
    } as Parameters<typeof prisma.presupuesto.create>[0]['data'],
  });
  presupuestos.push(p.id);
  return p;
}

async function rubro() {
  const r = await prisma.rubro.create({
    data: { nombre: `Rubro ${randomUUID()}`, etapaDefecto: 'Terminaciones' },
  });
  rubros.push(r.id);
  return r;
}

async function itemCatalogo(rubroId: string) {
  return prisma.itemCatalogo.create({
    data: {
      rubroId,
      descripcion: 'Pintura látex',
      unidad: 'm²',
      costoMo: '100.00',
      precioMo: '150.00',
      costoMat: '50.00',
      precioMat: '80.00',
    },
  });
}

afterEach(async () => {
  const deEllos = { presupuestoId: { in: presupuestos } };
  await prisma.aceptacion.deleteMany({ where: deEllos });
  await prisma.apertura.deleteMany({ where: deEllos });
  await prisma.solicitudCambios.deleteMany({ where: deEllos });
  await prisma.clausulaPresupuesto.deleteMany({ where: deEllos });
  await prisma.cuotaPlan.deleteMany({ where: deEllos });
  await prisma.partida.deleteMany({ where: deEllos });
  await prisma.ambientePresupuesto.deleteMany({ where: deEllos });
  // Primero las versiones nuevas (apuntan a la anterior).
  await prisma.presupuesto.deleteMany({
    where: { id: { in: presupuestos }, versionAnteriorId: { not: null } },
  });
  await prisma.presupuesto.deleteMany({ where: { id: { in: presupuestos } } });
  await prisma.itemCatalogo.deleteMany({ where: { rubroId: { in: rubros } } });
  await prisma.rubro.deleteMany({ where: { id: { in: rubros } } });
  await prisma.cliente.deleteMany({ where: { id: { in: clientes } } });
  await prisma.numeracionPresupuesto.deleteMany({
    where: { anio: { in: anios } },
  });
  clientes = [];
  presupuestos = [];
  rubros = [];
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('Modelo de catálogo y presupuestos (spec 003)', () => {
  it('un presupuesto nace en Borrador, versión 1, ARS, con id UUID v7', async () => {
    const p = await presupuesto();
    expect(p.estado).toBe('BORRADOR');
    expect(p.version).toBe(1);
    expect(p.moneda).toBe('ARS');
    expect(p.discriminaIva).toBe(false);
    expect(p.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
  });

  it('número y versión son únicos juntos (CA-5.4)', async () => {
    const p = await presupuesto();
    await expect(
      presupuesto({ numero: p.numero, version: 1 }),
    ).rejects.toSatisfy((e) => codigo(e) === 'P2002');
    await expect(
      presupuesto({ numero: p.numero, version: 2 }),
    ).resolves.toBeTruthy();
  });

  it('una versión se reemplaza una sola vez (plan §4.5)', async () => {
    const v1 = await presupuesto();
    await presupuesto({ versionAnteriorId: v1.id, version: 2 });
    await expect(
      presupuesto({ versionAnteriorId: v1.id, version: 2 }),
    ).rejects.toSatisfy((e) => codigo(e) === 'P2002');
  });

  it('el hash del token del link es único', async () => {
    const tokenHash = randomBytes(32).toString('hex');
    await presupuesto({ tokenHash });
    await expect(presupuesto({ tokenHash })).rejects.toSatisfy(
      (e) => codigo(e) === 'P2002',
    );
  });

  it('una obra se presupuesta solo en ARS; un encargo admite USD (CA-7.1)', async () => {
    await expect(
      presupuesto({ tipo: 'OBRA', moneda: 'USD' }),
    ).rejects.toSatisfy(esCheck);
    const e = await presupuesto({ tipo: 'ENCARGO', moneda: 'USD' });
    expect(e.moneda).toBe('USD');
  });

  it('guarda montos y cantidades como decimales exactos', async () => {
    const p = await presupuesto({ pctImprevistos: '7.5' });
    const r = await rubro();
    const amb = await prisma.ambientePresupuesto.create({
      data: { presupuestoId: p.id, nombre: 'Baño', orden: 1 },
    });
    const item = await prisma.itemPresupuesto.create({
      data: {
        ambienteId: amb.id,
        rubroId: r.id,
        descripcion: 'Revoque',
        unidad: 'm²',
        cantidad: '12.345',
        costoMo: '1234567.89',
        precioMo: '0.10',
        costoMat: '0.20',
        precioMat: '0.30',
        orden: 1,
      },
    });
    expect(item.cantidad.toString()).toBe('12.345');
    expect(item.costoMo.toFixed(2)).toBe('1234567.89');
    expect(item.precioMo.plus(item.costoMat).toString()).toBe('0.3');
    expect(p.pctImprevistos.toString()).toBe('7.5');
  });

  it('borrar un ambiente de un borrador borra sus ítems', async () => {
    const p = await presupuesto();
    const r = await rubro();
    const amb = await prisma.ambientePresupuesto.create({
      data: {
        presupuestoId: p.id,
        nombre: 'Cocina',
        orden: 1,
        items: {
          create: {
            rubroId: r.id,
            descripcion: 'Azulejos',
            unidad: 'm²',
            cantidad: '3',
            costoMo: '1',
            precioMo: '2',
            costoMat: '1',
            precioMat: '2',
            orden: 1,
          },
        },
      },
    });
    await prisma.ambientePresupuesto.delete({ where: { id: amb.id } });
    expect(
      await prisma.itemPresupuesto.count({ where: { ambienteId: amb.id } }),
    ).toBe(0);
  });

  it('un ítem del catálogo usado en un presupuesto no se puede borrar (CA-1.4)', async () => {
    const p = await presupuesto();
    const r = await rubro();
    const ic = await itemCatalogo(r.id);
    expect(ic.estado).toBe('ACTIVO');
    await prisma.ambientePresupuesto.create({
      data: {
        presupuestoId: p.id,
        nombre: 'Living',
        orden: 1,
        items: {
          create: {
            itemCatalogoId: ic.id,
            rubroId: r.id,
            descripcion: ic.descripcion,
            unidad: ic.unidad,
            cantidad: '1',
            costoMo: ic.costoMo,
            precioMo: ic.precioMo,
            costoMat: ic.costoMat,
            precioMat: ic.precioMat,
            orden: 1,
          },
        },
      },
    });
    await expect(
      prisma.itemCatalogo.delete({ where: { id: ic.id } }),
    ).rejects.toSatisfy(
      (e) => codigo(e) === 'P2003' || /foreign key/i.test(String(e)),
    );
  });

  it('el catálogo no admite montos negativos', async () => {
    const r = await rubro();
    await expect(
      prisma.itemCatalogo.create({
        data: {
          rubroId: r.id,
          descripcion: 'x',
          unidad: 'un',
          costoMo: '-1',
          precioMo: '0',
          costoMat: '0',
          precioMat: '0',
        },
      }),
    ).rejects.toSatisfy(esCheck);
  });

  it('partidas y cuotas tienen número único por presupuesto', async () => {
    const p = await presupuesto({ tipo: 'ENCARGO' });
    const partida = {
      presupuestoId: p.id,
      numero: 1,
      titulo: 'Mueble',
      costo: '1',
      precio: '2',
    };
    await prisma.partida.create({ data: partida });
    await expect(prisma.partida.create({ data: partida })).rejects.toSatisfy(
      (e) => codigo(e) === 'P2002',
    );
    const cuota = {
      presupuestoId: p.id,
      numero: 1,
      monto: '100',
      disparadorTipo: 'AL_ACEPTAR' as const,
    };
    await prisma.cuotaPlan.create({ data: cuota });
    await expect(prisma.cuotaPlan.create({ data: cuota })).rejects.toSatisfy(
      (e) => codigo(e) === 'P2002',
    );
  });

  it('una versión admite varias aceptaciones: partidas pendientes aceptadas después (RF-19, plan §6.1)', async () => {
    const p = await presupuesto();
    const aceptacion = {
      presupuestoId: p.id,
      version: 1,
      ip: '127.0.0.1',
      userAgent: 'test',
      terminosTexto: 'Acepto',
    };
    await prisma.aceptacion.create({ data: aceptacion });
    await prisma.aceptacion.create({ data: aceptacion });
    expect(
      await prisma.aceptacion.count({ where: { presupuestoId: p.id } }),
    ).toBe(2);
  });

  it('la numeración anual no repite ni salta números en concurrencia (plan §4)', async () => {
    const anio = 3000 + Math.floor(Math.random() * 5000);
    anios.push(anio);
    const siguiente = () =>
      prisma.$transaction(async (tx) => {
        const [fila] = await tx.$queryRaw<{ ultimo: number }[]>`
          INSERT INTO numeracion_presupuestos (anio, ultimo) VALUES (${anio}, 1)
          ON CONFLICT (anio) DO UPDATE SET ultimo = numeracion_presupuestos.ultimo + 1
          RETURNING ultimo`;
        return fila.ultimo;
      });
    const numeros = await Promise.all(Array.from({ length: 10 }, siguiente));
    expect([...numeros].sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
  });
});
