// T046 (spec 003, H13): el link público del presupuesto tiene su propio límite
// de intentos por IP, más estricto que el general: adivinar tokens es caro.
import { randomInt } from 'node:crypto';
import type { Contexto } from './apoyo/app-de-prueba.js';

const LIMITE_LINK = 3;

/** Una IP distinta por test: Redis es compartido con los demás e2e. */
const ipNueva = () =>
  `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

describe('Límite de intentos del link del presupuesto (RNF, H13)', () => {
  let ctx: Contexto;
  let esProblema: typeof import('./apoyo/app-de-prueba.js').esProblema;

  beforeAll(async () => {
    // La configuración se valida al importar AppModule: el entorno va antes.
    vi.stubEnv('THROTTLE_LIMITE_LINK', String(LIMITE_LINK));
    vi.stubEnv('TRUST_PROXY', '1');
    const apoyo = await import('./apoyo/app-de-prueba.js');
    esProblema = apoyo.esProblema;
    ctx = await apoyo.crearAppDePrueba({
      reales: ['presupuestos', 'clientes'],
    });
  });

  afterAll(async () => {
    await ctx?.cerrar();
    vi.unstubAllEnvs();
  });

  const link = (token: string, ip: string) =>
    ctx
      .http()
      .get(`/api/v1/publico/presupuestos/${token}`)
      .set('X-Forwarded-For', ip);

  it('pasado el límite responde 429 con Retry-After', async () => {
    const ip = ipNueva();
    for (let i = 0; i < LIMITE_LINK; i++)
      await link(`adivinado-${i}`, ip).expect(404);

    const res = await link('adivinado-final', ip);
    esProblema(res, 429, 'DEMASIADOS_INTENTOS');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('no afecta al resto de la API desde la misma IP', async () => {
    const ip = ipNueva();
    for (let i = 0; i <= LIMITE_LINK; i++) await link(`adivinado-${i}`, ip);
    const res = await ctx
      .http()
      .get('/api/v1/salud')
      .set('X-Forwarded-For', ip);
    expect(res.status).not.toBe(429);
  });
});
