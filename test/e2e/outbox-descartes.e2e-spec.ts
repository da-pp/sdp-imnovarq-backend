// N-009: un evento con consumidor que se descarta (agotó los reintentos o
// se rechazó) avisa a Sistema y queda auditado; el comando de reproceso lo
// vuelve a encolar y el consumidor hace su trabajo (la obra se crea igual).
import { NonRetryableMessageError } from '@nestjs/outbox';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiCobros } from './apoyo/cobros.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { ReprocesoDescartes } from '../../src/infraestructura/descartes.js';
import { CreacionObras } from '../../src/modules/obras/creacion/creacion.service.js';

describe('Eventos descartados del outbox (N-009)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let sis: Sesion;
  let api: ReturnType<typeof apiCobros>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    sis = await sesionComo(ctx, 'SISTEMA');
    api = apiCobros(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('si la seña validada se descarta, avisa a Sistema; al reprocesarla se crea la obra', async () => {
    const { p, cliente, cuotas } = await api.aceptada();
    const creacion = ctx.app.get(CreacionObras);
    const falla = vi
      .spyOn(creacion, 'alValidarSena')
      .mockRejectedValueOnce(new NonRetryableMessageError('base caída'));
    try {
      await api.pagar(adm, cliente, cuotas[0]);
      const aviso = await esperarA(async () =>
        ctx.dobles.notificador
          .de(sis.email, 'EVENTO_DESCARTADO')
          .find((m) => m.datos.clave === `sena-${p.id}`),
      );
      expect(aviso.datos).toMatchObject({
        topico: 'cobros.sena-validada',
        error: expect.stringContaining('base caída'),
      });
      expect(aviso.datos.comando).toContain('outbox:reprocesar');
      const registro = await esperarA(() =>
        ctx.prisma.registroAuditoria.findFirst({
          where: {
            accion: 'EVENTO_DESCARTADO',
            entidadId: aviso.datos.id as string,
          },
        }),
      );
      expect(registro.detalle).toMatchObject({
        topico: 'cobros.sena-validada',
      });
      expect(
        await ctx.prisma.obra.findUnique({ where: { presupuestoId: p.id } }),
      ).toBeNull();
    } finally {
      falla.mockRestore();
    }

    const n = await ctx.app
      .get(ReprocesoDescartes)
      .reprocesar({ topico: 'cobros.sena-validada' });
    expect(n).toBeGreaterThanOrEqual(1);
    const obra = await esperarA(() =>
      ctx.prisma.obra.findUnique({ where: { presupuestoId: p.id } }),
    );
    expect(obra.estado).toBe('PENDIENTE_DE_INICIO');
  });

  it('reprocesar sin filtro no se acepta', async () => {
    await expect(
      ctx.app.get(ReprocesoDescartes).reprocesar({}),
    ).rejects.toThrow(/tópico o id/);
  });
});
