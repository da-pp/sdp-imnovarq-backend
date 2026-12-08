// T037 · CA-1.4 (H12): el prellenado del registro es público, así que tiene el
// límite de intentos de las rutas de acceso de la 001 y no expone una ficha
// que ya tiene cuenta. El link del presupuesto es un doble (la 003 no existe).
import { randomInt, randomUUID } from 'node:crypto';
import type { Contexto } from './apoyo/app-de-prueba.js';
import { crearCliente, crearClienteConCuenta } from './apoyo/datos.js';

const LIMITE_AUTH = 3;

/** Una IP distinta por test: Redis es compartido con los demás e2e. */
const ipNueva = () =>
  `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

describe('Prellenado del registro de cliente (CA-1.4, H12)', () => {
  let ctx: Contexto;
  let esProblema: typeof import('./apoyo/app-de-prueba.js').esProblema;

  beforeAll(async () => {
    // La configuración se valida al importar AppModule: el entorno va antes.
    vi.stubEnv('THROTTLE_LIMITE_AUTH', String(LIMITE_AUTH));
    vi.stubEnv('TRUST_PROXY', '1');
    const apoyo = await import('./apoyo/app-de-prueba.js');
    esProblema = apoyo.esProblema;
    ctx = await apoyo.crearAppDePrueba({ reales: ['clientes'] });
  });

  afterAll(async () => {
    await ctx?.cerrar();
    vi.unstubAllEnvs();
  });

  const prellenado = (token: string, ip = ipNueva()) =>
    ctx
      .http()
      .get('/api/v1/auth/registro-cliente/prellenado')
      .set('X-Forwarded-For', ip)
      .query({ token });

  it('tiene el límite de intentos de las rutas de acceso: 429 con Retry-After', async () => {
    const ip = ipNueva();
    for (let i = 0; i < LIMITE_AUTH; i++)
      await prellenado(`adivinado-${i}`, ip).expect(400);

    const res = await prellenado('adivinado-final', ip);
    esProblema(res, 429, 'DEMASIADOS_INTENTOS');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('comparte el contador con el resto de las rutas de acceso', async () => {
    const ip = ipNueva();
    for (let i = 0; i < LIMITE_AUTH; i++)
      await prellenado(`adivinado-${i}`, ip).expect(400);

    esProblema(
      await ctx
        .http()
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ip)
        .send({ email: `nadie-${randomUUID()}@prueba.com`, password: 'x' }),
      429,
      'DEMASIADOS_INTENTOS',
    );
  });

  it('con la ficha todavía sin cuenta devuelve sus datos', async () => {
    const ficha = await crearCliente(ctx, { nombre: 'Irene' });
    const token = randomUUID();
    ctx.dobles.presupuestos.aceptado(token, randomUUID(), ficha.id);

    const res = await prellenado(token).expect(200);
    expect(res.body).toMatchObject({ nombre: 'Irene', email: ficha.email });
  });

  it('si la ficha ya tiene cuenta responde vacío: no expone sus datos', async () => {
    const { ficha } = await crearClienteConCuenta(ctx);
    const token = randomUUID();
    ctx.dobles.presupuestos.aceptado(token, randomUUID(), ficha.id);

    const res = await prellenado(token).expect(200);
    expect(res.body).toEqual({ datosFiscales: {} });
  });
});
