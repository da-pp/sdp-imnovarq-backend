// T066 · R2: el error de Resend no lleva el cuerpo de la respuesta, que puede
// repetir el destinatario (dato personal) y terminaría en los logs del worker.
import type { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import type { Mensaje } from '../../common/puertos.js';
import { EnvioEmails } from './notificador.js';

const config = (valores: Record<string, string>) =>
  ({ get: (k: string) => valores[k] }) as unknown as ConfigService;

const job = {
  id: '1',
  queueName: 'emails',
  data: {
    tipo: 'PERMISO_CAMBIADO',
    para: 'cliente@innovarq.test',
    datos: {
      por: 'u-1',
      porNombre: 'Sofía Pérez',
      fecha: '2026-12-07T15:30:00.000Z',
      cambios: [],
    },
  },
} as unknown as Job<Mensaje>;

describe('EnvioEmails (R2)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('si Resend falla, el error dice el status pero no el cuerpo', async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        text: () =>
          Promise.resolve('{"message":"Invalid `to`: cliente@innovarq.test"}'),
        body: { cancel },
      }),
    );
    const envio = new EnvioEmails(
      config({ RESEND_API_KEY: 're_test', WEB_URL: 'https://app.test' }),
    );

    const error = await envio.process(job).catch((e: Error) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('422');
    expect((error as Error).message).not.toContain('cliente@innovarq.test');
    expect(cancel).toHaveBeenCalled();
  });
});
