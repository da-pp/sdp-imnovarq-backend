// T004 (spec 005, RF-1, RF-2): la seña validada crea la obra en Pendiente de
// inicio, con la ficha prellenada desde el relevamiento y el checklist por
// ambiente; un reintento del evento no crea otra.
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiCobros } from './apoyo/cobros.js';
import { crearClienteConCuenta } from './apoyo/datos.js';
import { eventosOutbox } from './apoyo/presupuestos.js';
import { apiObras } from './apoyo/obras.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import { hoyEnArgentina } from '../../src/modules/cobros/disparadores/fechas.js';
import { CreacionObras } from '../../src/modules/obras/creacion/creacion.service.js';
import {
  DOCUMENTOS,
  type DocumentosPort,
} from '../../src/modules/obras/puertos/puertos.js';

describe('Creación de la obra por la seña (RF-1)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCobros>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCobros(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  const obraDe = (presupuestoId: string) =>
    esperarA(() =>
      ctx.prisma.obra.findUnique({
        where: { presupuestoId },
        include: {
          ficha: true,
          checklist: { orderBy: [{ ambiente: 'asc' }, { createdAt: 'asc' }] },
          cambiosEstado: true,
        },
      }),
    );

  /** Presupuesto del relevamiento dado, aceptado por el cliente y con la seña pagada. */
  async function conSenaPagada(
    datos: Record<string, unknown>,
    ficha: { id: string },
    cliente: Sesion,
  ) {
    const p = await api.obraLista({ clienteId: ficha.id, ...datos });
    const { token } = await api.enviar(p.id);
    const r = await api.publico.aceptar(
      token,
      { aceptaTerminos: true },
      cliente.auth,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const [sena] = await api.esperarCuotas(p.id);
    await api.pagar(adm, cliente, sena);
    return { p, sena };
  }

  it('crea la obra con la ficha del relevamiento, el checklist y el registro de alta (CA-1.1, CA-2.2, CA-1.3)', async () => {
    const { usuario, ficha } = await crearClienteConCuenta(ctx);
    const cliente = await iniciarSesion(ctx, usuario.email);
    const relevamiento = await ctx.prisma.relevamiento.create({
      data: {
        clienteId: ficha.id,
        direccion: 'Av. Cabildo 1234, Belgrano',
        tipoInmueble: 'CASA',
        piso: 'PB',
        ascensor: false,
        superficieTotal: '120.50',
        superficieIntervenir: '45.00',
        estructura: 'Hormigón',
        estadoPrevio: 'Bueno',
        servicios: { agua: true, luz: true, gas: false },
        acopio: 'Garage',
        reglamento: { ruido: 'Lun a vie 9 a 18' },
        ambientes: {
          create: [
            { tipo: 'COCINA' },
            { tipo: 'BANO', nombre: 'Baño principal' },
          ],
        },
      },
    });
    const { p } = await conSenaPagada(
      { origen: { tipo: 'RELEVAMIENTO', relevamientoId: relevamiento.id } },
      ficha,
      cliente,
    );

    const obra = await obraDe(p.id);
    expect(obra).toMatchObject({
      nombre: 'Casa Belgrano',
      clienteId: ficha.id,
      estado: 'PENDIENTE_DE_INICIO',
      tieneDiseno: false,
      disenadorId: null,
      mesesGarantia: 12,
    });
    expect(obra.ficha).toMatchObject({
      direccion: 'Av. Cabildo 1234, Belgrano',
      tipoInmueble: 'CASA',
      piso: 'PB',
      ascensor: false,
      estructura: 'Hormigón',
      estadoPrevio: 'Bueno',
      servicios: { agua: true, luz: true, gas: false },
      acopio: 'Garage',
      reglamento: { ruido: 'Lun a vie 9 a 18' },
    });
    expect(obra.ficha!.superficieTotal!.toFixed(2)).toBe('120.50');
    expect(obra.checklist.map((i) => [i.ambiente, i.concepto])).toEqual([
      ['Cocina', 'Heladera'],
      ['Cocina', 'Horno'],
      ['Cocina', 'Microondas'],
      ['Cocina', 'Extractor'],
      ['Cocina', 'Lavarropas'],
      ['Cocina', 'Calefón'],
    ]);
    // CA-4.1: cada ítem con su fecha límite, a OBRAS_CHECKLIST_DIAS de hoy.
    const limite = obra.checklist[0].fechaLimite!;
    const hoy = hoyEnArgentina(ctx.dobles.reloj.ahora());
    expect(limite.getTime() - hoy.getTime()).toBe(14 * 86_400_000);
    expect(obra.checklist.every((i) => i.estado === 'PENDIENTE')).toBe(true);
    expect(obra.cambiosEstado).toEqual([
      expect.objectContaining({
        de: null,
        a: 'PENDIENTE_DE_INICIO',
        usuarioId: null,
      }),
    ]);
    const creadas = (await eventosOutbox(ctx, 'obra.creada')).filter(
      (e) => e.obraId === obra.id,
    );
    expect(creadas).toEqual([
      { obraId: obra.id, presupuestoId: p.id, clienteId: ficha.id },
    ]);
  });

  it('sin relevamiento: el nombre y la ficha salen de la dirección del presupuesto', async () => {
    const { usuario, ficha } = await crearClienteConCuenta(ctx);
    const cliente = await iniciarSesion(ctx, usuario.email);
    const { p } = await conSenaPagada(
      { direccion: 'Juramento 2100' },
      ficha,
      cliente,
    );
    const obra = await obraDe(p.id);
    expect(obra.nombre).toBe('Obra Juramento');
    expect(obra.ficha).toMatchObject({
      direccion: 'Juramento 2100',
      tipoInmueble: null,
    });
    expect(obra.checklist).toEqual([]);
  });

  it('el reintento del evento, aun en paralelo, no crea otra obra (idempotencia)', async () => {
    const { usuario, ficha } = await crearClienteConCuenta(ctx);
    const cliente = await iniciarSesion(ctx, usuario.email);
    const relevamiento = await ctx.prisma.relevamiento.create({
      data: {
        clienteId: ficha.id,
        direccion: 'Ciudad de la Paz 500',
        ambientes: { create: [{ tipo: 'COCINA' }] },
      },
    });
    const { p, sena } = await conSenaPagada(
      { origen: { tipo: 'RELEVAMIENTO', relevamientoId: relevamiento.id } },
      ficha,
      cliente,
    );
    const obra = await obraDe(p.id);
    const creacion = ctx.app.get(CreacionObras);
    const evento = { presupuestoId: p.id, cuotaId: sena.id };
    await Promise.all([
      creacion.alValidarSena(evento),
      creacion.alValidarSena(evento),
    ]);
    expect(
      await ctx.prisma.obra.count({ where: { presupuestoId: p.id } }),
    ).toBe(1);
    expect(
      await ctx.prisma.itemChecklist.count({ where: { obraId: obra.id } }),
    ).toBe(6);
    expect(
      await ctx.prisma.cambioEstadoObra.count({ where: { obraId: obra.id } }),
    ).toBe(1);
  });

  it('pide las carpetas de documentos y la propuesta de tareas (CA-1.2, CA-1.3, T034)', async () => {
    const documentos = vi.spyOn(
      ctx.app.get<DocumentosPort>(DOCUMENTOS),
      'alCrearObra',
    );
    try {
      const { obra, presupuesto } = await apiObras(ctx, arq, adm).obraCreada();
      expect(documentos).toHaveBeenCalledWith(
        expect.objectContaining({
          obraId: obra.id,
          presupuestoId: presupuesto.id,
        }),
      );
      // CA-1.3: la propuesta de tareas la arma la 006 con obra.creada.
      expect(
        await esperarA(() =>
          ctx.prisma.cronograma.findUnique({ where: { obraId: obra.id } }),
        ),
      ).toBeTruthy();
      expect(
        await ctx.prisma.tarea.count({ where: { obraId: obra.id } }),
      ).toBeGreaterThan(0);
    } finally {
      documentos.mockRestore();
    }
  });

  it('la garantía sale de las variables del presupuesto (plan §6.1, T034)', async () => {
    const { obra } = await apiObras(ctx, arq, adm).obraCreada(
      {},
      { variables: { meses_garantia: 24 } },
    );
    expect(obra.mesesGarantia).toBe(24);
    const { obra: otra } = await apiObras(ctx, arq, adm).obraCreada(
      {},
      { variables: { meses_garantia: 'x' } },
    );
    expect(otra.mesesGarantia).toBe(12);
  });
});
