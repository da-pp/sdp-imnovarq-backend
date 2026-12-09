// T012 · RF-5: relevamiento con ambientes, medidas, fotos y adjuntos. Las fotos
// suben por tus (subida reanudable, CA-5.3) y se descargan por la API, que
// valida el permiso: nunca se exponen enlaces del almacenamiento.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearCliente } from './apoyo/datos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

// PNG de 1×1: imagen válida para generar la miniatura.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const TUS = { 'Tus-Resumable': '1.0.0' };
const b64 = (v: string) => Buffer.from(v).toString('base64');

describe('Relevamientos (RF-5)', () => {
  let ctx: Contexto;
  let arq: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  const crear = async (datos: Record<string, unknown> = {}) =>
    ctx
      .http()
      .post('/api/v1/relevamientos')
      .set(arq.auth)
      .send({
        clienteId: (await crearCliente(ctx)).id,
        direccion: 'Av. Siempreviva 742',
        ...datos,
      });
  const ambiente = (
    relevamientoId: string,
    datos: Record<string, unknown> = {},
  ) =>
    ctx
      .http()
      .post(`/api/v1/relevamientos/${relevamientoId}/ambientes`)
      .set(arq.auth)
      .send({
        tipo: 'COCINA',
        largo: '3.20',
        ancho: 2.5,
        alto: '2.60',
        ...datos,
      });

  /** Crea la subida tus y devuelve su URL relativa. */
  async function iniciarSubida(
    meta: { entidad: string; entidadId: string; nombre: string; tipo: string },
    largo: number,
    s: Sesion = arq,
  ) {
    const res = await ctx
      .http()
      .post('/api/v1/archivos/subidas')
      .set(s.auth)
      .set(TUS)
      .set('Upload-Length', String(largo))
      .set(
        'Upload-Metadata',
        Object.entries(meta)
          .map(([k, v]) => `${k} ${b64(v)}`)
          .join(','),
      );
    return res;
  }
  const enviar = (url: string, desde: number, trozo: Buffer) =>
    ctx
      .http()
      .patch(url)
      .set(arq.auth)
      .set(TUS)
      .set('Upload-Offset', String(desde))
      .set('Content-Type', 'application/offset+octet-stream')
      .send(trozo);
  const ruta = (location: string) =>
    location.slice(location.indexOf('/api/v1/'));

  async function subirFoto(ambienteId: string, nombre = 'cocina.png') {
    const inicio = await iniciarSubida(
      { entidad: 'ambiente', entidadId: ambienteId, nombre, tipo: 'image/png' },
      PNG.length,
    );
    expect(inicio.status).toBe(201);
    const fin = await enviar(ruta(inicio.headers.location), 0, PNG);
    expect(fin.status).toBe(204);
    return esperarA(() =>
      ctx.prisma.archivo.findFirst({
        where: { entidad: 'ambiente', entidadId: ambienteId, nombre },
      }),
    );
  }

  describe('alta y ficha técnica (CA-5.1, CA-5.4)', () => {
    it('crea el relevamiento con inmueble, superficies exactas y datos de la ficha técnica', async () => {
      const cliente = await crearCliente(ctx);
      const cita = await ctx.prisma.cita.create({
        data: {
          clienteId: cliente.id,
          inicio: new Date(),
          duracionMin: 60,
          motivo: 'RELEVAMIENTO',
        },
      });
      const res = await crear({
        clienteId: cliente.id,
        citaId: cita.id,
        tipoInmueble: 'DEPARTAMENTO',
        piso: '4B',
        ascensor: true,
        superficieTotal: '85.5',
        superficieIntervenir: 40,
        estructura: 'Hormigón',
        estadoPrevio: 'Cocina original de 1980',
        servicios: { agua: true, luz: true, gas: false },
        acopio: 'Cochera del edificio',
        reglamento: {
          horariosRuido: 'Lunes a viernes de 9 a 18',
          cargaDescarga: 'Por la entrada de servicio',
          usoAscensor: 'Montacargas con reserva',
        },
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        clienteId: cliente.id,
        citaId: cita.id,
        tipoInmueble: 'DEPARTAMENTO',
        piso: '4B',
        ascensor: true,
        // Decimales exactos: viajan como texto, nunca como float.
        superficieTotal: '85.50',
        superficieIntervenir: '40.00',
        servicios: { agua: true, luz: true, gas: false },
        reglamento: expect.objectContaining({
          usoAscensor: 'Montacargas con reserva',
        }),
        ambientes: [],
        archivos: [],
      });
    });

    it('edita el relevamiento', async () => {
      const r = await crear();
      const res = await ctx
        .http()
        .patch(`/api/v1/relevamientos/${r.body.id}`)
        .set(arq.auth)
        .send({ estadoPrevio: 'Humedad en el baño' });
      expect(res.status).toBe(200);
      expect(res.body.estadoPrevio).toBe('Humedad en el baño');
    });

    it('una cita de otro cliente es 409 y un cliente inexistente es 404', async () => {
      const otra = await ctx.prisma.cita.create({
        data: {
          clienteId: (await crearCliente(ctx)).id,
          inicio: new Date(),
          duracionMin: 30,
          motivo: 'OTRO',
        },
      });
      esProblema(await crear({ citaId: otra.id }), 409, 'CONFLICTO');
      esProblema(
        await crear({ clienteId: randomUUID() }),
        404,
        'NO_ENCONTRADO',
      );
    });

    it('a un cliente Inactivo es 409 CLIENTE_INACTIVO (H15)', async () => {
      const inactivo = await crearCliente(ctx, { estado: 'INACTIVO' });
      esProblema(
        await crear({ clienteId: inactivo.id }),
        409,
        'CLIENTE_INACTIVO',
      );
      expect(
        await ctx.prisma.relevamiento.count({
          where: { clienteId: inactivo.id },
        }),
      ).toBe(0);
    });

    it('sin dirección o con un tipo de inmueble desconocido es un error de validación', async () => {
      esProblema(await crear({ direccion: '' }), 400, 'VALIDACION');
      esProblema(await crear({ tipoInmueble: 'GALPON' }), 400, 'VALIDACION');
    });
  });

  describe('ambientes (CA-5.2)', () => {
    it('agrega ambientes con medidas exactas y observaciones', async () => {
      const r = await crear();
      const res = await ambiente(r.body.id, {
        nombre: 'Cocina principal',
        observaciones: 'Ventana al patio',
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        tipo: 'COCINA',
        nombre: 'Cocina principal',
        largo: '3.20',
        ancho: '2.50',
        alto: '2.60',
        observaciones: 'Ventana al patio',
      });
      await ambiente(r.body.id, { tipo: 'BANO' });
      const ficha = await ctx
        .http()
        .get(`/api/v1/relevamientos/${r.body.id}`)
        .set(arq.auth);
      expect(ficha.body.ambientes.map((a: { tipo: string }) => a.tipo)).toEqual(
        ['COCINA', 'BANO'],
      );
    });

    it('medidas negativas son un error de validación', async () => {
      const r = await crear();
      esProblema(await ambiente(r.body.id, { largo: -1 }), 400, 'VALIDACION');
    });
  });

  describe('altas idempotentes con id del cliente (Constitución VI, H7)', () => {
    it('relevamiento: mismo id y mismo cuerpo devuelve el existente (200) con un solo registro; otro cuerpo, 409 ID_EN_USO', async () => {
      const datos = {
        id: randomUUID(),
        clienteId: (await crearCliente(ctx)).id,
        direccion: 'Calle Falsa 123',
        superficieTotal: '120.5',
        servicios: { luz: true, agua: false },
        reglamento: { usoAscensor: 'Solo mañanas', horariosRuido: '9 a 18' },
      };
      const primera = await crear(datos);
      expect(primera.status).toBe(201);
      expect(primera.body.id).toBe(datos.id);

      const reintento = await crear(datos);
      expect(reintento.status).toBe(200);
      expect(reintento.body).toEqual(primera.body);
      expect(
        await ctx.prisma.relevamiento.count({ where: { id: datos.id } }),
      ).toBe(1);

      esProblema(
        await crear({ ...datos, direccion: 'Otra 1' }),
        409,
        'ID_EN_USO',
      );
    });

    it('relevamiento: dos altas simultáneas con el mismo id: un solo registro', async () => {
      for (let i = 0; i < 5; i++) {
        const datos = {
          id: randomUUID(),
          clienteId: (await crearCliente(ctx)).id,
          direccion: 'Av. Siempreviva 742',
        };
        const respuestas = await Promise.all([crear(datos), crear(datos)]);
        expect(respuestas.map((r) => r.status).sort((a, b) => a - b)).toEqual([
          200, 201,
        ]);
        expect(
          await ctx.prisma.relevamiento.count({
            where: { clienteId: datos.clienteId },
          }),
        ).toBe(1);
      }
    });

    it('ambiente: mismo id y mismo cuerpo devuelve el existente (200) con un solo registro; otro cuerpo, 409 ID_EN_USO', async () => {
      const r = await crear();
      const datos = { id: randomUUID(), nombre: 'Cocina', largo: '3.2' };
      const primera = await ambiente(r.body.id, datos);
      expect(primera.status).toBe(201);
      expect(primera.body).toMatchObject({ id: datos.id, largo: '3.20' });
      expect(primera.body.actualizadoEn).toEqual(expect.any(String));

      const reintento = await ambiente(r.body.id, datos);
      expect(reintento.status).toBe(200);
      expect(reintento.body).toEqual(primera.body);
      expect(
        await ctx.prisma.ambienteRelevado.count({
          where: { relevamientoId: r.body.id },
        }),
      ).toBe(1);

      esProblema(
        await ambiente(r.body.id, { ...datos, alto: '2.70' }),
        409,
        'ID_EN_USO',
      );
      // El mismo id en otro relevamiento también es otro cuerpo.
      const otro = await crear();
      esProblema(await ambiente(otro.body.id, datos), 409, 'ID_EN_USO');
    });

    it('ambiente: dos altas simultáneas con el mismo id (el reintento con mala señal): un solo registro', async () => {
      for (let i = 0; i < 5; i++) {
        const r = await crear();
        const datos = { id: randomUUID() };
        const respuestas = await Promise.all([
          ambiente(r.body.id, datos),
          ambiente(r.body.id, datos),
        ]);
        expect(respuestas.map((x) => x.status).sort((a, b) => a - b)).toEqual([
          200, 201,
        ]);
        expect(
          await ctx.prisma.ambienteRelevado.count({
            where: { relevamientoId: r.body.id },
          }),
        ).toBe(1);
      }
    });
  });

  describe('fotos y adjuntos (CA-5.2, CA-5.3, CA-5.5)', () => {
    it('sube una foto a un ambiente, genera su miniatura y se descarga por la API', async () => {
      const r = await crear();
      const a = await ambiente(r.body.id);
      const archivo = await subirFoto(a.body.id);
      expect(archivo).toMatchObject({
        mime: 'image/png',
        bytes: PNG.length,
        subidoPorId: arq.usuarioId,
      });
      await esperarA(
        async () =>
          (
            await ctx.prisma.archivo.findUniqueOrThrow({
              where: { id: archivo.id },
            })
          ).miniaturaKey,
      );

      const descarga = await ctx
        .http()
        .get(`/api/v1/archivos/${archivo.id}`)
        .set(arq.auth)
        .buffer(true)
        .parse((res, fin) => {
          const partes: Buffer[] = [];
          res.on('data', (c: Buffer) => partes.push(c));
          res.on('end', () => fin(null, Buffer.concat(partes)));
        });
      expect(descarga.status).toBe(200);
      expect(descarga.headers['content-type']).toMatch(/^image\/png/);
      expect(Buffer.compare(descarga.body as Buffer, PNG)).toBe(0);

      const ficha = await ctx
        .http()
        .get(`/api/v1/relevamientos/${r.body.id}`)
        .set(arq.auth);
      expect(ficha.body.ambientes[0].archivos).toEqual([
        expect.objectContaining({ id: archivo.id, nombre: 'cocina.png' }),
      ]);
    });

    it('una subida cortada se retoma desde donde quedó', async () => {
      const r = await crear();
      const a = await ambiente(r.body.id);
      const inicio = await iniciarSubida(
        {
          entidad: 'ambiente',
          entidadId: a.body.id,
          nombre: 'cortada.png',
          tipo: 'image/png',
        },
        PNG.length,
      );
      const url = ruta(inicio.headers.location);
      const mitad = Math.floor(PNG.length / 2);
      expect((await enviar(url, 0, PNG.subarray(0, mitad))).status).toBe(204);

      // Se cortó la señal: el cliente pregunta dónde quedó y sigue.
      const estado = await ctx.http().head(url).set(arq.auth).set(TUS);
      expect(estado.status).toBe(200);
      expect(estado.headers['upload-offset']).toBe(String(mitad));
      expect(
        await ctx.prisma.archivo.count({
          where: { entidadId: a.body.id, nombre: 'cortada.png' },
        }),
      ).toBe(0);

      expect((await enviar(url, mitad, PNG.subarray(mitad))).status).toBe(204);
      await esperarA(() =>
        ctx.prisma.archivo.findFirst({
          where: { entidadId: a.body.id, nombre: 'cortada.png' },
        }),
      );
    });

    it('adjunta un PDF al relevamiento (CA-5.5)', async () => {
      const r = await crear();
      const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
      const inicio = await iniciarSubida(
        {
          entidad: 'relevamiento',
          entidadId: r.body.id,
          nombre: 'reglamento.pdf',
          tipo: 'application/pdf',
        },
        pdf.length,
      );
      expect((await enviar(ruta(inicio.headers.location), 0, pdf)).status).toBe(
        204,
      );
      const ficha = await esperarA(async () => {
        const f = await ctx
          .http()
          .get(`/api/v1/relevamientos/${r.body.id}`)
          .set(arq.auth);
        return f.body.archivos?.length ? f : undefined;
      });
      expect(ficha.body.archivos).toEqual([
        expect.objectContaining({
          nombre: 'reglamento.pdf',
          mime: 'application/pdf',
        }),
      ]);
    });

    it('rechaza tipos no permitidos, archivos demasiado grandes y entidades ajenas', async () => {
      const r = await crear();
      const meta = {
        entidad: 'relevamiento',
        entidadId: r.body.id,
        nombre: 'x',
        tipo: 'application/x-msdownload',
      };
      expect((await iniciarSubida(meta, 10)).status).toBe(415);
      expect(
        (await iniciarSubida({ ...meta, tipo: 'image/jpeg' }, 50 * 1024 * 1024))
          .status,
      ).toBe(413);
      expect(
        (
          await iniciarSubida(
            { ...meta, tipo: 'image/jpeg', entidadId: randomUUID() },
            10,
          )
        ).status,
      ).toBe(404);
    });

    it('solo la Arquitecta sube y descarga archivos del relevamiento', async () => {
      const r = await crear();
      const a = await ambiente(r.body.id);
      const archivo = await subirFoto(a.body.id, 'privada.png');
      for (const perfil of [
        'ADMINISTRACION',
        'DISENADOR',
        'SISTEMA',
      ] as const) {
        const s = await sesionComo(ctx, perfil);
        expect(
          (await ctx.http().get(`/api/v1/archivos/${archivo.id}`).set(s.auth))
            .status,
        ).toBe(403);
        expect(
          (
            await iniciarSubida(
              {
                entidad: 'ambiente',
                entidadId: a.body.id,
                nombre: 'y.png',
                tipo: 'image/png',
              },
              PNG.length,
              s,
            )
          ).status,
        ).toBe(403);
      }
    });
  });
});
