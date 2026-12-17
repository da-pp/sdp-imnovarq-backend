// Spec 008, T008: recordatorio al cliente a los 3 días sin respuesta (CA-6.5).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { apiDiseno } from './apoyo/diseno.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { BarridoDiseno } from '../../src/modules/diseno/avisos/barrido.js';

const DIA = 24 * 3_600_000;

describe('Recordatorio del diseño (CA-6.5)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiDiseno>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    const adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiDiseno(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  const correr = () => ctx.app.get(BarridoDiseno).recordatorios();
  const corrido = (ms: number) => ctx.dobles.reloj.avanzar(ms);

  it('a los 3 días corridos sin respuesta: uno al cliente y uno a la Arquitecta, una sola vez', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { vid } = await api.v1Publicada(o);
    try {
      corrido(3 * DIA - 3_600_000);
      await correr();
      expect(
        ctx.dobles.notificador.de(o.usuario.email, 'DISENO_RECORDATORIO'),
      ).toHaveLength(0);
      corrido(2 * 3_600_000);
      await correr();
      await correr();
      expect(
        ctx.dobles.notificador.de(o.usuario.email, 'DISENO_RECORDATORIO'),
      ).toHaveLength(1);
      const aArq = ctx.dobles.notificador
        .de(arq.email, 'DISENO_SIN_RESPUESTA')
        .filter((m) => m.datos.obraId === o.obra.id);
      expect(aArq).toHaveLength(1);
      expect(aArq[0].datos).toMatchObject({ ambiente: 'Cocina', numero: 1 });
      expect(
        (
          await ctx.prisma.versionDiseno.findUniqueOrThrow({
            where: { id: vid },
          })
        ).recordatorioEnviadoEn,
      ).not.toBeNull();
    } finally {
      corrido(-(3 * DIA + 3_600_000));
    }
  });

  it('si el cliente respondió (un marcador), no hay recordatorio', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { vid, archivoId } = await api.v1Publicada(o);
    try {
      corrido(3_600_000);
      expect((await api.marcar(vid, archivoId, o.cliente)).status).toBe(201);
      corrido(4 * DIA);
      await correr();
      expect(
        ctx.dobles.notificador.de(o.usuario.email, 'DISENO_RECORDATORIO'),
      ).toHaveLength(0);
    } finally {
      corrido(-(4 * DIA + 3_600_000));
    }
  });

  it('marcarla lista para aprobar vuelve a contar desde ahí', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { vid, archivoId } = await api.v1Publicada(o);
    try {
      expect((await api.marcar(vid, archivoId, o.cliente)).status).toBe(201);
      corrido(DIA);
      await api.accion(vid, 'lista-para-aprobar', o.dis);
      corrido(2 * DIA);
      await correr();
      expect(
        ctx.dobles.notificador.de(o.usuario.email, 'DISENO_RECORDATORIO'),
      ).toHaveLength(0);
      corrido(DIA);
      await correr();
      expect(
        ctx.dobles.notificador.de(o.usuario.email, 'DISENO_RECORDATORIO'),
      ).toHaveLength(1);
    } finally {
      corrido(-4 * DIA);
    }
  });
});
