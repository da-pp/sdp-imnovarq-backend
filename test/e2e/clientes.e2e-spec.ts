// T005 · RF-1: alta de clientes, duplicados (también simultáneos), estados
// Potencial / Activo / Inactivo y vinculación con la cuenta (CA-1.4) con un
// doble del link de presupuesto, porque la spec 003 todavía no existe.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import {
  CLAVE,
  crearCliente,
  crearUsuario,
  emailUnico,
  telefonoUnico,
} from './apoyo/datos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Clientes (RF-1)', () => {
  let ctx: Contexto;
  let arq: Sesion;

  beforeAll(async () => {
    // El puerto de clientes es el real: la 002 lo implementa.
    ctx = await crearAppDePrueba({ reales: ['clientes'] });
    arq = await sesionComo(ctx, 'ARQUITECTA');
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  const alta = (datos: Record<string, unknown>, s: Sesion = arq) =>
    ctx.http().post('/api/v1/clientes').set(s.auth).send(datos);
  const accion = (id: string, que: string, datos: object = {}) =>
    ctx.http().post(`/api/v1/clientes/${id}/${que}`).set(arq.auth).send(datos);
  const auditorias = (accion: string, entidadId: string) =>
    ctx.prisma.registroAuditoria.findMany({
      where: { accion, entidad: 'cliente', entidadId },
    });

  describe('alta (CA-1.1, CA-1.3)', () => {
    it('con nombre, apellido y un medio de contacto queda Potencial y auditado', async () => {
      const email = emailUnico('potencial');
      const res = await alta({ nombre: 'Ana', apellido: 'Pérez', email });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        nombre: 'Ana',
        apellido: 'Pérez',
        email,
        telefono: null,
        estado: 'POTENCIAL',
        tieneCuenta: false,
      });
      const [registro] = await auditorias('CLIENTE_ALTA', res.body.id);
      expect(registro.usuarioId).toBe(arq.usuarioId);
      // Sin datos personales en el detalle (Constitución, privacidad).
      expect(JSON.stringify(registro.detalle ?? {})).not.toContain(email);
    });

    it('solo con teléfono, normalizado a E.164', async () => {
      const tel = telefonoUnico(); // +54911XXXXXXXX
      const nacional = `+54 9 11 ${tel.slice(6, 10)}-${tel.slice(10)}`;
      const res = await alta({
        nombre: 'Beto',
        apellido: 'Gómez',
        telefono: nacional,
      });
      expect(res.status).toBe(201);
      expect(res.body.telefono).toBe(tel);
    });

    it('sin email ni teléfono, o con un teléfono inválido, es un error de validación', async () => {
      esProblema(
        await alta({ nombre: 'Sin', apellido: 'Contacto' }),
        400,
        'VALIDACION',
      );
      esProblema(
        await alta({ nombre: 'Tel', apellido: 'Malo', telefono: '123' }),
        400,
        'VALIDACION',
      );
    });

    it('acepta los datos opcionales de empresa y contacto', async () => {
      const res = await alta({
        tipo: 'EMPRESA',
        nombre: 'Carla',
        apellido: 'Ruiz',
        razonSocial: 'Ruiz Hermanos SRL',
        tipoDocumento: 'CUIT',
        documento: '20-12345678-6',
        condicionIva: 'RESPONSABLE_INSCRIPTO',
        email: emailUnico('empresa'),
        comoConocio: 'Instagram',
        canalPreferido: 'WhatsApp',
        horarioContacto: 'Tardes',
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        tipo: 'EMPRESA',
        razonSocial: 'Ruiz Hermanos SRL',
        tipoDocumento: 'CUIT',
        documento: '20123456786',
        condicionIva: 'RESPONSABLE_INSCRIPTO',
        comoConocio: 'Instagram',
        canalPreferido: 'WhatsApp',
        horarioContacto: 'Tardes',
      });
    });

    it('un CUIT con dígito verificador inválido se rechaza', async () => {
      esProblema(
        await alta({
          nombre: 'Cuit',
          apellido: 'Malo',
          email: emailUnico(),
          tipoDocumento: 'CUIT',
          documento: '20123456780',
        }),
        400,
        'VALIDACION',
      );
    });

    it('solo la Arquitecta da de alta clientes (regla 1)', async () => {
      const disenador = await sesionComo(ctx, 'DISENADOR');
      esProblema(
        await alta(
          { nombre: 'X', apellido: 'Y', email: emailUnico() },
          disenador,
        ),
        403,
        'SIN_PERMISO',
      );
    });
  });

  describe('alta idempotente con id del cliente (Constitución VI, H7)', () => {
    const cuerpo = () => ({
      id: randomUUID(),
      nombre: 'Idem',
      apellido: 'Potente',
      email: emailUnico('idempotente'),
    });

    it('mismo id y mismo cuerpo: devuelve la ficha existente (200) y queda un solo registro', async () => {
      const datos = cuerpo();
      const primera = await alta(datos);
      expect(primera.status).toBe(201);
      expect(primera.body).toMatchObject({ id: datos.id, estado: 'POTENCIAL' });
      expect(primera.body.actualizadoEn).toEqual(expect.any(String));

      const reintento = await alta(datos);
      expect(reintento.status).toBe(200);
      expect(reintento.body).toEqual(primera.body);
      expect(await ctx.prisma.cliente.count({ where: { id: datos.id } })).toBe(
        1,
      );
      expect(await auditorias('CLIENTE_ALTA', datos.id)).toHaveLength(1);
    });

    it('mismo id con otro cuerpo: 409 ID_EN_USO y no cambia la ficha', async () => {
      const datos = cuerpo();
      expect((await alta(datos)).status).toBe(201);
      esProblema(await alta({ ...datos, nombre: 'Otro' }), 409, 'ID_EN_USO');
      esProblema(
        await alta({ ...datos, email: emailUnico('otro') }),
        409,
        'ID_EN_USO',
      );
      const ficha = await ctx.prisma.cliente.findUniqueOrThrow({
        where: { id: datos.id },
      });
      expect(ficha.nombre).toBe('Idem');
    });

    it('dos altas simultáneas con el mismo id y cuerpo: un solo registro', async () => {
      for (let i = 0; i < 5; i++) {
        const datos = cuerpo();
        const respuestas = await Promise.all([alta(datos), alta(datos)]);
        expect(respuestas.map((r) => r.status).sort((a, b) => a - b)).toEqual([
          200, 201,
        ]);
        expect(
          await ctx.prisma.cliente.count({ where: { email: datos.email } }),
        ).toBe(1);
        expect(await auditorias('CLIENTE_ALTA', datos.id)).toHaveLength(1);
      }
    });
  });

  describe('duplicados (CA-1.2)', () => {
    it('avisa antes de guardar si el email o el teléfono ya están en otra ficha', async () => {
      const existente = await crearCliente(ctx);
      const res = await ctx
        .http()
        .get('/api/v1/clientes/duplicados')
        .query({ email: existente.email!.toUpperCase() })
        .set(arq.auth);
      expect(res.status).toBe(200);
      expect(res.body.duplicados).toEqual([
        expect.objectContaining({ id: existente.id, estado: 'POTENCIAL' }),
      ]);

      const porTelefono = await ctx
        .http()
        .get('/api/v1/clientes/duplicados')
        .query({ telefono: existente.telefonoE164 })
        .set(arq.auth);
      expect(
        porTelefono.body.duplicados.map((d: { id: string }) => d.id),
      ).toEqual([existente.id]);
    });

    it('no duplica: responde 409 con la ficha existente para abrirla', async () => {
      const existente = await crearCliente(ctx);
      const res = await alta({
        nombre: 'Otra',
        apellido: 'Persona',
        telefono: existente.telefonoE164,
      });
      esProblema(res, 409, 'CLIENTE_DUPLICADO');
      expect(res.body.clienteId).toBe(existente.id);
    });

    it('dos altas simultáneas con el mismo email: una se crea y la otra recibe 409', async () => {
      for (let i = 0; i < 5; i++) {
        const email = emailUnico('simultaneo');
        const respuestas = await Promise.all([
          alta({ nombre: 'Uno', apellido: 'A', email }),
          alta({ nombre: 'Dos', apellido: 'B', email }),
        ]);
        expect(respuestas.map((r) => r.status).sort((a, b) => a - b)).toEqual([
          201, 409,
        ]);
        expect(await ctx.prisma.cliente.count({ where: { email } })).toBe(1);
      }
    });

    it('un cliente inactivo no bloquea un alta con el mismo email', async () => {
      const inactivo = await crearCliente(ctx, { estado: 'INACTIVO' });
      const res = await alta({
        nombre: 'Nuevo',
        apellido: 'Alta',
        email: inactivo.email,
      });
      expect(res.status).toBe(201);
    });

    it('el aviso incluye las fichas inactivas con su estado, para reactivarlas en lugar de duplicar (H1)', async () => {
      const inactivo = await crearCliente(ctx, { estado: 'INACTIVO' });
      const porEmail = await ctx
        .http()
        .get('/api/v1/clientes/duplicados')
        .query({ email: inactivo.email })
        .set(arq.auth);
      expect(porEmail.status).toBe(200);
      expect(porEmail.body.duplicados).toEqual([
        expect.objectContaining({ id: inactivo.id, estado: 'INACTIVO' }),
      ]);
      const porTelefono = await ctx
        .http()
        .get('/api/v1/clientes/duplicados')
        .query({ telefono: inactivo.telefonoE164 })
        .set(arq.auth);
      expect(porTelefono.body.duplicados).toEqual([
        expect.objectContaining({ id: inactivo.id, estado: 'INACTIVO' }),
      ]);
    });

    it('editar hacia un email de otra ficha también es 409', async () => {
      const [a, b] = [await crearCliente(ctx), await crearCliente(ctx)];
      const res = await ctx
        .http()
        .patch(`/api/v1/clientes/${a.id}`)
        .set(arq.auth)
        .send({ email: b.email });
      esProblema(res, 409, 'CLIENTE_DUPLICADO');
    });
  });

  describe('edición', () => {
    it('cambia los datos y audita qué campos cambiaron, sin sus valores personales', async () => {
      const c = await crearCliente(ctx);
      const nuevoEmail = emailUnico('editado');
      const res = await ctx
        .http()
        .patch(`/api/v1/clientes/${c.id}`)
        .set(arq.auth)
        .send({ email: nuevoEmail, horarioContacto: 'Mañanas' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        email: nuevoEmail,
        horarioContacto: 'Mañanas',
      });
      const [registro] = await auditorias('CLIENTE_EDITADO', c.id);
      expect(registro.detalle).toMatchObject({
        campos: expect.arrayContaining(['email', 'horarioContacto']),
      });
      expect(JSON.stringify(registro.detalle)).not.toContain(nuevoEmail);
    });
  });

  describe('edición sin dejar la ficha sin contacto (CA-1.1, H4)', () => {
    const editar = (id: string, cambios: object) =>
      ctx.http().patch(`/api/v1/clientes/${id}`).set(arq.auth).send(cambios);
    const sinTelefono = async () => {
      const c = await crearCliente(ctx);
      return ctx.prisma.cliente.update({
        where: { id: c.id },
        data: { telefonoE164: null },
      });
    };

    it('borrar el único medio de contacto es 400 CONTACTO_REQUERIDO y no cambia nada', async () => {
      const soloEmail = await sinTelefono();
      esProblema(
        await editar(soloEmail.id, { email: null }),
        400,
        'CONTACTO_REQUERIDO',
      );
      const soloTelefono = await crearCliente(ctx, { email: null });
      esProblema(
        await editar(soloTelefono.id, { telefono: null }),
        400,
        'CONTACTO_REQUERIDO',
      );
      const ambos = await crearCliente(ctx);
      esProblema(
        await editar(ambos.id, { email: null, telefono: null }),
        400,
        'CONTACTO_REQUERIDO',
      );
      expect(
        await ctx.prisma.cliente.findUniqueOrThrow({
          where: { id: ambos.id },
        }),
      ).toMatchObject({ email: ambos.email, telefonoE164: ambos.telefonoE164 });
    });

    it('se puede borrar uno si queda el otro, o cambiar uno por el otro', async () => {
      const ambos = await crearCliente(ctx);
      const sinEmail = await editar(ambos.id, { email: null });
      expect(sinEmail.status).toBe(200);
      expect(sinEmail.body).toMatchObject({
        email: null,
        telefono: ambos.telefonoE164,
      });

      const soloEmail = await sinTelefono();
      const tel = telefonoUnico();
      const cambio = await editar(soloEmail.id, { email: null, telefono: tel });
      expect(cambio.status).toBe(200);
      expect(cambio.body).toMatchObject({ email: null, telefono: tel });
    });

    it('dos ediciones simultáneas (una borra el email, otra el teléfono) nunca la dejan sin contacto (H19)', async () => {
      for (let i = 0; i < 8; i++) {
        const c = await crearCliente(ctx);
        const respuestas = await Promise.all([
          editar(c.id, { email: null }),
          editar(c.id, { telefono: null }),
        ]);
        // Una gana; la otra, si llega tarde, choca con el CHECK de la base.
        expect(respuestas.some((r) => r.status === 200)).toBe(true);
        for (const r of respuestas)
          if (r.status !== 200) esProblema(r, 400, 'CONTACTO_REQUERIDO');
        const final = await ctx.prisma.cliente.findUniqueOrThrow({
          where: { id: c.id },
        });
        expect(final.email !== null || final.telefonoE164 !== null).toBe(true);
      }
    });

    it('la base rechaza una ficha sin email ni teléfono (CHECK, H19)', async () => {
      const c = await crearCliente(ctx);
      await expect(
        ctx.prisma.cliente.update({
          where: { id: c.id },
          data: { email: null, telefonoE164: null },
        }),
      ).rejects.toMatchObject({
        meta: {
          driverAdapterError: {
            cause: {
              code: '23514',
              message: expect.stringContaining('clientes_contacto_check'),
            },
          },
        },
      });
    });
  });

  describe('estados (CA-1.5, regla 4)', () => {
    it('inactivar con motivo y reactivar sin cuenta vuelve a Potencial', async () => {
      const c = await crearCliente(ctx);
      const inactivo = await accion(c.id, 'inactivar', {
        motivo: 'No respondió',
      });
      expect(inactivo.status).toBe(200);
      expect(inactivo.body).toMatchObject({
        estado: 'INACTIVO',
        motivoInactivacion: 'No respondió',
      });
      const activo = await accion(c.id, 'reactivar');
      expect(activo.status).toBe(200);
      expect(activo.body).toMatchObject({
        estado: 'POTENCIAL',
        motivoInactivacion: null,
      });
      expect(await auditorias('CLIENTE_INACTIVADO', c.id)).toHaveLength(1);
      const [reactivado] = await auditorias('CLIENTE_REACTIVADO', c.id);
      expect(reactivado.detalle).toMatchObject({
        antes: 'INACTIVO',
        despues: 'POTENCIAL',
      });
    });

    it('reactivar un cliente con cuenta vuelve a Activo', async () => {
      const usuario = await ctx.prisma.usuario.create({
        data: {
          email: emailUnico('con-cuenta'),
          nombre: 'Con',
          apellido: 'Cuenta',
          perfil: 'CLIENTE',
          estado: 'ACTIVA',
        },
      });
      const c = await crearCliente(ctx, {
        estado: 'INACTIVO',
        usuarioId: usuario.id,
      });
      const res = await accion(c.id, 'reactivar');
      expect(res.body.estado).toBe('ACTIVO');
    });

    it('las transiciones inválidas son 409', async () => {
      const c = await crearCliente(ctx);
      esProblema(await accion(c.id, 'reactivar'), 409, 'TRANSICION_INVALIDA');
      await accion(c.id, 'inactivar');
      esProblema(await accion(c.id, 'inactivar'), 409, 'TRANSICION_INVALIDA');
    });

    it('reactivar choca si otra ficha vigente ya tiene el mismo email', async () => {
      const inactivo = await crearCliente(ctx, { estado: 'INACTIVO' });
      await crearCliente(ctx, { email: inactivo.email });
      esProblema(
        await accion(inactivo.id, 'reactivar'),
        409,
        'CLIENTE_DUPLICADO',
      );
    });

    it('inactivaciones simultáneas: una gana, la otra recibe 409 y se audita una sola vez', async () => {
      for (let i = 0; i < 5; i++) {
        const c = await crearCliente(ctx);
        const respuestas = await Promise.all([
          accion(c.id, 'inactivar'),
          accion(c.id, 'inactivar'),
        ]);
        expect(respuestas.map((r) => r.status).sort((a, b) => a - b)).toEqual([
          200, 409,
        ]);
        expect(await auditorias('CLIENTE_INACTIVADO', c.id)).toHaveLength(1);
      }
    });

    it('un cliente inexistente es 404', async () => {
      esProblema(await accion(randomUUID(), 'inactivar'), 404, 'NO_ENCONTRADO');
    });
  });

  describe('vinculación con la cuenta (CA-1.4)', () => {
    const registrar = (token: string, datos: Record<string, unknown>) =>
      ctx
        .http()
        .post('/api/v1/auth/registro-cliente')
        .send({ tokenPresupuesto: token, password: CLAVE, ...datos });

    it('muestra prellenados los datos de la ficha del presupuesto', async () => {
      const ficha = await ctx.prisma.cliente.create({
        data: {
          nombre: 'Dora',
          apellido: 'Luna',
          email: emailUnico('dora'),
          telefonoE164: telefonoUnico(),
          tipoDocumento: 'DNI',
          documento: '30123456',
          condicionIva: 'CONSUMIDOR_FINAL',
        },
      });
      const token = randomUUID();
      ctx.dobles.presupuestos.aceptado(token, randomUUID(), ficha.id);

      const res = await ctx
        .http()
        .get('/api/v1/auth/registro-cliente/prellenado')
        .query({ token });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        nombre: 'Dora',
        apellido: 'Luna',
        email: ficha.email,
        telefono: ficha.telefonoE164,
        datosFiscales: {
          tipoDocumento: 'DNI',
          numero: '30123456',
          condicionIva: 'CONSUMIDOR_FINAL',
        },
      });
    });

    it('con un token inválido no muestra nada', async () => {
      esProblema(
        await ctx
          .http()
          .get('/api/v1/auth/registro-cliente/prellenado')
          .query({ token: 'no-existe' }),
        400,
        'TOKEN_INVALIDO',
      );
    });

    it('vincula la cuenta a la ficha, la pasa a Activo y completa solo los vacíos', async () => {
      const ficha = await ctx.prisma.cliente.create({
        data: { nombre: 'Eva', apellido: 'Sol', email: emailUnico('eva') },
      });
      const token = randomUUID();
      ctx.dobles.presupuestos.aceptado(token, randomUUID(), ficha.id);
      const telefono = telefonoUnico();

      const res = await registrar(token, {
        nombre: 'Evangelina', // distinto del que cargó la Arquitecta
        apellido: 'Sol',
        email: ficha.email,
        telefono,
        datosFiscales: { tipoDocumento: 'DNI', numero: '31222333' },
      });
      expect(res.status).toBe(201);

      const vinculada = await ctx.prisma.cliente.findUniqueOrThrow({
        where: { id: ficha.id },
      });
      expect(vinculada).toMatchObject({
        estado: 'ACTIVO',
        usuarioId: res.body.usuario.id,
        nombre: 'Eva', // no se pisa lo que cargó la Arquitecta
        telefonoE164: telefono, // estaba vacío: se completa
        tipoDocumento: 'DNI',
        documento: '31222333',
      });
      const [registro] = await auditorias('CLIENTE_VINCULADO', ficha.id);
      expect(registro.detalle).toMatchObject({
        antes: 'POTENCIAL',
        despues: 'ACTIVO',
        camposEnConflicto: ['nombre'],
      });
      expect(JSON.stringify(registro.detalle)).not.toContain('Evangelina');
    });

    it('una ficha Inactivo no se vincula: se crea otra Activo y nunca es 500 (H15)', async () => {
      // La inactiva comparte el email con otra vigente (posible por el índice
      // parcial): pasarla a Activo chocaría con esa.
      const email = emailUnico('inactiva');
      const inactiva = await crearCliente(ctx, { estado: 'INACTIVO', email });
      const vigente = await crearCliente(ctx, { email });
      const token = randomUUID();
      ctx.dobles.presupuestos.aceptado(token, randomUUID(), inactiva.id);

      const res = await registrar(token, {
        nombre: 'Gala',
        apellido: 'Río',
        email: emailUnico('gala'),
        telefono: telefonoUnico(),
      });
      expect(res.status).toBe(201);
      expect(
        await ctx.prisma.cliente.findUniqueOrThrow({
          where: { id: inactiva.id },
        }),
      ).toMatchObject({ estado: 'INACTIVO', usuarioId: null });
      const nueva = await ctx.prisma.cliente.findUniqueOrThrow({
        where: { usuarioId: res.body.usuario.id },
      });
      expect(nueva.id).not.toBe(inactiva.id);
      expect(nueva.id).not.toBe(vigente.id);
      expect(nueva).toMatchObject({ estado: 'ACTIVO', nombre: 'Gala' });
      expect(await auditorias('CLIENTE_VINCULADO', inactiva.id)).toEqual([]);
    });

    it('sin ficha en el presupuesto crea una ficha Activo con los datos de la cuenta', async () => {
      const token = randomUUID();
      ctx.dobles.presupuestos.aceptado(token, randomUUID());
      const email = emailUnico('sin-ficha');
      const res = await registrar(token, {
        nombre: 'Fede',
        apellido: 'Paz',
        email,
        telefono: telefonoUnico(),
      });
      expect(res.status).toBe(201);
      const ficha = await ctx.prisma.cliente.findUniqueOrThrow({
        where: { usuarioId: res.body.usuario.id },
      });
      expect(ficha).toMatchObject({ estado: 'ACTIVO', email, nombre: 'Fede' });
    });

    describe('cuando el contacto ya está en otras fichas (H23)', () => {
      const pendientes = (usuarioId: string) =>
        ctx.prisma.registroAuditoria.findMany({
          where: {
            accion: 'CLIENTE_VINCULACION_PENDIENTE',
            entidad: 'usuario',
            entidadId: usuarioId,
          },
        });

      it('la ficha del presupuesto no sirve: vincula la Potencial sin cuenta con el email y nunca es 500', async () => {
        const email = emailUnico('respaldo');
        const telefono = telefonoUnico();
        const inactiva = await crearCliente(ctx, { estado: 'INACTIVO', email });
        const potencial = await crearCliente(ctx, { email });
        // El teléfono que carga también está en otra ficha vigente.
        await ctx.prisma.cliente.create({
          data: {
            nombre: 'Otra',
            apellido: 'Ficha',
            email: emailUnico('otra'),
            telefonoE164: telefono,
          },
        });
        const token = randomUUID();
        ctx.dobles.presupuestos.aceptado(token, randomUUID(), inactiva.id);

        const res = await registrar(token, {
          nombre: 'Hilda',
          apellido: 'Vera',
          email,
          telefono,
        });
        expect(res.status).toBe(201);
        expect(
          await ctx.prisma.cliente.findUniqueOrThrow({
            where: { id: potencial.id },
          }),
        ).toMatchObject({ estado: 'ACTIVO', usuarioId: res.body.usuario.id });
        expect(
          await ctx.prisma.cliente.findUniqueOrThrow({
            where: { id: inactiva.id },
          }),
        ).toMatchObject({ estado: 'INACTIVO', usuarioId: null });
        expect(
          await auditorias('CLIENTE_VINCULADO', potencial.id),
        ).toHaveLength(1);
      });

      it('sin email ni teléfono libres no crea la ficha: 409, queda pendiente en la auditoría y el login con el token la reintenta', async () => {
        const email = emailUnico('choque');
        const telefono = telefonoUnico();
        const otro = await crearUsuario(ctx, { perfil: 'CLIENTE' });
        // El email está en una ficha vigente que ya tiene cuenta (no sirve de respaldo).
        const conCuenta = await crearCliente(ctx, {
          estado: 'ACTIVO',
          usuarioId: otro.id,
          email,
        });
        const conTelefono = await ctx.prisma.cliente.create({
          data: {
            nombre: 'Otra',
            apellido: 'Ficha',
            email: emailUnico('otra'),
            telefonoE164: telefono,
          },
        });
        const token = randomUUID();
        const presupuestoId = randomUUID();
        ctx.dobles.presupuestos.aceptado(token, presupuestoId, conCuenta.id);

        const res = await registrar(token, {
          nombre: 'Iris',
          apellido: 'Paz',
          email,
          telefono,
        });
        esProblema(res, 409, 'CLIENTE_DUPLICADO');
        // A quien se registra no se le muestra la ficha de otro.
        expect(res.body.clienteId).toBeUndefined();

        // La cuenta queda creada y usable, sin ficha.
        const usuario = await ctx.prisma.usuario.findUniqueOrThrow({
          where: { email },
        });
        expect(
          await ctx.prisma.cliente.findUnique({
            where: { usuarioId: usuario.id },
          }),
        ).toBeNull();
        const [pendiente, ...resto] = await pendientes(usuario.id);
        expect(resto).toEqual([]);
        expect(pendiente.detalle).toMatchObject({
          presupuestoId,
          camposEnChoque: ['email', 'telefono'],
        });
        const detalle = JSON.stringify(pendiente.detalle);
        expect(detalle).not.toContain(email);
        expect(detalle).not.toContain(telefono.slice(4));
        expect(detalle).not.toContain('Iris');
        const sinToken = await ctx
          .http()
          .post('/api/v1/auth/login')
          .send({ email, password: CLAVE });
        expect(sinToken.status).toBe(200);

        // La Arquitecta libera el teléfono: el login con el token vincula.
        await ctx.prisma.cliente.update({
          where: { id: conTelefono.id },
          data: { telefonoE164: null },
        });
        const login = await ctx
          .http()
          .post('/api/v1/auth/login')
          .send({ email, password: CLAVE, tokenPresupuesto: token });
        expect(login.status).toBe(200);
        expect(
          await ctx.prisma.cliente.findUniqueOrThrow({
            where: { usuarioId: usuario.id },
          }),
        ).toMatchObject({
          estado: 'ACTIVO',
          email: null,
          telefonoE164: telefono,
        });
      });

      it('con Google (sin teléfono) y el email en otra ficha vigente: 409, nunca 500', async () => {
        const email = emailUnico('google-choque');
        const otro = await crearUsuario(ctx, { perfil: 'CLIENTE' });
        await crearCliente(ctx, {
          estado: 'ACTIVO',
          usuarioId: otro.id,
          email,
        });
        const token = randomUUID();
        ctx.dobles.presupuestos.aceptado(token, randomUUID());
        const idToken = `h23-${email}`;
        ctx.dobles.google.registrar(idToken, {
          sub: `sub-${email}`,
          email,
          emailVerificado: true,
          nombre: 'Juana',
          apellido: 'Gil',
        });

        const res = await ctx
          .http()
          .post('/api/v1/auth/google')
          .send({ idToken, tokenPresupuesto: token });
        esProblema(res, 409, 'CLIENTE_DUPLICADO');
        const usuario = await ctx.prisma.usuario.findUniqueOrThrow({
          where: { email },
        });
        expect(
          await ctx.prisma.cliente.findUnique({
            where: { usuarioId: usuario.id },
          }),
        ).toBeNull();
        const [pendiente] = await pendientes(usuario.id);
        expect(pendiente.detalle).toMatchObject({ camposEnChoque: ['email'] });
        // La cuenta queda usable: con Google y sin el token entra.
        const sinToken = await ctx
          .http()
          .post('/api/v1/auth/google')
          .send({ idToken });
        expect(sinToken.status).toBe(200);
      });
    });
  });
});
