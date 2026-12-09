// T014 (spec 003): aceptación total y parcial con IP, User-Agent, constancia
// y evento PresupuestoAceptado (RF-15); confirmación del plan tras una
// aceptación parcial (CA-10.4); identidad según la ficha tenga cuenta (D-024),
// registro posterior vinculado (001/RF-2) y fichas inactivas (D-023).
// Con los puertos reales de la 003 y la 002 (plan §4.1).
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import {
  CLAVE,
  crearCliente,
  crearClienteConCuenta,
  emailUnico,
} from './apoyo/datos.js';
import {
  apiPresupuestos,
  crearContacto,
  eventosOutbox,
} from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

/** Orden estable para comparar listas de ids o de códigos de estado. */
const porOrden = (a: string | number, b: string | number) =>
  String(a).localeCompare(String(b));

describe('Aceptar el presupuesto (RF-15)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiPresupuestos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiPresupuestos(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  describe('ficha sin cuenta: se acepta desde el link (CA-15.1, D-024)', () => {
    it('acepta con términos y registra fecha, IP, User-Agent y el texto aceptado', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      await api.publico.ver(token);
      const res = await api.publico.aceptar(
        token,
        { aceptaTerminos: true },
        { 'X-Forwarded-For': '198.51.100.4' },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        estado: 'ACEPTADO',
        siguiente: 'CREAR_CUENTA',
      });

      const aceptacion = await ctx.prisma.aceptacion.findFirstOrThrow({
        where: { presupuestoId: p.id },
      });
      expect(aceptacion).toMatchObject({
        version: 1,
        usuarioId: null,
        userAgent: 'Navegador de prueba/1.0',
      });
      expect(aceptacion.ip).toEqual(expect.any(String));
      expect(aceptacion.terminosTexto.length).toBeGreaterThan(0);
      expect((await api.get(`/presupuestos/${p.id}`)).body.estado).toBe(
        'ACEPTADO',
      );
    });

    it('sin aceptar los términos no se acepta', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      esProblema(
        await api.publico.aceptar(token, { aceptaTerminos: false }),
        400,
        'TERMINOS_REQUERIDOS',
      );
    });

    it('genera la constancia en PDF, avisa a la Arquitecta y emite PresupuestoAceptado (CA-15.3)', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      await api.publico.aceptar(token);
      const constancia = await esperarA(() =>
        ctx.prisma.aceptacion.findFirst({
          where: { presupuestoId: p.id, pdfKey: { not: null } },
        }),
      );
      expect(ctx.dobles.almacenamiento.guardados.map((g) => g.key)).toContain(
        constancia.pdfKey,
      );
      const aviso = await esperarA(async () =>
        ctx.dobles.notificador.enviados.find(
          (m) =>
            m.tipo === 'PRESUPUESTO_ACEPTADO' && m.datos.presupuestoId === p.id,
        ),
      );
      expect(aviso.para).toBe(arq.email);
      const evento = await esperarA(async () =>
        (await eventosOutbox(ctx, 'presupuesto.aceptado')).find(
          (e) => e.presupuestoId === p.id,
        ),
      );
      expect(evento).toMatchObject({
        version: 1,
        esAdicional: false,
        partidas: [],
      });
    });

    it('después crea su cuenta con el link y queda vinculada a la ficha (CA-15.4, 001/RF-2)', async () => {
      const ficha = await crearCliente(ctx);
      const p = await api.obraLista({ clienteId: ficha.id });
      const { token } = await api.enviar(p.id);
      await api.publico.aceptar(token);

      const email = emailUnico('cli');
      const reg = await ctx.http().post('/api/v1/auth/registro-cliente').send({
        tokenPresupuesto: token,
        nombre: 'Carla',
        apellido: 'Ruiz',
        email,
        telefono: '+5491100000001',
        password: CLAVE,
      });
      expect(reg.status, JSON.stringify(reg.body)).toBe(201);
      const usuarioId = reg.body.usuario.id;
      const vinculada = await ctx.prisma.cliente.findUniqueOrThrow({
        where: { id: ficha.id },
      });
      expect(vinculada).toMatchObject({ usuarioId, estado: 'ACTIVO' });
      const aceptacion = await ctx.prisma.aceptacion.findFirstOrThrow({
        where: { presupuestoId: p.id },
      });
      expect(aceptacion.usuarioId).toBe(usuarioId);
    });

    it('el link de un presupuesto no aceptado no sirve para registrarse', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      const reg = await ctx
        .http()
        .post('/api/v1/auth/registro-cliente')
        .send({
          tokenPresupuesto: token,
          nombre: 'X',
          apellido: 'Y',
          email: emailUnico('cli'),
          telefono: '+5491100000002',
          password: CLAVE,
        });
      expect(reg.status).toBeGreaterThanOrEqual(400);
    });
  });

  describe('ficha con cuenta: aceptar exige sesión (D-024)', () => {
    it('sin sesión: 401 SESION_REQUERIDA, y la vista lo anticipa', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const p = await api.obraLista({ clienteId: ficha.id });
      const { token } = await api.enviar(p.id);
      expect((await api.publico.ver(token)).body.requiereSesion).toBe(true);
      esProblema(await api.publico.aceptar(token), 401, 'SESION_REQUERIDA');
      esProblema(
        await api.publico.pedirCambios(token, 'Bajar el precio'),
        401,
        'SESION_REQUERIDA',
      );
    });

    it('el cliente de la ficha acepta con su sesión y queda registrado', async () => {
      const { usuario, ficha } = await crearClienteConCuenta(ctx);
      const sesion = await iniciarSesion(ctx, usuario.email);
      const p = await api.obraLista({ clienteId: ficha.id });
      const { token } = await api.enviar(p.id);
      const res = await api.publico.aceptar(
        token,
        { aceptaTerminos: true },
        sesion.auth,
      );
      expect(res.status).toBe(200);
      expect(res.body.siguiente).toBe('SUBIR_SENA');
      const aceptacion = await ctx.prisma.aceptacion.findFirstOrThrow({
        where: { presupuestoId: p.id },
      });
      expect(aceptacion.usuarioId).toBe(usuario.id);
    });

    it('otro cliente con sesión no puede aceptarlo', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const otro = await crearClienteConCuenta(ctx);
      const sesion = await iniciarSesion(ctx, otro.usuario.email);
      const p = await api.obraLista({ clienteId: ficha.id });
      const { token } = await api.enviar(p.id);
      esProblema(
        await api.publico.aceptar(token, { aceptaTerminos: true }, sesion.auth),
        403,
        'PERMISO_INSUFICIENTE',
      );
    });

    it('un contacto adicional acepta solo con permiso Completo (CA-8.2 de la 002)', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const lectura = await iniciarSesion(
        ctx,
        (await crearContacto(ctx, ficha.id, 'SOLO_LECTURA')).email,
      );
      const completo = await iniciarSesion(
        ctx,
        (await crearContacto(ctx, ficha.id, 'COMPLETO')).email,
      );
      const p = await api.obraLista({ clienteId: ficha.id });
      const { token } = await api.enviar(p.id);
      esProblema(
        await api.publico.aceptar(
          token,
          { aceptaTerminos: true },
          lectura.auth,
        ),
        403,
        'PERMISO_INSUFICIENTE',
      );
      const res = await api.publico.aceptar(
        token,
        { aceptaTerminos: true },
        completo.auth,
      );
      expect(res.status).toBe(200);
    });

    it('un adicional de una obra no crea cuenta nueva (CA-15.5)', async () => {
      const { usuario, ficha } = await crearClienteConCuenta(ctx);
      const sesion = await iniciarSesion(ctx, usuario.email);
      const p = await api.obraLista({
        clienteId: ficha.id,
        obraId: crypto.randomUUID(),
      });
      const { token } = await api.enviar(p.id);
      const res = await api.publico.aceptar(
        token,
        { aceptaTerminos: true },
        sesion.auth,
      );
      expect(res.body.siguiente).toBe('SUBIR_SENA');
      const evento = await esperarA(async () =>
        (await eventosOutbox(ctx, 'presupuesto.aceptado')).find(
          (e) => e.presupuestoId === p.id,
        ),
      );
      expect(evento.esAdicional).toBe(true);
    });
  });

  describe('aceptación parcial de un encargo (CA-15.2, CA-10.4)', () => {
    it('acepta las partidas tildadas; las demás quedan Pendiente con vigencia propia', async () => {
      const p = await api.encargoListo();
      const { token } = await api.enviar(p.id);
      const [cocina, placares, instalacion] = p.partidas;
      const res = await api.publico.aceptar(token, {
        aceptaTerminos: true,
        partidas: [cocina.id, instalacion.id],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);

      const arqVe = (await api.get(`/presupuestos/${p.id}`)).body;
      expect(arqVe.estado).toBe('ACEPTADO');
      const estados = Object.fromEntries(
        arqVe.partidas.map((x: { id: string; estado: string }) => [
          x.id,
          x.estado,
        ]),
      );
      expect(estados).toEqual({
        [cocina.id]: 'ACEPTADA',
        [placares.id]: 'PENDIENTE',
        [instalacion.id]: 'ACEPTADA',
      });
      const pendiente = arqVe.partidas.find(
        (x: { id: string }) => x.id === placares.id,
      );
      expect(pendiente.venceEn).toBe(arqVe.venceEn);

      const aceptacion = await ctx.prisma.aceptacion.findFirstOrThrow({
        where: { presupuestoId: p.id },
      });
      expect(aceptacion.partidaIds.sort(porOrden)).toEqual(
        [cocina.id, instalacion.id].sort(porOrden),
      );
    });

    it('el plan se recalcula en proporción y espera la confirmación de la Arquitecta', async () => {
      const p = await api.encargoListo();
      const { token } = await api.enviar(p.id);
      const [cocina, , instalacion] = p.partidas;
      await api.publico.aceptar(token, {
        aceptaTerminos: true,
        partidas: [cocina.id, instalacion.id],
      });

      const arqVe = (await api.get(`/presupuestos/${p.id}`)).body;
      // Aceptado: 1.000 + 3.000 = 4.000 de 6.000; plan 70/30.
      expect(arqVe.totales.totalAceptado).toBe('4000.00');
      expect(arqVe.planPendienteDeConfirmar).toBe(true);
      expect(
        arqVe.planPropuesto.map((c: { monto: string }) => c.monto),
      ).toEqual(['2800.00', '1200.00']);

      const conf = await api.post(`/presupuestos/${p.id}/confirmar-plan`, {});
      expect(conf.status).toBe(200);
      expect(conf.body.planPendienteDeConfirmar).toBe(false);
      expect(conf.body.cuotas.map((c: { monto: string }) => c.monto)).toEqual([
        '2800.00',
        '1200.00',
      ]);
      expect(
        await esperarA(async () =>
          (await eventosOutbox(ctx, 'presupuesto.plan-confirmado')).find(
            (e) => e.presupuestoId === p.id,
          ),
        ),
      ).toBeTruthy();
    });

    // T042 (H5): la seña no se pide antes de que la Arquitecta confirme el plan.
    it('con cuenta y aceptación parcial, el cliente espera la confirmación del plan', async () => {
      const { usuario, ficha } = await crearClienteConCuenta(ctx);
      const sesion = await iniciarSesion(ctx, usuario.email);
      const p = await api.encargoListo({ clienteId: ficha.id });
      const { token } = await api.enviar(p.id);
      const res = await api.publico.aceptar(
        token,
        { aceptaTerminos: true, partidas: [p.partidas[0].id] },
        sesion.auth,
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toEqual({
        estado: 'ACEPTADO',
        siguiente: 'ESPERAR_PLAN',
        planPendiente: true,
      });
      const evento = await esperarA(async () =>
        (await eventosOutbox(ctx, 'presupuesto.aceptado')).find(
          (e) => e.presupuestoId === p.id,
        ),
      );
      expect(evento).toMatchObject({ planPendiente: true });
    });

    it('aceptado completo, la seña se paga enseguida y el evento lo dice', async () => {
      const { usuario, ficha } = await crearClienteConCuenta(ctx);
      const sesion = await iniciarSesion(ctx, usuario.email);
      const p = await api.encargoListo({ clienteId: ficha.id });
      const { token } = await api.enviar(p.id);
      const res = await api.publico.aceptar(
        token,
        {
          aceptaTerminos: true,
          partidas: p.partidas.map((x: { id: string }) => x.id),
        },
        sesion.auth,
      );
      expect(res.body).toEqual({
        estado: 'ACEPTADO',
        siguiente: 'SUBIR_SENA',
        planPendiente: false,
      });
      const evento = await esperarA(async () =>
        (await eventosOutbox(ctx, 'presupuesto.aceptado')).find(
          (e) => e.presupuestoId === p.id,
        ),
      );
      expect(evento).toMatchObject({ planPendiente: false });
    });

    it('la Arquitecta puede ajustar el plan al confirmarlo, si suma lo aceptado', async () => {
      const p = await api.encargoListo();
      const { token } = await api.enviar(p.id);
      await api.publico.aceptar(token, {
        aceptaTerminos: true,
        partidas: [p.partidas[0].id],
      });
      esProblema(
        await api.post(`/presupuestos/${p.id}/confirmar-plan`, {
          cuotas: [{ numero: 1, monto: '900', disparadorTipo: 'AL_ACEPTAR' }],
        }),
        409,
        'PLAN_NO_SUMA_TOTAL',
      );
      const ok = await api.post(`/presupuestos/${p.id}/confirmar-plan`, {
        cuotas: [{ numero: 1, monto: '1000', disparadorTipo: 'AL_ACEPTAR' }],
      });
      expect(ok.status).toBe(200);
    });

    it('la aceptación total no deja plan pendiente', async () => {
      const p = await api.encargoListo();
      const { token } = await api.enviar(p.id);
      await api.publico.aceptar(token, {
        aceptaTerminos: true,
        partidas: p.partidas.map((x: { id: string }) => x.id),
      });
      expect(
        (await api.get(`/presupuestos/${p.id}`)).body.planPendienteDeConfirmar,
      ).toBe(false);
    });

    it('un encargo sin partidas tildadas no se acepta, ni con partidas ajenas', async () => {
      const p = await api.encargoListo();
      const { token } = await api.enviar(p.id);
      esProblema(
        await api.publico.aceptar(token, {
          aceptaTerminos: true,
          partidas: [],
        }),
        400,
        'SIN_PARTIDAS_ACEPTADAS',
      );
      esProblema(
        await api.publico.aceptar(token, {
          aceptaTerminos: true,
          partidas: [crypto.randomUUID()],
        }),
        400,
        'VALIDACION',
      );
    });
  });

  describe('estados y concurrencia (plan §4.5)', () => {
    it('no se acepta dos veces', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      expect((await api.publico.aceptar(token)).status).toBe(200);
      esProblema(await api.publico.aceptar(token), 409, 'TRANSICION_INVALIDA');
    });

    it('dos aceptaciones simultáneas: gana una y queda un solo registro', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      const r = await Promise.all([
        api.publico.aceptar(token),
        api.publico.aceptar(token),
      ]);
      expect(r.map((x) => x.status).sort(porOrden)).toEqual([200, 409]);
      expect(
        await ctx.prisma.aceptacion.count({ where: { presupuestoId: p.id } }),
      ).toBe(1);
    });

    it('aceptar y anular a la vez: gana uno', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      const [acepta, anula] = await Promise.all([
        api.publico.aceptar(token),
        api.post(`/presupuestos/${p.id}/anular`, {
          motivo: 'Cambio de planes',
        }),
      ]);
      expect([acepta.status, anula.status].sort(porOrden)).toEqual([200, 409]);
      const estado = (await api.get(`/presupuestos/${p.id}`)).body.estado;
      expect(estado).toBe(acepta.status === 200 ? 'ACEPTADO' : 'ANULADO');
    });

    it('aceptar un presupuesto de una ficha inactiva la reactiva (D-023)', async () => {
      const ficha = await crearCliente(ctx);
      const p = await api.obraLista({ clienteId: ficha.id });
      const { token } = await api.enviar(p.id);
      await ctx.prisma.cliente.update({
        where: { id: ficha.id },
        data: { estado: 'INACTIVO' },
      });
      expect((await api.publico.aceptar(token)).status).toBe(200);
      expect(
        (
          await ctx.prisma.cliente.findUniqueOrThrow({
            where: { id: ficha.id },
          })
        ).estado,
      ).toBe('POTENCIAL');
      expect(
        await ctx.prisma.registroAuditoria.count({
          where: { accion: 'CLIENTE_REACTIVADO', entidadId: ficha.id },
        }),
      ).toBe(1);
    });
  });
});
