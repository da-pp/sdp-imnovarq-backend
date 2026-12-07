// T037 · RNF de seguridad: límite de requests por IP, cabeceras y IP real detrás del proxy.
import { randomInt, randomUUID } from 'node:crypto';
import type { Contexto } from './apoyo/app-de-prueba.js';

const LIMITE_AUTH = 3;
const LIMITE_GENERAL = 5;

/** Una IP distinta por test: Redis es compartido con los demás e2e. */
const ipNueva = () =>
  `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

describe('Seguridad HTTP (T037)', () => {
  let ctx: Contexto;
  let esProblema: typeof import('./apoyo/app-de-prueba.js').esProblema;

  beforeAll(async () => {
    // La configuración se valida al importar AppModule: el entorno va antes.
    vi.stubEnv('THROTTLE_LIMITE_GENERAL', String(LIMITE_GENERAL));
    vi.stubEnv('THROTTLE_LIMITE_AUTH', String(LIMITE_AUTH));
    vi.stubEnv('TRUST_PROXY', '1');
    const apoyo = await import('./apoyo/app-de-prueba.js');
    esProblema = apoyo.esProblema;
    ctx = await apoyo.crearAppDePrueba();
  });

  afterAll(async () => {
    await ctx.cerrar();
    vi.unstubAllEnvs();
  });

  const login = (ip: string) =>
    ctx
      .http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      // Un email por intento: el bloqueo por email (CA-3.2) es otro mecanismo.
      .send({
        email: `nadie-${randomUUID()}@prueba.com`,
        password: 'clave-equivocada',
      });

  describe('límite de requests', () => {
    it('las rutas de acceso tienen un límite propio por IP y responden 429 con Retry-After', async () => {
      const ip = ipNueva();
      for (let i = 0; i < LIMITE_AUTH; i++) await login(ip).expect(401);

      const res = await login(ip);
      esProblema(res, 429, 'DEMASIADOS_INTENTOS');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('el límite de acceso cuenta todas las rutas de acceso juntas', async () => {
      const ip = ipNueva();
      for (let i = 0; i < LIMITE_AUTH; i++) {
        await ctx
          .http()
          .post('/api/v1/auth/recuperar')
          .set('X-Forwarded-For', ip)
          .send({ email: 'nadie@prueba.com' })
          .expect(202);
      }
      esProblema(await login(ip), 429, 'DEMASIADOS_INTENTOS');
    });

    it('cada IP tiene su propio contador (IP real desde X-Forwarded-For)', async () => {
      const ip = ipNueva();
      for (let i = 0; i < LIMITE_AUTH; i++) await login(ip).expect(401);
      await login(ip).expect(429);

      await login(ipNueva()).expect(401);
    });

    it('el resto de la API tiene un límite general por IP', async () => {
      const ip = ipNueva();
      const yo = () => ctx.http().get('/api/v1/yo').set('X-Forwarded-For', ip);
      for (let i = 0; i < LIMITE_GENERAL; i++) await yo().expect(401);
      esProblema(await yo(), 429, 'DEMASIADOS_INTENTOS');
    });

    it('el chequeo de salud no tiene límite (lo consultan Docker y el proxy)', async () => {
      const ip = ipNueva();
      for (let i = 0; i < LIMITE_GENERAL + 2; i++) {
        await ctx
          .http()
          .get('/api/v1/salud')
          .set('X-Forwarded-For', ip)
          .expect(200);
      }
    });

    it('la auditoría registra la IP real del cliente', async () => {
      const ip = ipNueva();
      await login(ip).expect(401);
      const registro = await ctx.prisma.registroAuditoria.findFirst({
        where: { accion: 'LOGIN_FALLIDO', ip },
      });
      expect(registro).not.toBeNull();
    });
  });

  describe('cabeceras de seguridad', () => {
    it('la API envía las cabeceras de helmet y no revela el framework', async () => {
      const res = await ctx.http().get('/api/v1/salud').expect(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['strict-transport-security']).toMatch(/max-age=/);
      expect(res.headers['content-security-policy']).toMatch(
        /frame-ancestors 'none'/,
      );
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('la documentación de la API sigue funcionando', async () => {
      await ctx.http().get('/api/docs/').expect(200);
      await ctx.http().get('/api/openapi.json').expect(200);
    });
  });
});
