// T010 · RF-2: cuenta del cliente desde el presupuesto aceptado (link simulado hasta la spec 003).
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { CLAVE, crearUsuario, emailUnico } from './apoyo/datos.js';
import { cookieRefresh } from './apoyo/sesion.js';

describe('Cuenta del cliente desde el presupuesto (RF-2)', () => {
  let ctx: Contexto;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
  });

  afterAll(async () => {
    await ctx.cerrar();
  });

  function presupuestoAceptado() {
    const token = `pres-${randomUUID()}`;
    const presupuestoId = randomUUID();
    ctx.dobles.presupuestos.aceptado(token, presupuestoId);
    return { token, presupuestoId };
  }

  const registro = (datos: Record<string, unknown>) =>
    ctx.http().post('/api/v1/auth/registro-cliente').send(datos);

  it('crea la cuenta vinculada al presupuesto y entra directo (CA-2.1)', async () => {
    const { token, presupuestoId } = presupuestoAceptado();
    const email = emailUnico('cli');

    const res = await registro({
      tokenPresupuesto: token,
      nombre: 'Carla',
      apellido: 'Ruiz',
      email,
      telefono: '+5491100000000',
      password: CLAVE,
    });

    expect(res.status).toBe(201);
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.usuario).toMatchObject({
      perfil: 'CLIENTE',
      nombre: 'Carla',
      apellido: 'Ruiz',
    });
    expect(cookieRefresh(res)).toBeDefined();

    const usuario = await ctx.prisma.usuario.findUniqueOrThrow({
      where: { email },
    });
    expect(usuario).toMatchObject({
      perfil: 'CLIENTE',
      estado: 'ACTIVA',
      telefono: '+5491100000000',
    });
    expect(ctx.dobles.presupuestos.vinculos).toContainEqual({
      presupuestoId,
      usuarioId: usuario.id,
    });
    expect(ctx.dobles.clientes.llamadas).toContainEqual(
      expect.objectContaining({ usuarioId: usuario.id, presupuestoId }),
    );
  });

  it('acepta los datos fiscales en el mismo paso (CA-2.3)', async () => {
    const { token } = presupuestoAceptado();
    const datosFiscales = {
      tipoDocumento: 'CUIT',
      numero: '20-12345678-6',
      condicionIva: 'MONOTRIBUTO',
      razonSocial: 'Ruiz SRL',
    };

    const res = await registro({
      tokenPresupuesto: token,
      nombre: 'Carla',
      apellido: 'Ruiz',
      email: emailUnico('cli'),
      telefono: '+5491100000000',
      password: CLAVE,
      datosFiscales,
    });

    expect(res.status).toBe(201);
    expect(ctx.dobles.clientes.llamadas.at(-1)?.datosFiscales).toEqual({
      ...datosFiscales,
      numero: '20123456786', // normalizado a dígitos
    });
  });

  // T046: DNI o CUIT con validación de formato.
  it('acepta el DNI y lo pasa normalizado', async () => {
    const { token } = presupuestoAceptado();
    const res = await registro({
      tokenPresupuesto: token,
      nombre: 'Carla',
      apellido: 'Ruiz',
      email: emailUnico('cli'),
      telefono: '+5491100000000',
      password: CLAVE,
      datosFiscales: { tipoDocumento: 'DNI', numero: '12.345.678' },
    });
    expect(res.status).toBe(201);
    expect(ctx.dobles.clientes.llamadas.at(-1)?.datosFiscales).toEqual({
      tipoDocumento: 'DNI',
      numero: '12345678',
    });
  });

  it.each([
    [{ tipoDocumento: 'DNI', numero: '123' }],
    [{ tipoDocumento: 'CUIT', numero: '20-12345678-9' }],
  ])('rechaza un documento mal formado: %j', async (datosFiscales) => {
    const { token } = presupuestoAceptado();
    const res = await registro({
      tokenPresupuesto: token,
      nombre: 'Carla',
      apellido: 'Ruiz',
      email: emailUnico('cli'),
      telefono: '+5491100000000',
      password: CLAVE,
      datosFiscales,
    });
    esProblema(res, 400, 'VALIDACION');
    expect(res.body.errores).toContainEqual(
      expect.objectContaining({ campo: 'datosFiscales.numero' }),
    );
  });

  it('los datos fiscales pueden completarse después (CA-2.3)', async () => {
    const { token } = presupuestoAceptado();
    const res = await registro({
      tokenPresupuesto: token,
      nombre: 'Carla',
      apellido: 'Ruiz',
      email: emailUnico('cli'),
      telefono: '+5491100000000',
      password: CLAVE,
    });
    expect(res.status).toBe(201);
  });

  it('con un email ya registrado pide iniciar sesión (CA-2.2)', async () => {
    const existente = await crearUsuario(ctx, { perfil: 'CLIENTE' });
    const { token } = presupuestoAceptado();

    const res = await registro({
      tokenPresupuesto: token,
      nombre: 'Carla',
      apellido: 'Ruiz',
      email: existente.email,
      telefono: '+5491100000000',
      password: CLAVE,
    });
    esProblema(res, 409, 'CUENTA_EXISTENTE');
  });

  it('al iniciar sesión con el token del presupuesto lo vincula a la cuenta existente (CA-2.2)', async () => {
    const existente = await crearUsuario(ctx, { perfil: 'CLIENTE' });
    const { token, presupuestoId } = presupuestoAceptado();

    await ctx
      .http()
      .post('/api/v1/auth/login')
      .send({
        email: existente.email,
        password: CLAVE,
        tokenPresupuesto: token,
      })
      .expect(200);

    expect(ctx.dobles.presupuestos.vinculos).toContainEqual({
      presupuestoId,
      usuarioId: existente.id,
    });
    expect(ctx.dobles.clientes.llamadas).toContainEqual(
      expect.objectContaining({ usuarioId: existente.id, presupuestoId }),
    );
  });

  it('rechaza un token de presupuesto inválido', async () => {
    const res = await registro({
      tokenPresupuesto: 'no-existe',
      nombre: 'Carla',
      apellido: 'Ruiz',
      email: emailUnico('cli'),
      telefono: '+5491100000000',
      password: CLAVE,
    });
    esProblema(res, 400, 'TOKEN_INVALIDO');
  });

  it('exige contraseña de al menos 10 caracteres y los datos de CA-2.1', async () => {
    const { token } = presupuestoAceptado();
    const res = await registro({
      tokenPresupuesto: token,
      nombre: 'Carla',
      email: emailUnico(),
      password: 'corta',
    });
    esProblema(res, 400, 'VALIDACION');
    expect(res.body.errores.map((e: { campo: string }) => e.campo)).toEqual(
      expect.arrayContaining(['apellido', 'telefono', 'password']),
    );
  });

  // T052 · R6: el alta crea el usuario y su auditoría juntos; un email repetido
  // en paralelo nunca termina en 500.
  describe('altas simultáneas con el mismo email (T052)', () => {
    it('por registro: una crea la cuenta y la otra recibe CUENTA_EXISTENTE', async () => {
      const email = emailUnico('carrera');
      const intento = () => {
        const { token } = presupuestoAceptado();
        return registro({
          tokenPresupuesto: token,
          nombre: 'Carla',
          apellido: 'Ruiz',
          email,
          telefono: '+5491100000000',
          password: CLAVE,
        });
      };
      const respuestas = await Promise.all([intento(), intento(), intento()]);
      const estados = respuestas.map((r) => r.status).sort((a, b) => a - b);
      expect(estados).toEqual([201, 409, 409]);
      for (const r of respuestas.filter((x) => x.status === 409))
        expect(r.body.codigo).toBe('CUENTA_EXISTENTE');

      const usuario = await ctx.prisma.usuario.findUniqueOrThrow({
        where: { email },
      });
      expect(
        await ctx.prisma.registroAuditoria.count({
          where: { accion: 'CLIENTE_ALTA', usuarioId: usuario.id },
        }),
      ).toBe(1);
    });

    it('con Google: una crea la cuenta y las demás reciben CUENTA_EXISTENTE o CREDENCIALES_INVALIDAS', async () => {
      const email = emailUnico('carrera-g');
      const intento = (i: number) => {
        const { token } = presupuestoAceptado();
        const idToken = `carrera-${i}-${email}`;
        ctx.dobles.google.registrar(idToken, {
          sub: `sub-${i}-${email}`,
          email,
          emailVerificado: true,
          nombre: 'G',
          apellido: 'O',
        });
        return ctx
          .http()
          .post('/api/v1/auth/google')
          .send({ idToken, tokenPresupuesto: token });
      };
      const respuestas = await Promise.all([0, 1, 2].map(intento));
      // T058: la que pierde recibe CUENTA_EXISTENTE (alta en carrera) o, si
      // llega cuando la cuenta ya existe con otro Google, CREDENCIALES_INVALIDAS.
      for (const r of respuestas.filter((x) => x.status !== 201))
        expect([
          [409, 'CUENTA_EXISTENTE'],
          [401, 'CREDENCIALES_INVALIDAS'],
        ]).toContainEqual([r.status, r.body.codigo]);
      expect(respuestas.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await ctx.prisma.usuario.count({ where: { email } })).toBe(1);
    });
  });
});
