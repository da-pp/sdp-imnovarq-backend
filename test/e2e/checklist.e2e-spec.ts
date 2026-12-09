// T007 (spec 005, RF-4): la Arquitecta arma el checklist, el cliente lo
// completa desde el portal (con foto opcional), se le recuerda antes de la
// fecha límite y la 008 consulta si un ambiente está completo.
import { randomUUID } from 'node:crypto';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { PNG } from './apoyo/cobros.js';
import { crearUsuario } from './apoyo/datos.js';
import { apiObras } from './apoyo/obras.js';
import { crearContacto } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  hoyEnArgentina,
  masDias,
} from '../../src/modules/cobros/disparadores/fechas.js';
import { RecordatoriosChecklist } from '../../src/modules/obras/checklist/checklist.service.js';
import {
  CHECKLIST_COMPLETO,
  type ChecklistCompletoPort,
} from '../../src/modules/obras/checklist/checklist.service.js';

const API = '/api/v1';

describe('Checklist de datos del cliente (RF-4)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let cliente: Sesion;
  let emailCliente: string;
  let api: ReturnType<typeof apiObras>;
  let obraId: string;
  let fichaId: string;

  const ruta = (r = '') => `${API}/obras/${obraId}/checklist${r}`;
  const get = (s: Sesion, r = '') => ctx.http().get(ruta(r)).set(s.auth);
  const items = async () =>
    (await get(arq)).body as {
      id: string;
      ambiente: string;
      concepto: string;
      estado: string;
      fechaLimite: string | null;
    }[];
  const completar = (
    s: Sesion,
    itemId: string,
    campos: Record<string, string>,
    foto = false,
  ) => {
    let r = ctx
      .http()
      .patch(ruta(`/${itemId}/completar`))
      .set(s.auth);
    for (const [k, v] of Object.entries(campos)) r = r.field(k, v);
    if (foto)
      r = r.attach('foto', PNG, {
        filename: 'heladera.png',
        contentType: 'image/png',
      });
    return r;
  };

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiObras(ctx, arq, adm);
    const o = await api.obraCreada();
    obraId = o.obra.id;
    cliente = o.cliente;
    emailCliente = o.usuario.email;
    fichaId = o.ficha.id;
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('la Arquitecta ve el checklist generado con la obra (CA-4.1)', async () => {
    const r = await get(arq);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.map((i: { concepto: string }) => i.concepto)).toEqual([
      'Heladera',
      'Horno',
      'Microondas',
      'Extractor',
      'Lavarropas',
      'Calefón',
    ]);
    expect(r.body[0]).toMatchObject({
      ambiente: 'Cocina',
      medidas: null,
      modelo: null,
      estado: 'PENDIENTE',
      foto: false,
      completadoEn: null,
    });
    expect(r.body[0].fechaLimite).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('agrega (idempotente), edita y quita ítems (CA-4.1)', async () => {
    const id = randomUUID();
    const alta = {
      id,
      ambiente: 'Baño principal',
      concepto: 'Termotanque',
      fechaLimite: '2031-01-10',
    };
    const r = await ctx.http().post(ruta()).set(arq.auth).send(alta);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      id,
      ambiente: 'Baño principal',
      estado: 'PENDIENTE',
    });
    expect(
      (await ctx.http().post(ruta()).set(arq.auth).send(alta)).status,
    ).toBe(200);
    const otro = await ctx
      .http()
      .post(ruta())
      .set(arq.auth)
      .send({ ...alta, concepto: 'Calefón' });
    expect(otro.status).toBe(409);
    expect(otro.body.codigo).toBe('ID_EN_USO');

    const e = await ctx
      .http()
      .patch(ruta(`/${id}`))
      .set(arq.auth)
      .send({ modelo: 'Rheem 80 l', fechaLimite: '2031-01-20' });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect(e.body).toMatchObject({
      modelo: 'Rheem 80 l',
      fechaLimite: '2031-01-20',
    });

    expect(
      (
        await ctx
          .http()
          .delete(ruta(`/${id}`))
          .set(arq.auth)
      ).status,
    ).toBe(204);
    expect((await items()).some((i) => i.id === id)).toBe(false);
    expect(
      (
        await ctx
          .http()
          .delete(ruta(`/${id}`))
          .set(arq.auth)
      ).status,
    ).toBe(404);
  });

  it('el cliente completa un ítem con foto (CA-4.2)', async () => {
    const heladera = (await items())[0];
    expect((await completar(cliente, heladera.id, {})).status).toBe(400);
    const r = await completar(
      cliente,
      heladera.id,
      { medidas: '70 × 65 × 180 cm', modelo: 'Whirlpool WRM45' },
      true,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      estado: 'COMPLETO',
      medidas: '70 × 65 × 180 cm',
      modelo: 'Whirlpool WRM45',
      foto: true,
    });
    expect(r.body.completadoEn).toBeTruthy();
    const foto = await ctx
      .http()
      .get(ruta(`/${heladera.id}/foto`))
      .set(arq.auth);
    expect(foto.status).toBe(200);
    expect(foto.headers['content-type']).toContain('image/png');
    expect(
      (
        await ctx
          .http()
          .get(ruta(`/${heladera.id}/foto`))
          .set(cliente.auth)
      ).status,
    ).toBe(200);
  });

  it('no se quita un ítem que ya completó el cliente (Constitución IV, T032)', async () => {
    const heladera = (await items())[0];
    expect(heladera.estado).toBe('COMPLETO');
    const r = await ctx
      .http()
      .delete(ruta(`/${heladera.id}`))
      .set(arq.auth);
    expect(r.status).toBe(409);
    expect(r.body.codigo).toBe('TRANSICION_INVALIDA');
    expect((await items()).some((i) => i.id === heladera.id)).toBe(true);
  });

  it('el cliente no arma el checklist; la Arquitecta no lo completa por él', async () => {
    const r = await ctx
      .http()
      .post(ruta())
      .set(cliente.auth)
      .send({ ambiente: 'Cocina', concepto: 'Anafe' });
    expect(r.status).toBe(403);
    const horno = (await items())[1];
    expect((await completar(arq, horno.id, { modelo: 'X' })).status).toBe(403);
  });

  it('los contactos leen el checklist pero no lo completan (001/RF-8, N-016)', async () => {
    const horno = (await items())[1];
    for (const permiso of ['SOLO_LECTURA', 'COMPLETO'] as const) {
      const contacto = await crearContacto(ctx, fichaId, permiso);
      const s = await iniciarSesion(ctx, contacto.email);
      expect((await get(s)).status, permiso).toBe(200);
      expect(
        (await completar(s, horno.id, { modelo: 'X' })).status,
        permiso,
      ).toBe(403);
    }
  });

  it('alcance: otro cliente 404; el diseñador de la obra lee; Administración no tiene acceso', async () => {
    const otro = await crearUsuario(ctx, { perfil: 'CLIENTE' });
    expect((await get(await iniciarSesion(ctx, otro.email))).status).toBe(404);
    const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    await ctx.prisma.obra.update({
      where: { id: obraId },
      data: { disenadorId: dis.id, tieneDiseno: true },
    });
    const sd = await iniciarSesion(ctx, dis.email);
    expect((await get(sd)).status).toBe(200);
    const r = await ctx
      .http()
      .post(ruta())
      .set(sd.auth)
      .send({ ambiente: 'Cocina', concepto: 'Anafe' });
    expect(r.status).toBe(403);
    expect((await get(adm)).status).toBe(403);
  });

  it('recuerda al cliente 3 días antes y el día de la fecha límite, solo lo pendiente (CA-4.3)', async () => {
    const recordatorios = ctx.app.get(RecordatoriosChecklist);
    const ahora = ctx.dobles.reloj.ahora();
    const hoy = hoyEnArgentina(ahora);
    const pendientes = (await items()).filter((i) => i.estado === 'PENDIENTE');
    await ctx.prisma.itemChecklist.updateMany({
      where: { id: { in: pendientes.slice(0, 2).map((i) => i.id) } },
      data: { fechaLimite: masDias(hoy, 3) },
    });
    await ctx.prisma.itemChecklist.updateMany({
      where: { id: { in: pendientes.slice(2).map((i) => i.id) } },
      data: { fechaLimite: masDias(hoy, 5) },
    });
    const antes = ctx.dobles.notificador.de(
      emailCliente,
      'CHECKLIST_RECORDATORIO',
    ).length;
    await recordatorios.recordar(ahora, { obraIds: [obraId] });
    const nuevos = ctx.dobles.notificador
      .de(emailCliente, 'CHECKLIST_RECORDATORIO')
      .slice(antes);
    expect(nuevos).toHaveLength(1);
    expect(nuevos[0].datos).toMatchObject({
      obraId,
      cuando: 'PREVIO',
      items: [
        expect.objectContaining({ concepto: pendientes[0].concepto }),
        expect.objectContaining({ concepto: pendientes[1].concepto }),
      ],
    });

    // Reejecutar el barrido el mismo día no repite el aviso (T033).
    await recordatorios.recordar(ahora, { obraIds: [obraId] });
    expect(
      ctx.dobles.notificador.de(emailCliente, 'CHECKLIST_RECORDATORIO'),
    ).toHaveLength(antes + 1);

    // El día de la fecha límite (dos veces: un solo aviso).
    for (let i = 0; i < 2; i++)
      await recordatorios.recordar(new Date(ahora.getTime() + 3 * 86_400_000), {
        obraIds: [obraId],
      });
    const dia = ctx.dobles.notificador
      .de(emailCliente, 'CHECKLIST_RECORDATORIO')
      .slice(antes + 1);
    expect(dia.map((m) => m.datos.cuando)).toEqual(['DIA']);

    // A 4 días, nada.
    await recordatorios.recordar(new Date(ahora.getTime() + 4 * 86_400_000), {
      obraIds: [obraId],
    });
    expect(
      ctx.dobles.notificador.de(emailCliente, 'CHECKLIST_RECORDATORIO'),
    ).toHaveLength(antes + 2);
  });

  it('la 008 sabe si un ambiente tiene todos sus datos (CA-4.4)', async () => {
    const puerto = ctx.app.get<ChecklistCompletoPort>(CHECKLIST_COMPLETO);
    expect(await puerto.completo(obraId, 'Cocina')).toBe(false);
    expect(await puerto.completo(obraId, 'Living')).toBe(true);
    await ctx.prisma.itemChecklist.updateMany({
      where: { obraId, ambiente: 'Cocina' },
      data: { estado: 'COMPLETO' },
    });
    expect(await puerto.completo(obraId, 'Cocina')).toBe(true);
  });
});
