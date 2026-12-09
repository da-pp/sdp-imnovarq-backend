// T013 (spec 003): envío con PDF generado y archivado, email con link,
// inmutabilidad (RF-12), apertura registrada y recordatorios (RF-13).
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { createHash } from 'node:crypto';
import { extractText, getDocumentProxy } from 'unpdf';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearCliente } from './apoyo/datos.js';
import { apiPresupuestos, DIA, eventosOutbox } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const textoPdf = async (pdf: Buffer) =>
  (
    await extractText(await getDocumentProxy(new Uint8Array(pdf)), {
      mergePages: true,
    })
  ).text;

/** Orden estable para comparar listas de ids o de códigos de estado. */
const porOrden = (a: string | number, b: string | number) =>
  String(a).localeCompare(String(b));

describe('Envío y seguimiento (RF-12, RF-13)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiPresupuestos>;
  let cola: Queue;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiPresupuestos(ctx, arq);
    cola = ctx.app.get<Queue>(getQueueToken('presupuestos'));
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  describe('enviar (RF-12)', () => {
    it('pasa a Enviado, fija el vencimiento y manda el link por email (CA-12.2)', async () => {
      const cliente = await crearCliente(ctx);
      const p = await api.obraLista({ clienteId: cliente.id });
      const { res, link, token } = await api.enviar(p.id);
      const ahora = ctx.dobles.reloj.ahora().getTime();
      expect(res.body.estado).toBe('ENVIADO');
      expect(
        Math.abs(new Date(res.body.venceEn).getTime() - (ahora + 7 * DIA)),
      ).toBeLessThan(60_000);
      expect(link).toMatch(/^http:\/\/localhost:3000\/p\/[A-Za-z0-9_-]{22,}$/);

      const email = ctx.dobles.notificador.ultimo(
        cliente.email!,
        'PRESUPUESTO_ENVIADO',
      );
      expect(email.datos).toMatchObject({ link, codigo: `${p.numero} v1` });

      // El token no se guarda: solo su hash (RNF, plan §4.7).
      const fila = await ctx.prisma.presupuesto.findUniqueOrThrow({
        where: { id: p.id },
      });
      expect(fila.tokenHash).toBe(
        createHash('sha256').update(token).digest('hex'),
      );
      expect(JSON.stringify(fila)).not.toContain(token);

      expect(
        await esperarA(async () =>
          (await eventosOutbox(ctx, 'presupuesto.enviado')).find(
            (e) => e.presupuestoId === p.id,
          ),
        ),
      ).toBeTruthy();
      expect(
        await ctx.prisma.registroAuditoria.count({
          where: { accion: 'PRESUPUESTO_ENVIADO', entidadId: p.id },
        }),
      ).toBe(1);
    });

    it('la Arquitecta puede volver a copiar el link para mandarlo por WhatsApp (CA-12.2)', async () => {
      const p = await api.obraLista();
      const { link } = await api.enviar(p.id);
      expect((await api.get(`/presupuestos/${p.id}`)).body.link).toBe(link);
    });

    it('sin email del cliente se envía igual (link para copiar) y lo informa', async () => {
      const cliente = await crearCliente(ctx, { email: null });
      const p = await api.obraLista({ clienteId: cliente.id });
      const { res } = await api.enviar(p.id);
      expect(res.body).toMatchObject({
        estado: 'ENVIADO',
        emailEnviado: false,
      });
    });

    it('genera el PDF con la vista Cliente y lo archiva en la carpeta del cliente (CA-12.1, CA-12.4)', async () => {
      const p = await api.obraLista();
      await api.enviar(p.id);
      const archivo = await esperarA(
        () =>
          ctx.prisma.archivo.findFirst({
            where: {
              entidad: 'presupuesto',
              entidadId: p.id,
              mime: 'application/pdf',
            },
          }),
        // Chromium arranca en frío y compite con otros e2e de PDF (recibos, 004).
        { timeoutMs: 30_000 },
      );
      expect(archivo.nombre).toBe(`${p.numero} v1.pdf`);
      const guardado = ctx.dobles.almacenamiento.guardados.find(
        (g) => g.key === archivo.storageKey,
      );
      expect(guardado?.tipo).toBe('application/pdf');

      const pdf = await ctx.dobles.almacenamiento.descargar(archivo.storageKey);
      const texto = await textoPdf(pdf);
      expect(texto).toContain('PRESUPUESTO.');
      expect(texto).toContain(`${p.numero} v1`);
      expect(texto).toContain('$ 1.000,00');
      // 60,00 es el costo de MO del ítem y 100,00 su precio unitario: no van.
      expect(texto).not.toMatch(/\$ 60,00|\$ 100,00|\$ 600,00/);
    }, 60_000);

    it('la Arquitecta descarga el PDF archivado', async () => {
      const p = await api.obraLista();
      await api.enviar(p.id);
      const res = await esperarA(async () => {
        const r = await api.get(`/presupuestos/${p.id}/pdf`);
        return r.status === 200 ? r : null;
      });
      expect(res.headers['content-type']).toBe('application/pdf');
    });

    it('no se envía dos veces ni se envía vacío', async () => {
      const p = await api.obraLista();
      await api.enviar(p.id);
      esProblema(
        await api.post(`/presupuestos/${p.id}/enviar`),
        409,
        'TRANSICION_INVALIDA',
      );

      const vacio = await api.crear();
      await api.planSimple(vacio.id);
      esProblema(
        await api.post(`/presupuestos/${vacio.id}/enviar`),
        409,
        'PRESUPUESTO_VACIO',
      );
    });

    it('dos envíos simultáneos: uno solo gana y sale un solo email', async () => {
      const cliente = await crearCliente(ctx);
      const p = await api.obraLista({ clienteId: cliente.id });
      const [a, b] = await Promise.all([
        api.post(`/presupuestos/${p.id}/enviar`),
        api.post(`/presupuestos/${p.id}/enviar`),
      ]);
      expect([a.status, b.status].sort(porOrden)).toEqual([200, 409]);
      expect(
        ctx.dobles.notificador.de(cliente.email!, 'PRESUPUESTO_ENVIADO'),
      ).toHaveLength(1);
    });

    it('un enviado queda inmutable (CA-12.3)', async () => {
      const p = await api.obraLista();
      await api.enviar(p.id);
      esProblema(
        await api.patch(`/presupuestos/${p.id}`, { objeto: 'Cambio' }),
        409,
        'PRESUPUESTO_NO_EDITABLE',
      );
    });
  });

  describe('seguimiento (RF-13)', () => {
    it('la primera apertura del link lo pasa a Visto y registra fecha e IP (CA-13.1)', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      const res = await api.publico.ver(token, {
        'X-Forwarded-For': '203.0.113.7',
      });
      expect(res.status).toBe(200);

      const arqVe = (await api.get(`/presupuestos/${p.id}`)).body;
      expect(arqVe.estado).toBe('VISTO');
      expect(arqVe.aperturas).toMatchObject({ cantidad: 1 });
      expect(arqVe.aperturas.primera).toBe(arqVe.aperturas.ultima);
      const aperturas = await ctx.prisma.apertura.findMany({
        where: { presupuestoId: p.id },
      });
      expect(aperturas).toHaveLength(1);
      expect(aperturas[0].ip).toEqual(expect.any(String));
      expect(
        await esperarA(async () =>
          (await eventosOutbox(ctx, 'presupuesto.visto')).find(
            (e) => e.presupuestoId === p.id,
          ),
        ),
      ).toBeTruthy();
    });

    it('cada apertura suma; la primera y la última quedan a la vista', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      await api.publico.ver(token);
      ctx.dobles.reloj.avanzar(3_600_000);
      await api.publico.ver(token);
      const arqVe = (await api.get(`/presupuestos/${p.id}`)).body;
      expect(arqVe.aperturas.cantidad).toBe(2);
      expect(new Date(arqVe.aperturas.ultima).getTime()).toBeGreaterThan(
        new Date(arqVe.aperturas.primera).getTime(),
      );
      expect(
        (await eventosOutbox(ctx, 'presupuesto.visto')).filter(
          (e) => e.presupuestoId === p.id,
        ),
      ).toHaveLength(1);
    });

    it('muestra los días de vigencia que quedan', async () => {
      const p = await api.obraLista();
      await api.enviar(p.id);
      expect((await api.get(`/presupuestos/${p.id}`)).body.diasRestantes).toBe(
        7,
      );
    });

    it('un token inexistente es un 404 sin pistas', async () => {
      esProblema(await api.publico.ver('a'.repeat(43)), 404, 'NO_ENCONTRADO');
    });

    describe('recordatorios (CA-13.2)', () => {
      const trabajo = (id: string) => cola.getJob(`recordatorio-${id}`);

      it('se programan 2 días antes del vencimiento', async () => {
        const p = await api.obraLista();
        const { res } = await api.enviar(p.id);
        const job = await esperarA(() => trabajo(p.id));
        const esperado =
          new Date(res.body.venceEn).getTime() -
          2 * DIA -
          ctx.dobles.reloj.ahora().getTime();
        expect(Math.abs(job.opts.delay! - esperado)).toBeLessThan(10_000);
      });

      it('si no lo abrió: recordatorio al cliente y aviso a la Arquitecta', async () => {
        const cliente = await crearCliente(ctx);
        const p = await api.obraLista({ clienteId: cliente.id });
        await api.enviar(p.id);
        const job = await esperarA(() => trabajo(p.id));
        await job.promote();
        await esperarA(
          async () =>
            ctx.dobles.notificador.de(
              cliente.email!,
              'PRESUPUESTO_RECORDATORIO',
            ).length > 0,
        );
        const aviso = await esperarA(async () =>
          ctx.dobles.notificador.enviados.find(
            (m) =>
              m.tipo === 'PRESUPUESTO_NO_ABIERTO' &&
              m.datos.presupuestoId === p.id,
          ),
        );
        expect(aviso.para).toBe(arq.email);
      });

      it('si ya lo abrió: recordatorio al cliente, sin aviso a la Arquitecta', async () => {
        const cliente = await crearCliente(ctx);
        const p = await api.obraLista({ clienteId: cliente.id });
        const { token } = await api.enviar(p.id);
        await api.publico.ver(token);
        const job = await esperarA(() => trabajo(p.id));
        await job.promote();
        await esperarA(
          async () =>
            ctx.dobles.notificador.de(
              cliente.email!,
              'PRESUPUESTO_RECORDATORIO',
            ).length > 0,
        );
        await new Promise((ok) => setTimeout(ok, 300));
        expect(
          ctx.dobles.notificador.enviados.filter(
            (m) =>
              m.tipo === 'PRESUPUESTO_NO_ABIERTO' &&
              m.datos.presupuestoId === p.id,
          ),
        ).toEqual([]);
      });

      it('si ya lo aceptó o lo anularon, el recordatorio no sale', async () => {
        const cliente = await crearCliente(ctx);
        const p = await api.obraLista({ clienteId: cliente.id });
        await api.enviar(p.id);
        await api.post(`/presupuestos/${p.id}/anular`, {
          motivo: 'El cliente desistió',
        });
        // Anular puede sacar el trabajo de la cola; si quedó, al correr no hace nada.
        await (await trabajo(p.id))?.promote();
        await new Promise((ok) => setTimeout(ok, 500));
        expect(
          ctx.dobles.notificador.de(cliente.email!, 'PRESUPUESTO_RECORDATORIO'),
        ).toEqual([]);
      });
    });
  });
});
