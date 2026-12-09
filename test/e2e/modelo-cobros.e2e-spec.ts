import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { siguienteNumeroDe } from '../../src/modules/numeracion/numeracion.js';

// T001 (spec 004): restricciones del modelo de cobros que viven en la base
// (plan §5): montos positivos, una cuota por número, un pago por cuota
// (D-008), rechazo y anulación con motivo, numeración única.
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

// La base es compartida con otros e2e: cada test borra lo que creó.
let clientes: string[] = [];
let presupuestos: string[] = [];
let cuentas: string[] = [];
let numeros: string[] = [];

const codigo = (p: unknown) => (p as { code?: string }).code;
// Violación de un CHECK: Prisma no la mapea a un código propio.
const esCheck = (e: unknown) =>
  /23514|check constraint/i.test(String((e as Error).message));

async function presupuesto() {
  const c = await prisma.cliente.create({
    data: { nombre: 'Ana', apellido: 'Paz', email: `c-${randomUUID()}@p.com` },
  });
  clientes.push(c.id);
  const p = await prisma.presupuesto.create({
    data: {
      numero: `PRE-2099-${randomUUID().slice(0, 8)}`,
      clienteId: c.id,
      tipo: 'OBRA',
      objeto: 'Reforma de baño',
      direccion: 'Calle 123',
      vigenciaDias: 7,
      estado: 'ACEPTADO',
    },
  });
  presupuestos.push(p.id);
  return p;
}

async function cuota(datos: { numero?: number; monto?: string } = {}) {
  const p = await presupuesto();
  return prisma.cuota.create({
    data: {
      presupuestoId: p.id,
      numero: datos.numero ?? 1,
      concepto: 'Seña',
      monto: datos.monto ?? '1000.00',
      moneda: 'ARS',
      disparadorTipo: 'AL_ACEPTAR',
      esSena: true,
    },
  });
}

const comprobante = (cuotaId: string, datos: Record<string, unknown> = {}) =>
  prisma.comprobante.create({
    data: {
      cuotaId,
      subidoPorId: randomUUID(),
      montoDeclarado: '1000.00',
      fecha: new Date('2026-12-08'),
      archivoId: randomUUID(),
      ...datos,
    },
  });

const pago = (cuotaId: string) =>
  prisma.pago.create({
    data: {
      cuotaId,
      monto: '1000.00',
      moneda: 'ARS',
      medio: 'TRANSFERENCIA',
      fechaAcreditacion: new Date('2026-12-08'),
      registradoPorId: randomUUID(),
    },
  });

async function recibo(pagoId: string, datos: Record<string, unknown> = {}) {
  const numero = `REC-2099-${randomUUID().slice(0, 8)}`;
  numeros.push(numero);
  return prisma.recibo.create({
    data: { numero, pagoId, emitidoPorId: randomUUID(), ...datos },
  });
}

afterEach(async () => {
  const cuotas = { cuota: { presupuestoId: { in: presupuestos } } };
  await prisma.recibo.deleteMany({ where: { pago: cuotas } });
  await prisma.pago.deleteMany({ where: cuotas });
  await prisma.comprobante.deleteMany({ where: cuotas });
  await prisma.cuota.deleteMany({
    where: { presupuestoId: { in: presupuestos } },
  });
  await prisma.cambioPlan.deleteMany({
    where: { presupuestoId: { in: presupuestos } },
  });
  await prisma.presupuesto.deleteMany({ where: { id: { in: presupuestos } } });
  await prisma.cliente.deleteMany({ where: { id: { in: clientes } } });
  await prisma.cuentaBancariaEstudio.deleteMany({
    where: { id: { in: cuentas } },
  });
  await prisma.secuenciaNumeracion.deleteMany({ where: { anio: 2099 } });
  clientes = [];
  presupuestos = [];
  cuentas = [];
  numeros = [];
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('Modelo de cobros (spec 004)', () => {
  it('una cuota por número dentro del presupuesto', async () => {
    const c = await cuota();
    await expect(
      prisma.cuota.create({
        data: {
          presupuestoId: c.presupuestoId,
          numero: 1,
          concepto: 'Otra',
          monto: '10.00',
          moneda: 'ARS',
          disparadorTipo: 'FECHA',
        },
      }),
    ).rejects.toSatisfy((e) => codigo(e) === 'P2002');
  });

  it('nace Programada, sin pagar, con la versión del control optimista en 0', async () => {
    const c = await cuota();
    expect(c).toMatchObject({ estado: 'PROGRAMADA', version: 0 });
  });

  it('los montos son positivos', async () => {
    await expect(cuota({ monto: '0' })).rejects.toSatisfy(esCheck);
    const c = await cuota();
    await expect(comprobante(c.id, { montoDeclarado: '0' })).rejects.toSatisfy(
      esCheck,
    );
  });

  it('un comprobante rechazado lleva motivo, y solo él', async () => {
    const c = await cuota();
    await expect(comprobante(c.id, { estado: 'RECHAZADO' })).rejects.toSatisfy(
      esCheck,
    );
    await expect(
      comprobante(c.id, { motivoRechazo: 'Ilegible' }),
    ).rejects.toSatisfy(esCheck);
    await expect(
      comprobante(c.id, { estado: 'RECHAZADO', motivoRechazo: 'Ilegible' }),
    ).resolves.toMatchObject({ estado: 'RECHAZADO' });
  });

  it('sin pagos parciales: un solo pago por cuota (D-008)', async () => {
    const c = await cuota();
    await pago(c.id);
    await expect(pago(c.id)).rejects.toSatisfy((e) => codigo(e) === 'P2002');
  });

  it('el número del recibo es único y anularlo exige motivo, fecha y quién', async () => {
    const c = await cuota();
    const p = await pago(c.id);
    const r = await recibo(p.id);
    await expect(
      prisma.recibo.create({
        data: { numero: r.numero, pagoId: p.id, emitidoPorId: randomUUID() },
      }),
    ).rejects.toSatisfy((e) => codigo(e) === 'P2002');
    await expect(
      prisma.recibo.update({
        where: { id: r.id },
        data: { estado: 'ANULADO', motivoAnulacion: 'Monto mal cargado' },
      }),
    ).rejects.toSatisfy(esCheck);
    await expect(
      prisma.recibo.update({
        where: { id: r.id },
        data: {
          estado: 'ANULADO',
          motivoAnulacion: 'Monto mal cargado',
          anuladoEn: new Date(),
          anuladoPorId: randomUUID(),
        },
      }),
    ).resolves.toMatchObject({ estado: 'ANULADO' });
  });

  it('una cuenta del estudio tiene CBU o alias', async () => {
    const base = {
      moneda: 'USD' as const,
      banco: 'Banco Nación',
      titular: 'Innovarq',
      cuit: '30-12345678-9',
    };
    await expect(
      prisma.cuentaBancariaEstudio.create({ data: base }),
    ).rejects.toSatisfy(esCheck);
    const c = await prisma.cuentaBancariaEstudio.create({
      data: { ...base, alias: 'innovarq.usd' },
    });
    cuentas.push(c.id);
    expect(c.activa).toBe(true);
  });

  it('la secuencia de numeración es única por tipo y año', async () => {
    await prisma.secuenciaNumeracion.create({
      data: { tipo: 'REC', anio: 2099, ultimo: 1 },
    });
    await expect(
      prisma.secuenciaNumeracion.create({
        data: { tipo: 'REC', anio: 2099, ultimo: 2 },
      }),
    ).rejects.toSatisfy((e) => codigo(e) === 'P2002');
  });

  // T002: REC-AAAA-NNNN correlativo, sin repetidos con pedidos simultáneos.
  it('numera los recibos REC-AAAA-NNNN sin huecos ni repetidos', async () => {
    const numeros = await Promise.all(
      Array.from({ length: 12 }, () =>
        prisma.$transaction((tx) => siguienteNumeroDe(tx, 'REC', 2099)),
      ),
    );
    expect([...numeros].sort()).toEqual(
      Array.from(
        { length: 12 },
        (_, i) => `REC-2099-${String(i + 1).padStart(4, '0')}`,
      ),
    );
  });
});
