// T016 (spec 003): vencimiento y regeneración a precios actuales (RF-17),
// anulación con motivo (RF-18) y partidas pendientes aceptadas después desde
// el portal, con vencimiento propio (RF-19).
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearClienteConCuenta } from './apoyo/datos.js';
import { apiPresupuestos, DIA, eventosOutbox } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

/** Orden estable para comparar listas de ids o de códigos de estado. */
const porOrden = (a: string | number, b: string | number) =>
  String(a).localeCompare(String(b));

describe('Vigencia, regeneración y anulación (RF-17, RF-18, RF-19)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiPresupuestos>;
  let cola: Queue;

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiPresupuestos(ctx, arq);
    cola = ctx.app.get<Queue>(getQueueToken('presupuestos'));
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  // Los tests adelantan el reloj de a 7 días y se acumulan: una sesión
  // nueva por test evita que la de la Arquitecta venza en el medio.
  beforeEach(async () => {
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiPresupuestos(ctx, arq);
  });

  describe('vencimiento (CA-17.1)', () => {
    it('pasada la vigencia queda Vencido: el link lo muestra y no se puede aceptar', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      await api.publico.ver(token);
      ctx.dobles.reloj.avanzar(7 * DIA + 60_000);

      const vista = await api.publico.ver(token);
      expect(vista.body).toMatchObject({
        estado: 'VENCIDO',
        acciones: { puedeAceptar: false, puedePedirActualizacion: true },
      });
      esProblema(await api.publico.aceptar(token), 409, 'PRESUPUESTO_VENCIDO');
      expect((await api.get(`/presupuestos/${p.id}`)).body.estado).toBe(
        'VENCIDO',
      );
    });

    it('el job de vencimiento sale a la hora exacta y avisa a la Arquitecta', async () => {
      const p = await api.obraLista();
      const { res } = await api.enviar(p.id);
      const job = await esperarA(() => cola.getJob(`vencimiento-${p.id}`));
      const esperado =
        new Date(res.body.venceEn).getTime() -
        ctx.dobles.reloj.ahora().getTime();
      expect(Math.abs(job.opts.delay! - esperado)).toBeLessThan(10_000);

      ctx.dobles.reloj.avanzar(7 * DIA + 60_000);
      await job.promote();
      await esperarA(
        async () =>
          (await api.get(`/presupuestos/${p.id}`)).body.estado === 'VENCIDO',
      );
      const aviso = await esperarA(async () =>
        ctx.dobles.notificador.enviados.find(
          (m) =>
            m.tipo === 'PRESUPUESTO_VENCIDO' && m.datos.presupuestoId === p.id,
        ),
      );
      expect(aviso.para).toBe(arq.email);
      expect(
        await esperarA(async () =>
          (await eventosOutbox(ctx, 'presupuesto.vencido')).find(
            (e) => e.presupuestoId === p.id,
          ),
        ),
      ).toBeTruthy();
    });

    // T046 (H12): reemplazada por una versión nueva, vence sin avisar.
    it('una versión ya reemplazada vence sin avisar a la Arquitecta', async () => {
      const p = await api.obraLista();
      await api.enviar(p.id);
      const job = await esperarA(() => cola.getJob(`vencimiento-${p.id}`));
      expect(
        (await api.post(`/presupuestos/${p.id}/nueva-version`)).status,
      ).toBe(201);

      ctx.dobles.reloj.avanzar(7 * DIA + 60_000);
      await job.promote();
      await esperarA(
        async () =>
          (await api.get(`/presupuestos/${p.id}`)).body.estado === 'VENCIDO',
      );
      await new Promise((r) => setTimeout(r, 300));
      expect(
        ctx.dobles.notificador.enviados.filter(
          (m) =>
            m.tipo === 'PRESUPUESTO_VENCIDO' && m.datos.presupuestoId === p.id,
        ),
      ).toEqual([]);
    });

    it('si el job corre antes de tiempo (reloj del servidor), no vence nada', async () => {
      const p = await api.obraLista();
      await api.enviar(p.id);
      const job = await esperarA(() => cola.getJob(`vencimiento-${p.id}`));
      await job.promote();
      await new Promise((ok) => setTimeout(ok, 500));
      expect((await api.get(`/presupuestos/${p.id}`)).body.estado).toBe(
        'ENVIADO',
      );
    });

    it('desde el link vencido el cliente pide que lo actualicen', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      esProblema(
        await ctx
          .http()
          .post(`/api/v1/publico/presupuestos/${token}/pedir-actualizacion`),
        409,
        'TRANSICION_INVALIDA',
      );
      ctx.dobles.reloj.avanzar(7 * DIA + 60_000);
      const res = await ctx
        .http()
        .post(`/api/v1/publico/presupuestos/${token}/pedir-actualizacion`);
      expect(res.status).toBe(200);
      const aviso = await esperarA(async () =>
        ctx.dobles.notificador.enviados.find(
          (m) =>
            m.tipo === 'PRESUPUESTO_PEDIDO_ACTUALIZACION' &&
            m.datos.presupuestoId === p.id,
        ),
      );
      expect(aviso.para).toBe(arq.email);
    });
  });

  describe('regeneración (CA-17.2)', () => {
    it('crea una versión nueva en Borrador con los precios actuales del catálogo', async () => {
      const cat = await api.itemCatalogo({
        precioMo: '100.00',
        precioMat: '0',
        costoMat: '0',
      });
      const p = await api.crear();
      const amb = await api.ambiente(p.id);
      await api.item(p.id, amb.id, { itemCatalogoId: cat.id, cantidad: '2' });
      await api.planSimple(p.id);
      await api.enviar(p.id);
      ctx.dobles.reloj.avanzar(7 * DIA + 60_000);
      await api.patch(`/items-catalogo/${cat.id}`, { precioMo: '125.00' });

      const res = await api.post(`/presupuestos/${p.id}/regenerar`);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        estado: 'BORRADOR',
        version: 2,
        numero: p.numero,
        versionAnteriorId: p.id,
      });
      expect(res.body.ambientes[0].items[0].precioMo).toBe('125.00');
      expect(res.body.totales.total).toBe('250.00');
      // El plan con porcentajes acompaña el total nuevo.
      expect(res.body.cuotas[0].monto).toBe('250.00');
      expect(
        await ctx.prisma.registroAuditoria.count({
          where: { accion: 'PRESUPUESTO_REGENERADO', entidadId: res.body.id },
        }),
      ).toBe(1);
    });

    it('solo se regenera un vencido', async () => {
      const p = await api.obraLista();
      await api.enviar(p.id);
      esProblema(
        await api.post(`/presupuestos/${p.id}/regenerar`),
        409,
        'TRANSICION_INVALIDA',
      );
    });
  });

  describe('anulación (CA-18.1)', () => {
    it.each(['BORRADOR', 'ENVIADO', 'VISTO'] as const)(
      'se anula desde %s con motivo',
      async (desde) => {
        const p = await api.obraLista();
        if (desde !== 'BORRADOR') {
          const { token } = await api.enviar(p.id);
          if (desde === 'VISTO') await api.publico.ver(token);
        }
        const res = await api.post(`/presupuestos/${p.id}/anular`, {
          motivo: 'El cliente eligió otra propuesta',
        });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
          estado: 'ANULADO',
          motivoAnulacion: 'El cliente eligió otra propuesta',
        });
        const auditoria = await ctx.prisma.registroAuditoria.findFirstOrThrow({
          where: { accion: 'PRESUPUESTO_ANULADO', entidadId: p.id },
        });
        expect(JSON.stringify(auditoria.detalle)).toContain(
          'El cliente eligió otra propuesta',
        );
      },
    );

    it('el motivo es obligatorio', async () => {
      const p = await api.obraLista();
      esProblema(
        await api.post(`/presupuestos/${p.id}/anular`, { motivo: ' ' }),
        400,
        'VALIDACION',
      );
    });

    it('anulado, el link ya no permite aceptar ni pedir cambios', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      await api.post(`/presupuestos/${p.id}/anular`, {
        motivo: 'Error de carga',
      });
      expect((await api.publico.ver(token)).body).toMatchObject({
        estado: 'ANULADO',
        acciones: { puedeAceptar: false },
      });
      esProblema(await api.publico.aceptar(token), 409, 'PRESUPUESTO_ANULADO');
      esProblema(
        await api.publico.pedirCambios(token, 'x'),
        409,
        'PRESUPUESTO_ANULADO',
      );
    });

    it('un aceptado no se anula (sus cambios son adicionales)', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      await api.publico.aceptar(token);
      esProblema(
        await api.post(`/presupuestos/${p.id}/anular`, { motivo: 'x' }),
        409,
        'TRANSICION_INVALIDA',
      );
    });
  });

  describe('partidas pendientes (RF-19)', () => {
    async function encargoParcial() {
      const { usuario, ficha } = await crearClienteConCuenta(ctx);
      const cliente = await iniciarSesion(ctx, usuario.email);
      const p = await api.encargoListo({ clienteId: ficha.id });
      const { token } = await api.enviar(p.id);
      const [cocina, placares, instalacion] = p.partidas;
      await api.publico.aceptar(
        token,
        { aceptaTerminos: true, partidas: [cocina.id] },
        cliente.auth,
      );
      await api.post(`/presupuestos/${p.id}/confirmar-plan`, {});
      return { p, cliente, placares, instalacion, token };
    }
    const aceptarDespues = (
      cliente: Sesion,
      presupuestoId: string,
      partidas: string[],
    ) =>
      ctx
        .http()
        .post(`/api/v1/presupuestos/${presupuestoId}/partidas/aceptar`)
        .set(cliente.auth)
        .set('User-Agent', 'Portal de prueba/1.0')
        .send({ aceptaTerminos: true, partidas });

    it('el cliente acepta desde su portal una partida pendiente vigente, con el mismo registro (CA-19.1)', async () => {
      const { p, cliente, placares } = await encargoParcial();
      const res = await aceptarDespues(cliente, p.id, [placares.id]);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      // T042: el plan vuelve a esperar la confirmación de la Arquitecta.
      expect(res.body).toMatchObject({
        siguiente: 'ESPERAR_PLAN',
        planPendiente: true,
      });
      const partida = (
        await api.get(`/presupuestos/${p.id}`)
      ).body.partidas.find((x: { id: string }) => x.id === placares.id);
      expect(partida.estado).toBe('ACEPTADA');

      const aceptaciones = await ctx.prisma.aceptacion.findMany({
        where: { presupuestoId: p.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(aceptaciones).toHaveLength(2);
      expect(aceptaciones[1]).toMatchObject({
        partidaIds: [placares.id],
        userAgent: 'Portal de prueba/1.0',
        usuarioId: cliente.usuarioId,
      });
      const evento = await esperarA(async () =>
        (await eventosOutbox(ctx, 'presupuesto.aceptado')).find(
          (e) =>
            e.presupuestoId === p.id &&
            (e.partidas as string[]).includes(placares.id),
        ),
      );
      expect(evento).toBeTruthy();
      expect(
        (await api.get(`/presupuestos/${p.id}`)).body.planPendienteDeConfirmar,
      ).toBe(true);
    });

    it('una partida ya aceptada no se acepta de nuevo', async () => {
      const { p, cliente, placares } = await encargoParcial();
      await aceptarDespues(cliente, p.id, [placares.id]);
      esProblema(
        await aceptarDespues(cliente, p.id, [placares.id]),
        409,
        'TRANSICION_INVALIDA',
      );
    });

    it('vencida la partida, no se acepta; la Arquitecta la regenera como versión nueva (CA-19.2)', async () => {
      const { p, cliente, placares, instalacion } = await encargoParcial();
      ctx.dobles.reloj.avanzar(7 * DIA + 60_000);
      esProblema(
        await aceptarDespues(cliente, p.id, [placares.id]),
        409,
        'PARTIDA_VENCIDA',
      );

      const res = await api.post(`/presupuestos/${p.id}/regenerar`);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        estado: 'BORRADOR',
        version: 2,
        versionAnteriorId: p.id,
      });
      expect(
        res.body.partidas
          .map((x: { titulo: string }) => x.titulo)
          .sort(porOrden),
      ).toEqual([placares.titulo, instalacion.titulo].sort(porOrden));
      // La regeneración nace después de la aceptación: se envía (T041).
      expect((await api.planSimple(res.body.id)).status).toBe(200);
      const envio = await api.post(`/presupuestos/${res.body.id}/enviar`);
      expect(envio.status, JSON.stringify(envio.body)).toBe(200);
    });

    // T044: desde el mismo link, con la sesión del cliente.
    it('el link ofrece las pendientes vigentes y las acepta con la sesión del cliente', async () => {
      const { cliente, placares, instalacion, token } = await encargoParcial();
      const vista = (await api.publico.ver(token, cliente.auth)).body;
      expect(vista.acciones).toMatchObject({
        puedeAceptar: false,
        puedeAceptarPendientes: true,
      });

      const porLink = (auth: Record<string, string>) =>
        ctx
          .http()
          .post(`/api/v1/publico/presupuestos/${token}/partidas/aceptar`)
          .set(auth)
          .send({
            aceptaTerminos: true,
            partidas: [placares.id, instalacion.id],
          });
      expect((await porLink({})).status).toBe(401);
      const res = await porLink(cliente.auth);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({ siguiente: 'ESPERAR_PLAN' });
      const despues = (await api.publico.ver(token, cliente.auth)).body;
      expect(despues.acciones.puedeAceptarPendientes).toBe(false);
    });

    it('vencidas las pendientes, el link ya no las ofrece', async () => {
      const { cliente, token } = await encargoParcial();
      ctx.dobles.reloj.avanzar(7 * DIA + 60_000);
      const vista = (await api.publico.ver(token, cliente.auth)).body;
      expect(vista.acciones.puedeAceptarPendientes).toBe(false);
    });

    it('otro cliente no acepta partidas ajenas', async () => {
      const { p, placares } = await encargoParcial();
      const otro = await crearClienteConCuenta(ctx);
      const sesion = await iniciarSesion(ctx, otro.usuario.email);
      esProblema(
        await aceptarDespues(sesion, p.id, [placares.id]),
        404,
        'NO_ENCONTRADO',
      );
    });
  });
});
