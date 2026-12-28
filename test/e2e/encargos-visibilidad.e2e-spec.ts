// Spec 014, T007: qué ve y qué hace cada perfil en encargos a terceros (regla
// 3, CA-1.2, CA-4.2, plan §6.8, Const. II y IV). Los seis perfiles, un
// contacto Completo y uno Solo lectura, el Diseñador de la obra y uno ajeno, y
// el cliente de otra obra. El cliente nunca recibe costo, margen, proveedor,
// pagos al proveedor ni ids internos; Administración no recibe costo ni margen;
// el Diseñador no recibe ningún monto. La Arquitecta cambia el proveedor del
// encargo sin tocar el presupuesto enviado (H2) y cada acción deja auditoría.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiEncargos, claves, PARTIDAS } from './apoyo/encargos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

/** Claves que el cliente (y sus contactos) nunca recibe (regla 3, plan §6.8). */
const PROHIBIDAS_CLIENTE = [
  'costo',
  'margen',
  'proveedor',
  'proveedorId',
  'pagosProveedor',
  'historial',
  'instalaciones',
  'subidoPor',
  'registradoPor',
  'recibidoPor',
  'usuarioId',
];

/** Claves de montos que el Diseñador nunca recibe (CA-4.2, H16). */
const PROHIBIDAS_DISENADOR = [
  'precio',
  'costo',
  'monto',
  'margen',
  'cuotas',
  'totales',
  'pagado',
  'saldo',
  'pagosProveedor',
  'proveedor',
];

/** Administración: ni costo ni margen (CA-1.2, CA-5.1). */
const PROHIBIDAS_ADMINISTRACION = ['costo', 'margen'];

describe('Visibilidad de encargos a terceros por perfil (plan §6.8)', () => {
  let ctx: Contexto;
  let api: ReturnType<typeof apiEncargos>;
  const s: Record<string, Sesion> = {};
  const ids: Record<string, string> = {};
  /** Ids que el cliente no debe ver en ninguna respuesta. */
  const internos: string[] = [];

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    s.adm = await sesionComo(ctx, 'ADMINISTRACION');
    s.arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiEncargos(ctx, s.arq, s.adm);

    const prov = await api.proveedorEnBase({
      nombre: `Marmolería ${randomUUID().slice(0, 6)}`,
    });
    ids.proveedor = prov.id;
    ids.proveedorNombre = prov.nombre;
    const e = await api.encargoPrincipal({
      proveedorId: prov.id,
      antesDeEnviar: async (p) => {
        const { res } = await api.subirPlanoPartida(p.partidas[0].id);
        if (res.status !== 204) throw new Error(`plano: ${res.status}`);
      },
    });
    ids.obra = e.obra.id;
    ids.encargo = e.encargo.id;
    ids.presupuesto = e.presupuesto.id;
    s.cliente = e.cliente;
    s.completo = (await api.contacto(e.ficha.id, 'COMPLETO')).sesion;
    s.lectura = (await api.contacto(e.ficha.id, 'SOLO_LECTURA')).sesion;
    s.dis = await sesionComo(ctx, 'DISENADOR');
    await ctx.prisma.obra.update({
      where: { id: e.obra.id },
      data: { disenadorId: s.dis.usuarioId, tieneDiseno: true },
    });
    s.disOtro = await sesionComo(ctx, 'DISENADOR');
    s.contratista = await sesionComo(ctx, 'CONTRATISTA');
    s.sis = await sesionComo(ctx, 'SISTEMA');
    s.otro = (await api.obraConCliente()).cliente;

    ids.plano = (await api.documento(e.encargo.id)).id;
    ids.espec = (
      await api.documento(e.encargo.id, {
        tipo: 'ESPECIFICACION',
        titulo: 'Herrajes',
      })
    ).id;
    ids.pago = (await api.pagoProveedor(e.encargo.id)).id;
    internos.push(ids.proveedor, ids.pago, s.adm.usuarioId, s.arq.usuarioId);
  });
  afterAll(() => ctx?.cerrar());

  /** Lista, detalle y presupuesto como los ve `quien`. */
  const respuestas = async (quien: Sesion) => [
    await api.lista(ids.obra, quien),
    await api.detalle(ids.encargo, quien),
  ];

  it('la Arquitecta ve todo: costo, margen, proveedor, pagos, instalación e historial', async () => {
    const v = await api.vista(ids.encargo, s.arq);
    const k = claves(v);
    for (const c of [
      'costo',
      'margen',
      'proveedor',
      'pagosProveedor',
      'instalaciones',
      'historial',
      'puedo',
    ])
      expect(k.has(c), c).toBe(true);
    expect(v.proveedor).toMatchObject({
      id: ids.proveedor,
      nombre: ids.proveedorNombre,
    });
  });

  it('el titular y sus contactos (Completo y Solo lectura) ven partidas aceptadas, precio, plan, pagado, saldo, fecha y documentos; nunca costo, margen, proveedor, pagos al proveedor ni ids internos (CA-1.2, CA-2.3)', async () => {
    for (const quien of [s.cliente, s.completo, s.lectura]) {
      for (const r of await respuestas(quien)) {
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        const k = claves(r.body);
        for (const c of PROHIBIDAS_CLIENTE) expect(k.has(c), c).toBe(false);
        const texto = JSON.stringify(r.body);
        for (const id of internos) expect(texto).not.toContain(id);
        expect(texto).not.toContain(ids.proveedorNombre);
      }
      const v = await api.vista(ids.encargo, quien);
      expect(v.partidas.map((p) => p.titulo)).toEqual(
        PARTIDAS.map((p) => p.titulo),
      );
      expect(v.partidas[0].precio).toBe(PARTIDAS[0].precio);
      expect(v.pagado).toEqual([{ moneda: 'USD', monto: '1750.00' }]);
      expect(v.saldo).toEqual([{ moneda: 'USD', monto: '1750.00' }]);
      expect(v.documentos.map((d) => d.id).sort()).toEqual(
        [ids.plano, ids.espec].sort(),
      );
      // Tampoco descarga el comprobante del pago al proveedor.
      expect((await api.comprobantePago(ids.pago, quien)).status).toBe(404);
    }
    // El presupuesto tampoco le muestra el proveedor (plan §6.3).
    const p = await api.get(`/presupuestos/${ids.presupuesto}`, s.cliente);
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    {
      expect(claves(p.body).has('proveedor')).toBe(false);
      expect(claves(p.body).has('costo')).toBe(false);
    }
  });

  it('Administración ve proveedor, precio, cobrado y pagos, sin costo ni margen, en la lista, el detalle y el presupuesto (CA-1.2, CA-5.1)', async () => {
    for (const r of await respuestas(s.adm)) {
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const k = claves(r.body);
      for (const c of PROHIBIDAS_ADMINISTRACION)
        expect(k.has(c), c).toBe(false);
    }
    const v = await api.vista(ids.encargo, s.adm);
    expect(v.proveedor).toMatchObject({ id: ids.proveedor });
    expect(v.pagosProveedor?.map((x) => x.id)).toEqual([ids.pago]);
    const p = await api.get(`/presupuestos/${ids.presupuesto}`, s.adm);
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    {
      expect(claves(p.body).has('costo')).toBe(false);
      expect(claves(p.body).has('proveedor')).toBe(false);
    }
  });

  it('el Diseñador de la obra ve partidas y documentos sin ningún monto, cuota ni proveedor; uno ajeno 404 (CA-4.2, H16)', async () => {
    for (const r of await respuestas(s.dis)) {
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const k = claves(r.body);
      for (const c of PROHIBIDAS_DISENADOR) expect(k.has(c), c).toBe(false);
    }
    const v = await api.vista(ids.encargo, s.dis);
    expect(v.partidas.map((p) => p.titulo)).toEqual(
      PARTIDAS.map((p) => p.titulo),
    );
    expect(v.partidas[0].plano).toMatchObject({ mime: 'application/pdf' });
    expect(v.documentos.map((d) => d.id).sort()).toEqual(
      [ids.plano, ids.espec].sort(),
    );
    for (const r of await respuestas(s.disOtro))
      expect(r.status, JSON.stringify(r.body)).toBe(404);
  });

  it('el contratista recibe 403 en la lista y el detalle (entra por su tarea), Sis 403 en todo, el cliente de otra obra 404 (plan §6.5, §6.8)', async () => {
    for (const r of await respuestas(s.contratista))
      esProblema(r, 403, 'SIN_PERMISO');
    for (const r of await respuestas(s.sis)) esProblema(r, 403, 'SIN_PERMISO');
    esProblema(
      await api.reprogramar(
        ids.encargo,
        { fecha: '2027-06-01', motivo: 'x' },
        s.sis,
      ),
      403,
      'SIN_PERMISO',
    );
    for (const r of await respuestas(s.otro)) expect(r.status).toBe(404);
    expect((await api.detalle(randomUUID(), s.arq)).status).toBe(404);
  });

  it('puedo sale del backend según el rol (Const. II)', async () => {
    expect((await api.vista(ids.encargo, s.arq)).puedo).toMatchObject({
      reprogramar: true,
      recibir: true,
      registrarPago: false,
      anularPago: false,
      marcarHito: false,
    });
    expect((await api.vista(ids.encargo, s.adm)).puedo).toMatchObject({
      reprogramar: true,
      recibir: true,
      registrarPago: true,
      anularPago: true,
      marcarHito: true,
    });
  });

  it('cambiar el proveedor: solo la Arquitecta, proveedor activo, no toca el presupuesto enviado y queda auditado (H2)', async () => {
    const nuevo = await api.proveedorEnBase();
    expect(
      (await api.cambiarProveedor(ids.encargo, nuevo.id, s.adm)).status,
    ).toBe(403);
    const inactivo = await api.proveedorEnBase();
    await ctx.prisma.proveedor.update({
      where: { id: inactivo.id },
      data: { estado: 'INACTIVO' },
    });
    esProblema(
      await api.cambiarProveedor(ids.encargo, inactivo.id),
      422,
      'PROVEEDOR_INACTIVO',
    );
    esProblema(
      await api.cambiarProveedor(ids.encargo, nuevo.id, s.arq, 99),
      409,
      'ENCARGO_MODIFICADO',
    );
    const r = await api.cambiarProveedor(ids.encargo, nuevo.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(
      (
        await ctx.prisma.encargo.findUniqueOrThrow({
          where: { id: ids.encargo },
        })
      ).proveedorId,
    ).toBe(nuevo.id);
    expect(
      (
        await ctx.prisma.presupuesto.findUniqueOrThrow({
          where: { id: ids.presupuesto },
        })
      ).proveedorId,
    ).toBe(ids.proveedor);
    expect(
      (await api.auditoria(ids.encargo)).find(
        (x) => x.accion === 'ENCARGO_PROVEEDOR_CAMBIADO',
      ),
    ).toMatchObject({
      entidad: 'encargo',
      usuarioId: s.arq.usuarioId,
      obraId: ids.obra,
      ip: expect.any(String),
    });
    // Restaura el proveedor original para los demás tests del archivo.
    expect(
      (await api.cambiarProveedor(ids.encargo, ids.proveedor)).status,
    ).toBe(200);
  });

  it('cada acción deja su fila de auditoría con usuario, obra e IP (Const. IV)', async () => {
    const porEncargo = (await api.auditoria(ids.encargo)).map((x) => x.accion);
    expect(porEncargo).toEqual(
      expect.arrayContaining([
        'ENCARGO_ACTIVADO',
        'ENCARGO_PROVEEDOR_CAMBIADO',
      ]),
    );
    for (const [id, accion, usuario] of [
      [ids.plano, 'ENCARGO_DOCUMENTO_SUBIDO', s.arq.usuarioId],
      [ids.espec, 'ENCARGO_DOCUMENTO_SUBIDO', s.arq.usuarioId],
      [ids.pago, 'ENCARGO_PAGO_PROVEEDOR', s.adm.usuarioId],
    ] as const) {
      const filas = (await api.auditoria(id)).filter(
        (x) => x.accion === accion,
      );
      expect(filas, `${accion} ${id}`).toHaveLength(1);
      expect(filas[0]).toMatchObject({
        usuarioId: usuario,
        obraId: ids.obra,
        ip: expect.any(String),
      });
    }
  });
});
