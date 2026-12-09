// T005 (spec 004, RF-1): el cliente (o un contacto con permiso Completo) ve
// los datos para transferir en la moneda de la cuota y sube uno o varios
// comprobantes; la cuota queda en validación y se avisa a Administración.
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCobros, PLAN_COMPLETO } from './apoyo/cobros.js';
import { TAMANO_MAXIMO_COMPROBANTE } from '../../src/modules/cobros/comprobantes/comprobantes.service.js';
import { crearUsuario } from './apoyo/datos.js';
import { crearContacto } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n%prueba\n');

describe('Comprobantes del cliente (RF-1)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiCobros>;

  const subir = (
    s: Sesion,
    cuotaId: string,
    campos: { monto?: string; fecha?: string } = {},
    archivo: { contenido: Buffer; nombre: string; tipo: string } = {
      contenido: PNG,
      nombre: 'transferencia.png',
      tipo: 'image/png',
    },
  ) =>
    ctx
      .http()
      .post(`/api/v1/cuotas/${cuotaId}/comprobantes`)
      .set(s.auth)
      .field('monto', campos.monto ?? '1000.00')
      .field('fecha', campos.fecha ?? '2026-12-07')
      .attach('archivo', archivo.contenido, {
        filename: archivo.nombre,
        contentType: archivo.tipo,
      });

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiCobros(ctx, arq);
    await ctx.prisma.cuentaBancariaEstudio.deleteMany();
    await ctx.prisma.cuentaBancariaEstudio.createMany({
      data: [
        {
          moneda: 'ARS',
          banco: 'Banco Pesos',
          titular: 'Estudio Innovarq',
          cuit: '30-71234567-8',
          cbu: '0000003100000000000001',
          alias: 'INNOVARQ.PESOS',
        },
        {
          moneda: 'USD',
          banco: 'Banco Dólares',
          titular: 'Estudio Innovarq',
          cuit: '30-71234567-8',
          alias: 'INNOVARQ.DOLARES',
        },
        {
          moneda: 'ARS',
          banco: 'Cuenta cerrada',
          titular: 'Estudio Innovarq',
          cuit: '30-71234567-8',
          alias: 'INNOVARQ.VIEJA',
          activa: false,
        },
      ],
    });
  });

  afterAll(async () => {
    await ctx?.prisma.cuentaBancariaEstudio.deleteMany();
    await ctx?.cerrar();
  });

  it('el cliente ve la cuota y las cuentas activas en su moneda (CA-1.1)', async () => {
    const { cliente, cuotas } = await api.aceptada();
    const res = await api
      .como(cliente)
      .get(`/cuotas/${cuotas[0].id}/datos-transferencia`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.cuota).toMatchObject({
      id: cuotas[0].id,
      numero: 1,
      monto: '1000.00',
      moneda: 'ARS',
      estado: 'HABILITADA',
    });
    expect(res.body.cuentas).toEqual([
      {
        banco: 'Banco Pesos',
        titular: 'Estudio Innovarq',
        cuit: '30-71234567-8',
        cbu: '0000003100000000000001',
        alias: 'INNOVARQ.PESOS',
      },
    ]);
  });

  it('en dólares muestra la cuenta en dólares (CA-1.1)', async () => {
    const { usuario, ficha } = await (
      await import('./apoyo/datos.js')
    ).crearClienteConCuenta(ctx);
    const cliente = await iniciarSesion(ctx, usuario.email);
    const p = await api.encargoListo({ clienteId: ficha.id, moneda: 'USD' });
    const { token } = await api.enviar(p.id);
    await api.publico.aceptar(
      token,
      {
        aceptaTerminos: true,
        partidas: p.partidas.map((x: { id: string }) => x.id),
      },
      cliente.auth,
    );
    const [sena] = await api.esperarCuotas(p.id);
    const res = await api
      .como(cliente)
      .get(`/cuotas/${sena.id}/datos-transferencia`);
    expect(res.body.cuentas.map((c: { alias: string }) => c.alias)).toEqual([
      'INNOVARQ.DOLARES',
    ]);
  });

  it('sube un comprobante: queda Subido, a su nombre, y la cuota pasa a En validación (CA-1.2, CA-1.3)', async () => {
    const { cliente, usuario, cuotas } = await api.aceptada();
    const res = await subir(cliente, cuotas[0].id, { monto: '600.00' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      cuotaId: cuotas[0].id,
      estado: 'SUBIDO',
      montoDeclarado: '600.00',
      fecha: '2026-12-07',
      subidoPorId: usuario.id,
    });
    const archivo = await ctx.prisma.archivo.findUniqueOrThrow({
      where: { id: res.body.archivoId },
    });
    expect(archivo).toMatchObject({
      entidad: 'cuota',
      entidadId: cuotas[0].id,
      mime: 'image/png',
    });
    expect(
      (
        await ctx.prisma.cuota.findUniqueOrThrow({
          where: { id: cuotas[0].id },
        })
      ).estado,
    ).toBe('EN_VALIDACION');

    // Sin pagos parciales: el resto va en otro comprobante de la misma cuota.
    const otro = await subir(
      cliente,
      cuotas[0].id,
      { monto: '400.00' },
      {
        contenido: PDF,
        nombre: 'segunda.pdf',
        tipo: 'application/pdf',
      },
    );
    expect(otro.status, JSON.stringify(otro.body)).toBe(201);
  });

  it('avisa a Administración (CA-1.3)', async () => {
    const adm = await crearUsuario(ctx, { perfil: 'ADMINISTRACION' });
    const { cliente, cuotas } = await api.aceptada();
    const { body } = await subir(cliente, cuotas[0].id);
    const aviso = await esperarA(async () =>
      ctx.dobles.notificador.enviados.find(
        (m) =>
          m.tipo === 'COMPROBANTE_SUBIDO' &&
          m.para === adm.email &&
          m.datos.comprobanteId === body.id,
      ),
    );
    expect(aviso.datos).toMatchObject({
      monto: '1000.00',
      moneda: 'ARS',
      numero: 1,
    });
  });

  it('acepta hasta 10 MB y rechaza lo que pasa del tope (CA-1.2, T036)', async () => {
    const { cliente, cuotas } = await api.aceptada();
    const de = (bytes: number) => ({
      contenido: Buffer.concat([PNG, Buffer.alloc(bytes - PNG.length)]),
      nombre: 'grande.png',
      tipo: 'image/png',
    });
    const justo = await subir(
      cliente,
      cuotas[0].id,
      {},
      de(TAMANO_MAXIMO_COMPROBANTE),
    );
    expect(justo.status, JSON.stringify(justo.body)).toBe(201);
    esProblema(
      await subir(cliente, cuotas[0].id, {}, de(TAMANO_MAXIMO_COMPROBANTE + 1)),
      400,
      'ARCHIVO_INVALIDO',
    );
    const mucho = await subir(
      cliente,
      cuotas[0].id,
      {},
      de(TAMANO_MAXIMO_COMPROBANTE + 1024 * 1024),
    );
    // Muy por encima, multer corta la subida antes de leerla entera.
    esProblema(mucho, 413, 'SOLICITUD_INVALIDA');
  });

  it('un contacto con permiso Completo también sube, a su nombre (CA-1.4)', async () => {
    const { ficha, cuotas } = await api.aceptada();
    const contacto = await crearContacto(ctx, ficha.id, 'COMPLETO');
    const s = await iniciarSesion(ctx, contacto.email);
    const res = await subir(s, cuotas[0].id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.subidoPorId).toBe(contacto.id);
  });

  it('un contacto de solo lectura ve los datos pero no sube', async () => {
    const { ficha, cuotas } = await api.aceptada();
    const contacto = await crearContacto(ctx, ficha.id, 'SOLO_LECTURA');
    const s = await iniciarSesion(ctx, contacto.email);
    expect(
      (await api.como(s).get(`/cuotas/${cuotas[0].id}/datos-transferencia`))
        .status,
    ).toBe(200);
    // La matriz ya recorta al contacto de solo lectura (002, RF-8).
    esProblema(await subir(s, cuotas[0].id), 403, 'SIN_PERMISO');
  });

  it('una cuota ajena no existe para el cliente', async () => {
    const { cuotas } = await api.aceptada();
    const { cliente: otro } = await api.aceptada();
    esProblema(
      await api.como(otro).get(`/cuotas/${cuotas[0].id}/datos-transferencia`),
      404,
      'NO_ENCONTRADO',
    );
    esProblema(await subir(otro, cuotas[0].id), 404, 'NO_ENCONTRADO');
  });

  it('una cuota programada no recibe comprobantes', async () => {
    const { cliente, cuotas } = await api.aceptada(PLAN_COMPLETO);
    esProblema(await subir(cliente, cuotas[1].id), 409, 'CUOTA_NO_HABILITADA');
  });

  it('rechaza archivos que no son imagen ni PDF, aunque digan serlo', async () => {
    const { cliente, cuotas } = await api.aceptada();
    esProblema(
      await subir(
        cliente,
        cuotas[0].id,
        {},
        {
          contenido: Buffer.from('no soy una imagen'),
          nombre: 'falso.png',
          tipo: 'image/png',
        },
      ),
      400,
      'ARCHIVO_INVALIDO',
    );
  });

  it('valida monto y fecha', async () => {
    const { cliente, cuotas } = await api.aceptada();
    esProblema(
      await subir(cliente, cuotas[0].id, { monto: '0' }),
      400,
      'VALIDACION',
    );
    esProblema(
      await subir(cliente, cuotas[0].id, { fecha: 'ayer' }),
      400,
      'VALIDACION',
    );
  });

  it('Administración no sube comprobantes en nombre del cliente (matriz)', async () => {
    const adm = await sesionComo(ctx, 'ADMINISTRACION');
    const { cuotas } = await api.aceptada();
    esProblema(await subir(adm, cuotas[0].id), 403, 'SIN_PERMISO');
  });
});
