// Spec 014, T004: activación del encargo (regla 1, RF-2, H1, H13, plan §6.4).
// El encargo nace EN_FABRICACION al validarse el anticipo: el principal con
// `obra.creada` y el adicional con `cobros.adicional-validado` (con la obra
// del mismo cliente). Copia moneda, título, proveedor y plazo, y calcula la
// fecha estimada en días corridos desde la acreditación (regla 4) o la fija;
// sin plazo queda "a confirmar". Idempotente; los casos que no aplican no
// dejan errores ni dead letters (N-031) y la seña de la 004 sigue igual.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiEncargos, type ListaEncargos, PARTIDAS } from './apoyo/encargos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const ESPERA_NEGATIVA_MS = 1_500;
const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

describe('Encargos: activación al validarse el anticipo (RF-2, regla 1)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiEncargos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiEncargos(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('principal: al validar la seña nace la obra y el encargo EN_FABRICACION con fecha = acreditación + N días corridos (CA-2.2, regla 4)', async () => {
    const prov = await api.proveedorEnBase();
    const e = await api.encargoPrincipal({
      moneda: 'USD',
      objeto: 'Amoblamiento de cocina',
      proveedorId: prov.id,
      plazo: { dias: 10 },
      fechaAcreditacion: '2026-12-28',
    });
    expect(e.encargo).toMatchObject({
      obraId: e.obra.id,
      esAdicional: false,
      proveedorId: prov.id,
      moneda: 'USD',
      titulo: 'Amoblamiento de cocina',
      plazoDias: 10,
      plazoFecha: null,
      estado: 'EN_FABRICACION',
      entregadoEn: null,
    });
    // 28/12 + 10 días corridos = 7/1, sin saltar feriados.
    expect(api.dia(e.encargo.fechaAnticipo)).toBe('2026-12-28');
    expect(api.dia(e.encargo.fechaEstimada)).toBe('2027-01-07');
    expect(api.dia(e.encargo.fechaEntrega)).toBe('2027-01-07');

    const historial = await ctx.prisma.cambioEncargo.findMany({
      where: { encargoId: e.encargo.id },
    });
    expect(historial).toEqual([
      expect.objectContaining({
        de: null,
        a: 'EN_FABRICACION',
        usuarioId: null,
      }),
    ]);
    expect((await api.auditoria(e.encargo.id))[0]).toMatchObject({
      accion: 'ENCARGO_ACTIVADO',
      entidad: 'encargo',
      usuarioId: null,
      obraId: e.obra.id,
    });
    const aviso = await api.esperarEmail(
      e.usuario.email,
      'ENCARGO_EN_FABRICACION',
      'encargoId',
      e.encargo.id,
    );
    expect(aviso.datos).toMatchObject({
      obraId: e.obra.id,
      titulo: 'Amoblamiento de cocina',
      fechaEstimada: '2027-01-07',
    });
    expect(JSON.stringify(aviso.datos)).not.toContain(prov.nombre);
    expect(
      (await api.eventos('encargos.activado')).filter(
        (x) => x.encargoId === e.encargo.id,
      ),
    ).toEqual([
      { obraId: e.obra.id, encargoId: e.encargo.id, usuarioId: null },
    ]);
  });

  it('la obra lista su encargo y el detalle trae plazo, fechas y proveedor para la Arquitecta (CA-2.2, plan §6.5)', async () => {
    const e = await api.encargoPrincipal({ plazo: { dias: 10 } });
    const r = await api.lista(e.obra.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const l = r.body as ListaEncargos;
    expect(l.obra).toMatchObject({
      id: e.obra.id,
      estado: 'PENDIENTE_DE_INICIO',
    });
    expect(l.encargos.map((x) => x.id)).toEqual([e.encargo.id]);
    const v = await api.vista(e.encargo.id);
    expect(v).toMatchObject({
      id: e.encargo.id,
      esAdicional: false,
      presupuesto: { id: e.presupuesto.id },
      estado: 'EN_FABRICACION',
      plazo: { dias: 10 },
      fechaAnticipo: e.fechaAcreditacion,
      fechaEstimada: api.dia(e.encargo.fechaEstimada),
      entrega: { fecha: api.dia(e.encargo.fechaEntrega) },
    });
  });

  it('aceptación por partida: el encargo muestra solo las aceptadas, el plan se aplica sobre lo aceptado y el margen presupuestado es de esas (CA-2.1, H4)', async () => {
    // Acepta la cocina y el módulo de heladera (1.000 + 500), no los placares.
    const e = await api.encargoPrincipal({ aceptar: [0, 2] });
    const v = await api.vista(e.encargo.id);
    expect(v.partidas.map((p) => p.titulo)).toEqual([
      PARTIDAS[0].titulo,
      PARTIDAS[2].titulo,
    ]);
    expect(v.totales?.precio).toBe('1500.00');
    // Plan 50/30/20 sobre 1.500.
    expect(v.cuotas?.map((c) => c.monto)).toEqual([
      '750.00',
      '450.00',
      '300.00',
    ]);
    expect(v.margen?.presupuestado).toMatchObject({
      precio: '1500.00',
      costo: '1000.00',
      monto: '500.00',
      porcentaje: '33.33',
    });
    const cliente = await api.vista(e.encargo.id, e.cliente);
    expect(cliente.partidas.map((p) => p.titulo)).toEqual([
      PARTIDAS[0].titulo,
      PARTIDAS[2].titulo,
    ]);
  });

  it('plazo fijo: la fecha estimada es la del presupuesto (H3)', async () => {
    const e = await api.encargoPrincipal({ plazo: { fecha: '2027-02-15' } });
    expect(e.encargo).toMatchObject({ plazoDias: null });
    expect(api.dia(e.encargo.plazoFecha)).toBe('2027-02-15');
    expect(api.dia(e.encargo.fechaEstimada)).toBe('2027-02-15');
    expect(api.dia(e.encargo.fechaEntrega)).toBe('2027-02-15');
  });

  it('sin plazo ni proveedor: nace igual, con la fecha a confirmar (H2, H3)', async () => {
    const e = await api.encargoPrincipal({ plazo: null, proveedorId: null });
    expect(e.encargo).toMatchObject({
      proveedorId: null,
      plazoDias: null,
      plazoFecha: null,
      fechaEstimada: null,
      fechaEntrega: null,
    });
    const aviso = await api.esperarEmail(
      e.usuario.email,
      'ENCARGO_EN_FABRICACION',
      'encargoId',
      e.encargo.id,
    );
    expect(aviso.datos.fechaEstimada).toBeNull();
    const v = await api.vista(e.encargo.id, e.cliente);
    expect(v).toMatchObject({ fechaEstimada: null, entrega: { fecha: null } });
  });

  it('adicional: al validar su anticipo nace el encargo de la obra existente, es_adicional (CA-2.2, regla 1)', async () => {
    const e = await api.encargoAdicional({
      moneda: 'ARS',
      plazo: { dias: 20 },
      fechaAcreditacion: '2026-12-08',
    });
    expect(e.encargo).toMatchObject({
      obraId: e.obra.id,
      esAdicional: true,
      moneda: 'ARS',
      estado: 'EN_FABRICACION',
    });
    expect(api.dia(e.encargo.fechaEstimada)).toBe('2026-12-28');
    const l = (await api.lista(e.obra.id)).body as ListaEncargos;
    expect(l.encargos.map((x) => x.id)).toEqual([e.encargo.id]);
    expect((await api.vista(e.encargo.id)).esAdicional).toBe(true);
  });

  it('el reintento del adicional-validado, aun en paralelo, no crea otro encargo (idempotencia)', async () => {
    const e = await api.encargoAdicional();
    const payload = {
      presupuestoId: e.presupuesto.id,
      obraId: e.obra.id,
      cuotaId: e.cuotas[0].id,
    };
    await Promise.all([
      api.republicar(
        'cobros.adicional-validado',
        `adicional-${e.presupuesto.id}`,
        payload,
      ),
      api.republicar(
        'cobros.adicional-validado',
        `adicional-${e.presupuesto.id}`,
        payload,
      ),
    ]);
    await esperarA(
      async () =>
        (await api.retenidos(`adicional-${e.presupuesto.id}`)) === 0 &&
        ctx.publicados.filter(
          (m) =>
            m.topic === 'cobros.adicional-validado' &&
            (m.payload as { presupuestoId: string }).presupuestoId ===
              e.presupuesto.id,
        ).length >= 3,
      { timeoutMs: 10_000 },
    );
    expect(
      await ctx.prisma.encargo.count({
        where: { presupuestoId: e.presupuesto.id },
      }),
    ).toBe(1);
    expect(
      await api.muertos('cobros.adicional-validado', e.presupuesto.id),
    ).toEqual([]);
  });

  it('adicional con la obra de otro cliente o inexistente: sin encargo y sin dead letters; la seña de la 004 sigue igual (H13, sena.e2e-spec)', async () => {
    const ajena = await api.obraConCliente();
    const otro = await api.obraConCliente();
    const a = await api.armarAdicional(ajena.obra.id, otro);
    const inexistente = randomUUID();
    const b = await api.armarAdicional(inexistente, otro);
    for (const [p, obraId] of [
      [a.presupuesto.id, ajena.obra.id],
      [b.presupuesto.id, inexistente],
    ] as const) {
      // El evento de la 004 sale como siempre (sena.e2e-spec).
      const ev = await esperarA(async () =>
        (await api.eventos('cobros.adicional-validado')).find(
          (x) => x.presupuestoId === p,
        ),
      );
      expect(ev).toMatchObject({ presupuestoId: p, obraId });
    }
    await dormir(ESPERA_NEGATIVA_MS);
    for (const p of [a.presupuesto.id, b.presupuesto.id]) {
      expect(
        await ctx.prisma.encargo.findUnique({ where: { presupuestoId: p } }),
      ).toBeNull();
      expect(await api.muertos('cobros.adicional-validado', p)).toEqual([]);
      expect(await api.retenidos(`adicional-${p}`)).toBe(0);
    }
    expect(
      await ctx.prisma.encargo.count({ where: { obraId: ajena.obra.id } }),
    ).toBe(0);
  });

  it('una obra de tipo OBRA no crea encargo ni retiene los eventos de la obra (riesgo §10)', async () => {
    const o = await api.obraConCliente();
    await esperarA(
      async () => (await api.retenidos(`obra-${o.obra.id}`)) === 0,
      { timeoutMs: 10_000 },
    );
    expect(
      await ctx.prisma.encargo.findUnique({
        where: { presupuestoId: o.presupuesto.id },
      }),
    ).toBeNull();
    // El consumidor `encargos` corrió sin error: la clave quedó libre.
    expect(await api.muertos('obra.creada', o.presupuesto.id)).toEqual([]);
    // Y el encargo principal sí nace en otra obra (control positivo).
    const e = await api.encargoPrincipal();
    expect(e.encargo.obraId).toBe(e.obra.id);
  });

  it('el cliente ve lo pagado y el saldo en la moneda del encargo, exactos e iguales a su estado de cuenta (CA-2.3, regla 2)', async () => {
    const e = await api.encargoPrincipal({
      moneda: 'USD',
      partidas: [
        { titulo: 'Estante', precio: '0.10', costo: '0.05' },
        { titulo: 'Repisa', precio: '0.20', costo: '0.05' },
      ],
      plan: [
        { numero: 1, porcentaje: '50', disparadorTipo: 'AL_ACEPTAR' },
        {
          numero: 2,
          porcentaje: '50',
          disparadorTipo: 'HITO_EVENTO',
          disparadorValor: { hito: 'Contra entrega' },
        },
      ],
    });
    const v = await api.vista(e.encargo.id, e.cliente);
    expect(v.pagado).toEqual([{ moneda: 'USD', monto: '0.15' }]);
    expect(v.saldo).toEqual([{ moneda: 'USD', monto: '0.15' }]);
    const cuenta = await api.get('/estado-de-cuenta', e.cliente);
    expect(cuenta.status, JSON.stringify(cuenta.body)).toBe(200);
    expect(cuenta.body.saldos).toEqual([
      { moneda: 'USD', total: '0.30', pagado: '0.15', pendiente: '0.15' },
    ]);
  });
});
