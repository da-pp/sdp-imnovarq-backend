// T015 (spec 003): pedir cambios (RF-16), nueva versión con vigencia
// reiniciada, link anterior que avisa la versión nueva y comparación de
// versiones (RF-11).
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiPresupuestos, DIA, eventosOutbox } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Cambios y versiones (RF-16, RF-11)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiPresupuestos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiPresupuestos(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  describe('pedir cambios (CA-16.1, CA-16.2)', () => {
    it('con comentario: pasa a Cambios solicitados y avisa a la Arquitecta con el texto', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      await api.publico.ver(token);
      const res = await api.publico.pedirCambios(
        token,
        'Prefiero porcellanato gris en el baño',
      );
      expect(res.status).toBe(200);
      expect(res.body.estado).toBe('CAMBIOS_SOLICITADOS');

      const aviso = await esperarA(async () =>
        ctx.dobles.notificador.enviados.find(
          (m) =>
            m.tipo === 'PRESUPUESTO_CAMBIOS_SOLICITADOS' &&
            m.datos.presupuestoId === p.id,
        ),
      );
      expect(aviso).toMatchObject({
        para: arq.email,
        datos: { comentario: 'Prefiero porcellanato gris en el baño' },
      });
      const solicitud = await ctx.prisma.solicitudCambios.findFirstOrThrow({
        where: { presupuestoId: p.id },
      });
      expect(solicitud).toMatchObject({
        version: 1,
        comentario: 'Prefiero porcellanato gris en el baño',
      });
      expect(
        await esperarA(async () =>
          (await eventosOutbox(ctx, 'presupuesto.cambios-solicitados')).find(
            (e) => e.presupuestoId === p.id,
          ),
        ),
      ).toBeTruthy();
    });

    it('el comentario es obligatorio', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      esProblema(
        await api.publico.pedirCambios(token, '   '),
        400,
        'VALIDACION',
      );
    });

    it('después de pedir cambios ya no se puede aceptar esa versión', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      await api.publico.pedirCambios(token, 'Cambiar algo');
      esProblema(await api.publico.aceptar(token), 409, 'TRANSICION_INVALIDA');
    });
  });

  describe('nueva versión (CA-16.3, CA-16.4, CA-12.3)', () => {
    it('crea una copia editable en Borrador con el mismo número y la versión siguiente', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      await api.publico.pedirCambios(token, 'Otra cosa');
      const res = await api.post(`/presupuestos/${p.id}/nueva-version`);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        numero: p.numero,
        version: 2,
        codigo: `${p.numero} v2`,
        estado: 'BORRADOR',
        versionAnteriorId: p.id,
      });
      expect(res.body.totales.total).toBe('1000.00');
      expect(
        (await api.get(`/presupuestos/${p.id}`)).body.versionSiguienteId,
      ).toBe(res.body.id);
    });

    it('también desde un enviado o visto: para cambiar uno enviado se genera una versión', async () => {
      const p = await api.obraLista();
      await api.enviar(p.id);
      expect(
        (await api.post(`/presupuestos/${p.id}/nueva-version`)).status,
      ).toBe(201);
    });

    it('una versión se reemplaza una sola vez; no desde un borrador', async () => {
      const p = await api.obraLista();
      await api.enviar(p.id);
      await api.post(`/presupuestos/${p.id}/nueva-version`);
      esProblema(
        await api.post(`/presupuestos/${p.id}/nueva-version`),
        409,
        'TRANSICION_INVALIDA',
      );
      const borrador = await api.crear();
      esProblema(
        await api.post(`/presupuestos/${borrador.id}/nueva-version`),
        409,
        'TRANSICION_INVALIDA',
      );
    });

    // T041 (H2): una sola aceptación por número.
    it('si el cliente acepta la anterior mientras se arma la nueva, la nueva ya no se envía', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      const v2 = (await api.post(`/presupuestos/${p.id}/nueva-version`)).body;
      expect((await api.publico.aceptar(token)).status).toBe(200);

      esProblema(
        await api.post(`/presupuestos/${v2.id}/enviar`),
        409,
        'VERSION_ANTERIOR_ACEPTADA',
      );
      expect((await api.get(`/presupuestos/${v2.id}`)).body.estado).toBe(
        'BORRADOR',
      );
      expect(
        await ctx.prisma.aceptacion.count({
          where: { presupuesto: { numero: p.numero } },
        }),
      ).toBe(1);
    });

    it('al enviar la nueva versión la vigencia se reinicia y el link anterior avisa', async () => {
      const p = await api.obraLista();
      const { token: viejo } = await api.enviar(p.id);
      await api.publico.pedirCambios(viejo, 'Cambios');
      ctx.dobles.reloj.avanzar(3 * DIA);
      const v2 = (await api.post(`/presupuestos/${p.id}/nueva-version`)).body;
      await api.patch(`/presupuestos/${v2.id}`, {
        objeto: 'Reforma con porcellanato gris',
      });

      // Antes de enviar la v2, el link viejo no anuncia nada.
      expect((await api.publico.ver(viejo)).body.versionMasNueva).toBeNull();

      const { res, token: nuevo } = await api.enviar(v2.id);
      const ahora = ctx.dobles.reloj.ahora().getTime();
      expect(
        Math.abs(new Date(res.body.venceEn).getTime() - (ahora + 7 * DIA)),
      ).toBeLessThan(60_000);
      expect(nuevo).not.toBe(viejo);

      const vistaVieja = await api.publico.ver(viejo);
      expect(vistaVieja.body.versionMasNueva).toMatchObject({
        codigo: `${p.numero} v2`,
        link: res.body.link,
      });
      esProblema(await api.publico.aceptar(viejo), 409, 'VERSION_REEMPLAZADA');
      expect((await api.publico.ver(nuevo)).body).toMatchObject({
        codigo: `${p.numero} v2`,
        versionMasNueva: null,
      });
    });

    it('no hay límite de versiones y todas quedan en el historial (CA-16.4)', async () => {
      let actual = await api.obraLista();
      for (let v = 2; v <= 4; v++) {
        await api.enviar(actual.id);
        actual = (await api.post(`/presupuestos/${actual.id}/nueva-version`))
          .body;
        expect(actual.version).toBe(v);
      }
      const historial = await api.get(`/presupuestos/${actual.id}/versiones`);
      expect(historial.body.map((x: { version: number }) => x.version)).toEqual(
        [1, 2, 3, 4],
      );
    });

    it('queda en la auditoría', async () => {
      const p = await api.obraLista();
      await api.enviar(p.id);
      const v2 = (await api.post(`/presupuestos/${p.id}/nueva-version`)).body;
      expect(
        await ctx.prisma.registroAuditoria.count({
          where: { accion: 'PRESUPUESTO_VERSION_NUEVA', entidadId: v2.id },
        }),
      ).toBe(1);
    });
  });

  describe('comparar versiones (CA-11.2)', () => {
    it('muestra ítems agregados, quitados y modificados, y la diferencia de total', async () => {
      const r = await api.rubro();
      const libre = (descripcion: string, cantidad: string) => ({
        rubroId: r.id,
        descripcion,
        unidad: 'un',
        cantidad,
        costoMo: '0',
        precioMo: '100',
        costoMat: '0',
        precioMat: '0',
      });
      const v1 = await api.crear();
      const amb = await api.ambiente(v1.id, 'Baño');
      await api.item(v1.id, amb.id, libre('Queda igual', '1'));
      await api.item(v1.id, amb.id, libre('Cambia', '2'));
      await api.item(v1.id, amb.id, libre('Se va', '3'));
      await api.planSimple(v1.id);
      await api.enviar(v1.id);

      const v2 = (await api.post(`/presupuestos/${v1.id}/nueva-version`)).body;
      const items = v2.ambientes[0].items as {
        id: string;
        descripcion: string;
      }[];
      const de = (d: string) => items.find((i) => i.descripcion === d)!.id;
      await api.patch(`/presupuestos/${v2.id}/items/${de('Cambia')}`, {
        cantidad: '5',
      });
      await api.del(`/presupuestos/${v2.id}/items/${de('Se va')}`);
      await api.item(v2.id, v2.ambientes[0].id, libre('Nuevo', '1'));

      const res = await api.get(`/presupuestos/${v1.id}/comparar/${v2.id}`);
      expect(res.status).toBe(200);
      expect(res.body.items.agregados).toEqual([
        expect.objectContaining({ descripcion: 'Nuevo', ambiente: 'Baño' }),
      ]);
      expect(res.body.items.quitados).toEqual([
        expect.objectContaining({ descripcion: 'Se va' }),
      ]);
      expect(res.body.items.modificados).toEqual([
        expect.objectContaining({
          descripcion: 'Cambia',
          cambios: { cantidad: { antes: '2.000', despues: '5.000' } },
        }),
      ]);
      // v1: 100 + 200 + 300 = 600; v2: 100 + 500 + 100 = 700
      expect(res.body.total).toEqual({
        antes: '600.00',
        despues: '700.00',
        diferencia: '100.00',
      });
    });

    it('solo compara versiones del mismo presupuesto', async () => {
      const a = await api.crear();
      const b = await api.crear();
      esProblema(
        await api.get(`/presupuestos/${a.id}/comparar/${b.id}`),
        409,
        'NO_SON_VERSIONES',
      );
    });
  });
});
