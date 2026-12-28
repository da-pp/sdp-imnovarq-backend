// T009 · RF-4: citas con su máquina de estados (estados.md), reprogramación que
// crea una cita nueva, transiciones simultáneas, superposición y confirmación.
// T010 (parte e2e): el recordatorio de 24 h sigue a la cita en la cola.
import { getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearCliente } from './apoyo/datos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const HORA = 3_600_000;
const DIA = 24 * HORA;

/**
 * Un horario propio de cada test, lejos de los de otros archivos: la agenda es
 * una sola (la de la Arquitecta) y la superposición mira todas sus citas.
 */
const horario = () =>
  new Date(
    Date.UTC(2031, 0, 1, 13) +
      Math.floor(Math.random() * 3_000) * DIA +
      Math.floor(Math.random() * 6) * HORA,
  );

describe('Citas (RF-4)', () => {
  let ctx: Contexto;
  let arq: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  const agendar = async (datos: Record<string, unknown> = {}) => {
    const clienteId =
      (datos.clienteId as string | undefined) ?? (await crearCliente(ctx)).id;
    return ctx
      .http()
      .post('/api/v1/citas')
      .set(arq.auth)
      .send({
        inicio: horario().toISOString(),
        duracionMin: 60,
        lugar: 'Av. Siempreviva 742',
        motivo: 'PRIMERA_REUNION',
        ...datos,
        clienteId,
      });
  };
  const accion = (id: string, que: string, datos: object = {}) =>
    ctx.http().post(`/api/v1/citas/${id}/${que}`).set(arq.auth).send(datos);
  const auditorias = (accion: string, entidadId: string) =>
    ctx.prisma.registroAuditoria.findMany({
      where: { accion, entidad: 'cita', entidadId },
    });
  // Se busca al usarla: hasta que exista, cada test falla por su cuenta.
  const trabajo = (citaId: string) =>
    ctx.app
      .get<Queue>(getQueueToken('recordatorios'))
      .getJob(`recordatorio-${citaId}`);

  describe('agendar (CA-4.1)', () => {
    it('crea la cita Agendada con sus datos y la audita', async () => {
      const inicio = horario();
      const res = await agendar({
        inicio: inicio.toISOString(),
        duracionMin: 90,
        motivo: 'RELEVAMIENTO',
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        estado: 'AGENDADA',
        inicio: inicio.toISOString(),
        duracionMin: 90,
        lugar: 'Av. Siempreviva 742',
        motivo: 'RELEVAMIENTO',
        citaAnteriorId: null,
        superposiciones: [],
      });
      const [registro] = await auditorias('CITA_AGENDADA', res.body.id);
      expect(registro.usuarioId).toBe(arq.usuarioId);
    });

    it('virtual con link', async () => {
      const res = await agendar({
        lugar: undefined,
        link: 'https://meet.google.com/abc-defg-hij',
      });
      expect(res.status).toBe(201);
      expect(res.body.link).toBe('https://meet.google.com/abc-defg-hij');
    });

    it('sin lugar ni link, o con duración inválida, es un error de validación', async () => {
      esProblema(await agendar({ lugar: undefined }), 400, 'VALIDACION');
      esProblema(await agendar({ duracionMin: 0 }), 400, 'VALIDACION');
    });

    it('para un cliente inexistente es 404', async () => {
      esProblema(
        await agendar({ clienteId: randomUUID() }),
        404,
        'NO_ENCONTRADO',
      );
    });

    it('solo la Arquitecta agenda (regla 1)', async () => {
      const disenador = await sesionComo(ctx, 'DISENADOR');
      const cliente = await crearCliente(ctx);
      esProblema(
        await ctx.http().post('/api/v1/citas').set(disenador.auth).send({
          clienteId: cliente.id,
          inicio: horario().toISOString(),
          duracionMin: 30,
          lugar: 'X',
          motivo: 'OTRO',
        }),
        403,
        'SIN_PERMISO',
      );
    });
  });

  describe('alta idempotente con id del cliente (Constitución VI, H7)', () => {
    const cuerpo = async () => ({
      id: randomUUID(),
      clienteId: (await crearCliente(ctx)).id,
      inicio: horario().toISOString(),
    });

    it('mismo id y mismo cuerpo: devuelve la cita existente (200), un solo registro y sin otra confirmación', async () => {
      const datos = await cuerpo();
      const primera = await agendar({ ...datos, enviarConfirmacion: true });
      expect(primera.status).toBe(201);
      expect(primera.body).toMatchObject({ id: datos.id, estado: 'AGENDADA' });
      expect(primera.body.actualizadoEn).toEqual(expect.any(String));
      const email = (
        await ctx.prisma.cliente.findUniqueOrThrow({
          where: { id: datos.clienteId },
        })
      ).email!;
      const enviadas = ctx.dobles.notificador.de(email, 'CITA_CONFIRMACION');

      const reintento = await agendar({ ...datos, enviarConfirmacion: true });
      expect(reintento.status).toBe(200);
      expect(primera.body.confirmacionEnviada).toBe(true);
      // El reintento no envió nada y lo dice (H20).
      expect(reintento.body).toEqual({
        ...primera.body,
        confirmacionEnviada: false,
      });
      expect(await ctx.prisma.cita.count({ where: { id: datos.id } })).toBe(1);
      expect(await auditorias('CITA_AGENDADA', datos.id)).toHaveLength(1);
      expect(
        ctx.dobles.notificador.de(email, 'CITA_CONFIRMACION'),
      ).toHaveLength(enviadas.length);
    });

    it('mismo id con otro cuerpo: 409 ID_EN_USO', async () => {
      const datos = await cuerpo();
      expect((await agendar(datos)).status).toBe(201);
      esProblema(
        await agendar({ ...datos, duracionMin: 30 }),
        409,
        'ID_EN_USO',
      );
      esProblema(
        await agendar({ ...datos, clienteId: (await crearCliente(ctx)).id }),
        409,
        'ID_EN_USO',
      );
    });

    it('dos altas simultáneas con el mismo id y cuerpo: un solo registro', async () => {
      for (let i = 0; i < 5; i++) {
        const datos = await cuerpo();
        const respuestas = await Promise.all([agendar(datos), agendar(datos)]);
        expect(respuestas.map((r) => r.status).sort((a, b) => a - b)).toEqual([
          200, 201,
        ]);
        expect(
          await ctx.prisma.cita.count({
            where: { clienteId: datos.clienteId },
          }),
        ).toBe(1);
      }
    });
  });

  describe('cliente Inactivo (H15)', () => {
    it('no se le agenda una cita: 409 CLIENTE_INACTIVO', async () => {
      const inactivo = await crearCliente(ctx, { estado: 'INACTIVO' });
      esProblema(
        await agendar({ clienteId: inactivo.id }),
        409,
        'CLIENTE_INACTIVO',
      );
      expect(
        await ctx.prisma.cita.count({ where: { clienteId: inactivo.id } }),
      ).toBe(0);
    });

    it('su cita agendada no se reprograma (409), pero se puede cancelar', async () => {
      const cliente = await crearCliente(ctx);
      const a = await agendar({ clienteId: cliente.id });
      await ctx.prisma.cliente.update({
        where: { id: cliente.id },
        data: { estado: 'INACTIVO' },
      });
      esProblema(
        await accion(a.body.id, 'reprogramar', {
          inicio: horario().toISOString(),
        }),
        409,
        'CLIENTE_INACTIVO',
      );
      const sigue = await ctx.prisma.cita.findUniqueOrThrow({
        where: { id: a.body.id },
      });
      expect(sigue.estado).toBe('AGENDADA');
      const cancelada = await accion(a.body.id, 'cancelar', {
        motivo: 'El cliente no sigue',
      });
      expect(cancelada.status).toBe(200);
    });
  });

  describe('superposición (CA-4.2)', () => {
    it('avisa si se superpone con otra cita Agendada, pero guarda', async () => {
      const inicio = horario();
      const primera = await agendar({ inicio: inicio.toISOString() });
      const segunda = await agendar({
        inicio: new Date(inicio.getTime() + 30 * 60_000).toISOString(),
      });
      expect(segunda.status).toBe(201);
      expect(segunda.body.superposiciones).toEqual([
        expect.objectContaining({ tipo: 'CITA', citaId: primera.body.id }),
      ]);
    });

    it('al reprogramar también avisa, sin contar la cita original (H6)', async () => {
      const inicio = horario();
      const otra = await agendar({ inicio: inicio.toISOString() });
      const original = await agendar();
      const res = await accion(original.body.id, 'reprogramar', {
        inicio: new Date(inicio.getTime() + 30 * 60_000).toISOString(),
      });
      expect(res.status).toBe(201);
      expect(res.body.superposiciones).toEqual([
        expect.objectContaining({ tipo: 'CITA', citaId: otra.body.id }),
      ]);
      expect(res.body.confirmacionEnviada).toBe(false);

      // Moverla un rato dentro de su propio horario no se avisa a sí misma.
      const sola = await agendar();
      const corrida = await accion(sola.body.id, 'reprogramar', {
        inicio: new Date(
          new Date(sola.body.inicio).getTime() + 15 * 60_000,
        ).toISOString(),
      });
      // El horario es al azar y la base se comparte: se verifica que no se
      // avise a sí misma, no que el horario esté libre de citas de otros tests.
      expect(corrida.status).toBe(201);
      expect(
        corrida.body.superposiciones.map((x: { citaId?: string }) => x.citaId),
      ).not.toContain(sola.body.id);
    });

    it('las citas canceladas no cuentan, y una cita que termina justo cuando empieza otra tampoco', async () => {
      const inicio = horario();
      const cancelada = await agendar({ inicio: inicio.toISOString() });
      await accion(cancelada.body.id, 'cancelar', { motivo: 'Lluvia' });
      const res = await agendar({ inicio: inicio.toISOString() });
      expect(res.body.superposiciones).toEqual([]);

      const contigua = await agendar({
        inicio: new Date(inicio.getTime() + HORA).toISOString(),
      });
      expect(contigua.body.superposiciones).toEqual([]);
    });
  });

  describe('confirmación (CA-4.3)', () => {
    it('si se pide y el cliente tiene email, le llega con fecha y lugar', async () => {
      const cliente = await crearCliente(ctx);
      const res = await agendar({
        clienteId: cliente.id,
        enviarConfirmacion: true,
      });
      expect(res.body.confirmacionEnviada).toBe(true);
      const { datos } = ctx.dobles.notificador.ultimo(
        cliente.email!,
        'CITA_CONFIRMACION',
      );
      expect(datos).toMatchObject({
        citaId: res.body.id,
        inicio: res.body.inicio,
        lugar: 'Av. Siempreviva 742',
      });
    });

    it('al reprogramar se puede enviar la confirmación del nuevo horario (H6)', async () => {
      const cliente = await crearCliente(ctx);
      const original = await agendar({ clienteId: cliente.id });
      const nuevoInicio = horario();
      const res = await accion(original.body.id, 'reprogramar', {
        inicio: nuevoInicio.toISOString(),
        enviarConfirmacion: true,
      });
      expect(res.status).toBe(201);
      expect(res.body.confirmacionEnviada).toBe(true);
      const { datos } = ctx.dobles.notificador.ultimo(
        cliente.email!,
        'CITA_CONFIRMACION',
      );
      expect(datos).toMatchObject({
        citaId: res.body.id,
        inicio: nuevoInicio.toISOString(),
        lugar: 'Av. Siempreviva 742',
      });
    });

    describe('si el email falla después de guardar (H20)', () => {
      const fallaLaConfirmacion = () => {
        const real = ctx.dobles.notificador.enviar.bind(ctx.dobles.notificador);
        const envio = vi
          .spyOn(ctx.dobles.notificador, 'enviar')
          .mockImplementation(async (m) => {
            if (m.tipo === 'CITA_CONFIRMACION')
              throw new Error(`SMTP caído para ${m.para}`);
            return real(m);
          });
        const avisos = vi.spyOn(Logger.prototype, 'warn');
        const errores = vi.spyOn(Logger.prototype, 'error');
        return {
          logs: () =>
            JSON.stringify([...avisos.mock.calls, ...errores.mock.calls]),
          restaurar: () => {
            envio.mockRestore();
            avisos.mockRestore();
            errores.mockRestore();
          },
        };
      };
      const conNombre = () =>
        crearCliente(ctx, { nombre: `Rigoberta${randomUUID().slice(0, 8)}` });

      it('el alta responde bien con confirmacionEnviada en false y log sin datos personales', async () => {
        const cliente = await conNombre();
        const falla = fallaLaConfirmacion();
        try {
          const res = await agendar({
            id: randomUUID(),
            clienteId: cliente.id,
            enviarConfirmacion: true,
          });
          expect(res.status).toBe(201);
          expect(res.body).toMatchObject({
            estado: 'AGENDADA',
            confirmacionEnviada: false,
          });
          expect(
            await ctx.prisma.cita.count({ where: { id: res.body.id } }),
          ).toBe(1);
          const logs = falla.logs();
          expect(logs).toContain('confirmación');
          expect(logs).not.toContain(cliente.email!);
          expect(logs).not.toContain(cliente.nombre);
        } finally {
          falla.restaurar();
        }
      });

      it('la reprogramación responde bien con confirmacionEnviada en false y log sin datos personales', async () => {
        const cliente = await conNombre();
        const original = await agendar({ clienteId: cliente.id });
        const falla = fallaLaConfirmacion();
        try {
          const res = await accion(original.body.id, 'reprogramar', {
            inicio: horario().toISOString(),
            enviarConfirmacion: true,
          });
          expect(res.status).toBe(201);
          expect(res.body).toMatchObject({
            estado: 'AGENDADA',
            citaAnteriorId: original.body.id,
            confirmacionEnviada: false,
          });
          const logs = falla.logs();
          expect(logs).toContain('confirmación');
          expect(logs).not.toContain(cliente.email!);
          expect(logs).not.toContain(cliente.nombre);
        } finally {
          falla.restaurar();
        }
      });
    });

    it('sin email no se envía nada', async () => {
      const cliente = await crearCliente(ctx, { email: null });
      const res = await agendar({
        clienteId: cliente.id,
        enviarConfirmacion: true,
      });
      expect(res.status).toBe(201);
      expect(res.body.confirmacionEnviada).toBe(false);
    });
  });

  describe('estados (CA-4.4)', () => {
    it('realizar y cancelar con motivo, auditados', async () => {
      const a = await agendar();
      const realizada = await accion(a.body.id, 'realizar');
      expect(realizada.status).toBe(200);
      expect(realizada.body.estado).toBe('REALIZADA');
      expect(await auditorias('CITA_REALIZADA', a.body.id)).toHaveLength(1);

      const b = await agendar();
      const cancelada = await accion(b.body.id, 'cancelar', {
        motivo: 'El cliente viaja',
      });
      expect(cancelada.body).toMatchObject({
        estado: 'CANCELADA',
        motivoCancelacion: 'El cliente viaja',
      });
      const [registro] = await auditorias('CITA_CANCELADA', b.body.id);
      expect(registro.detalle).toMatchObject({
        antes: 'AGENDADA',
        despues: 'CANCELADA',
      });
    });

    it('cancelar exige motivo', async () => {
      const a = await agendar();
      esProblema(await accion(a.body.id, 'cancelar'), 400, 'VALIDACION');
    });

    it('reprogramar deja la original Reprogramada y crea una nueva Agendada enlazada', async () => {
      const original = await agendar();
      const nuevoInicio = horario();
      const res = await accion(original.body.id, 'reprogramar', {
        inicio: nuevoInicio.toISOString(),
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        estado: 'AGENDADA',
        inicio: nuevoInicio.toISOString(),
        citaAnteriorId: original.body.id,
        // Lo que no se cambia se copia de la original.
        duracionMin: 60,
        lugar: 'Av. Siempreviva 742',
        motivo: 'PRIMERA_REUNION',
      });
      expect(res.body.id).not.toBe(original.body.id);
      expect(
        (
          await ctx.prisma.cita.findUniqueOrThrow({
            where: { id: original.body.id },
          })
        ).estado,
      ).toBe('REPROGRAMADA');
      const [registro] = await auditorias(
        'CITA_REPROGRAMADA',
        original.body.id,
      );
      expect(registro.detalle).toMatchObject({ nuevaCitaId: res.body.id });
    });

    it('Realizada, Cancelada y Reprogramada son finales', async () => {
      const realizada = await agendar();
      await accion(realizada.body.id, 'realizar');
      const cancelada = await agendar();
      await accion(cancelada.body.id, 'cancelar', { motivo: 'x' });
      const reprogramada = await agendar();
      await accion(reprogramada.body.id, 'reprogramar', {
        inicio: horario().toISOString(),
      });
      for (const id of [
        realizada.body.id,
        cancelada.body.id,
        reprogramada.body.id,
      ]) {
        esProblema(await accion(id, 'realizar'), 409, 'TRANSICION_INVALIDA');
        esProblema(
          await accion(id, 'cancelar', { motivo: 'x' }),
          409,
          'TRANSICION_INVALIDA',
        );
        esProblema(
          await accion(id, 'reprogramar', { inicio: horario().toISOString() }),
          409,
          'TRANSICION_INVALIDA',
        );
      }
    });

    it('realizar y cancelar a la vez: una gana, la otra es 409 y hay una sola auditoría', async () => {
      for (let i = 0; i < 5; i++) {
        const a = await agendar();
        const respuestas = await Promise.all([
          accion(a.body.id, 'realizar'),
          accion(a.body.id, 'cancelar', { motivo: 'x' }),
        ]);
        expect(respuestas.map((r) => r.status).sort((x, y) => x - y)).toEqual([
          200, 409,
        ]);
        const transiciones = await ctx.prisma.registroAuditoria.count({
          where: {
            entidad: 'cita',
            entidadId: a.body.id,
            accion: { in: ['CITA_REALIZADA', 'CITA_CANCELADA'] },
          },
        });
        expect(transiciones).toBe(1);
      }
    });

    it('dos reprogramaciones simultáneas crean una sola cita nueva', async () => {
      for (let i = 0; i < 5; i++) {
        const a = await agendar();
        const respuestas = await Promise.all([
          accion(a.body.id, 'reprogramar', { inicio: horario().toISOString() }),
          accion(a.body.id, 'reprogramar', { inicio: horario().toISOString() }),
        ]);
        expect(respuestas.map((r) => r.status).sort((x, y) => x - y)).toEqual([
          201, 409,
        ]);
        expect(
          await ctx.prisma.cita.count({ where: { citaAnteriorId: a.body.id } }),
        ).toBe(1);
      }
    });
  });

  describe('agenda (CA-4.5)', () => {
    it('lista las citas del rango, sin las reprogramadas ni las canceladas', async () => {
      const inicio = horario();
      const vigente = await agendar({ inicio: inicio.toISOString() });
      const movida = await agendar({
        inicio: new Date(inicio.getTime() + 2 * HORA).toISOString(),
      });
      const nueva = await accion(movida.body.id, 'reprogramar', {
        inicio: new Date(inicio.getTime() + 4 * HORA).toISOString(),
      });
      const res = await ctx
        .http()
        .get('/api/v1/agenda')
        .query({
          desde: new Date(inicio.getTime() - HORA).toISOString(),
          hasta: new Date(inicio.getTime() + 6 * HORA).toISOString(),
        })
        .set(arq.auth);
      expect(res.status).toBe(200);
      const ids = res.body.citas.map((c: { id: string }) => c.id);
      expect(ids).toEqual(
        expect.arrayContaining([vigente.body.id, nueva.body.id]),
      );
      expect(ids).not.toContain(movida.body.id);
      expect(res.body.ocupados).toEqual([]);
    });
  });

  describe('recordatorio de 24 h (CA-4.3, T010)', () => {
    it('se programa 24 h antes de la cita si el cliente tiene email', async () => {
      const inicio = horario();
      const res = await agendar({ inicio: inicio.toISOString() });
      const job = await esperarA(() => trabajo(res.body.id));
      const esperado =
        inicio.getTime() - DIA - ctx.dobles.reloj.ahora().getTime();
      expect(Math.abs(job.opts.delay! - esperado)).toBeLessThan(10_000);
      expect(job.data).toEqual({
        citaId: res.body.id,
        inicio: inicio.toISOString(),
      });
    });

    it('sin email, o con la cita a menos de 24 h, no se programa', async () => {
      const sinEmail = await agendar({
        clienteId: (await crearCliente(ctx, { email: null })).id,
      });
      const pronto = await agendar({
        inicio: new Date(
          ctx.dobles.reloj.ahora().getTime() + 2 * HORA,
        ).toISOString(),
      });
      // La cola se alimenta en forma asíncrona: se da tiempo antes de afirmar la ausencia.
      await new Promise((ok) => setTimeout(ok, 500));
      expect(await trabajo(sinEmail.body.id)).toBeUndefined();
      expect(await trabajo(pronto.body.id)).toBeUndefined();
    });

    it('al reprogramar sale 24 h antes de la nueva y no de la original', async () => {
      const original = await agendar();
      await esperarA(() => trabajo(original.body.id));
      const nuevoInicio = horario();
      const nueva = await accion(original.body.id, 'reprogramar', {
        inicio: nuevoInicio.toISOString(),
      });
      await esperarA(async () => !(await trabajo(original.body.id)));
      const job = await esperarA(() => trabajo(nueva.body.id));
      expect(job.data.inicio).toBe(nuevoInicio.toISOString());
    });

    it('al cancelar o realizar se quita', async () => {
      const cancelada = await agendar();
      const realizada = await agendar();
      await esperarA(() => trabajo(cancelada.body.id));
      await esperarA(() => trabajo(realizada.body.id));
      await accion(cancelada.body.id, 'cancelar', { motivo: 'x' });
      await accion(realizada.body.id, 'realizar');
      await esperarA(async () => !(await trabajo(cancelada.body.id)));
      await esperarA(async () => !(await trabajo(realizada.body.id)));
    });
  });
});
