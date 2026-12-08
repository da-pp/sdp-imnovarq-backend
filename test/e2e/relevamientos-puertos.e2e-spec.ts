// T039 · RF-5 (CA-5.6, CA-5.7): los puertos que consumen las specs 005 y 003,
// contra la base real (los decimales salen de Prisma como Decimal).
import { randomUUID } from 'node:crypto';
import {
  AMBIENTES_PARA_PRESUPUESTO,
  type AmbientesParaPresupuestoPort,
  RELEVAMIENTO_PARA_FICHA,
  type RelevamientoParaFichaPort,
} from '../../src/modules/relevamientos/puertos.js';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { arquitecta, crearCliente } from './apoyo/datos.js';

describe('Puertos del relevamiento (CA-5.6, CA-5.7)', () => {
  let ctx: Contexto;
  let ficha: RelevamientoParaFichaPort;
  let ambientes: AmbientesParaPresupuestoPort;
  let autorId: string;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    ficha = ctx.app.get(RELEVAMIENTO_PARA_FICHA);
    ambientes = ctx.app.get(AMBIENTES_PARA_PRESUPUESTO);
    autorId = (await arquitecta(ctx)).id;
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  const t = (segundos: number) =>
    new Date(Date.UTC(2031, 0, 1, 12, 0, segundos));

  /** Relevamiento con dos ambientes creados en orden inverso al de sus ids. */
  async function relevamiento() {
    const cliente = await crearCliente(ctx);
    const r = await ctx.prisma.relevamiento.create({
      data: {
        clienteId: cliente.id,
        direccion: 'Av. Siempreviva 742',
        tipoInmueble: 'DEPARTAMENTO',
        piso: '3',
        ascensor: true,
        superficieTotal: '85.5',
        superficieIntervenir: '12',
        estructura: 'Hormigón',
        estadoPrevio: 'Humedad en el baño',
        servicios: { gas: true, agua: true, luz: false },
        acopio: 'En el palier',
        reglamento: { horario: '8 a 17' },
      },
    });
    const segundo = await ctx.prisma.ambienteRelevado.create({
      data: {
        relevamientoId: r.id,
        tipo: 'BANO',
        largo: '1.5',
        ancho: '2',
        alto: null,
        observaciones: 'Cambiar la bañera',
        createdAt: t(2),
      },
    });
    const primero = await ctx.prisma.ambienteRelevado.create({
      data: {
        relevamientoId: r.id,
        tipo: 'COCINA',
        nombre: 'Cocina principal',
        largo: '3.2',
        ancho: '2.55',
        alto: '2.6',
        createdAt: t(1),
      },
    });
    return { cliente, r, primero, segundo };
  }

  const archivo = (entidad: string, entidadId: string, segundos: number) =>
    ctx.prisma.archivo.create({
      data: {
        entidad,
        entidadId,
        storageKey: `pruebas/${randomUUID()}`,
        nombre: 'foto.jpg',
        mime: 'image/jpeg',
        bytes: 10,
        subidoPorId: autorId,
        createdAt: t(segundos),
      },
    });

  describe('RelevamientoParaFicha (CA-5.6)', () => {
    it('entrega los datos del inmueble con los decimales como texto exacto', async () => {
      const { cliente, r } = await relevamiento();
      expect(await ficha.datos(r.id)).toEqual({
        relevamientoId: r.id,
        clienteId: cliente.id,
        direccion: 'Av. Siempreviva 742',
        tipoInmueble: 'DEPARTAMENTO',
        piso: '3',
        ascensor: true,
        superficieTotal: '85.50',
        superficieIntervenir: '12.00',
        estructura: 'Hormigón',
        estadoPrevio: 'Humedad en el baño',
        servicios: { gas: true, agua: true, luz: false },
        acopio: 'En el palier',
        reglamento: { horario: '8 a 17' },
        archivoIds: [],
      });
    });

    it('incluye las fotos de los ambientes y los adjuntos del relevamiento, y nada ajeno', async () => {
      const { r, primero, segundo } = await relevamiento();
      const otro = await relevamiento();
      const fotoSegundo = await archivo('ambiente', segundo.id, 1);
      const fotoPrimero = await archivo('ambiente', primero.id, 2);
      const adjunto = await archivo('relevamiento', r.id, 0);
      await archivo('ambiente', otro.primero.id, 3);
      await archivo('relevamiento', otro.r.id, 4);

      const datos = await ficha.datos(r.id);
      // Primero las fotos de los ambientes y después los adjuntos, cada grupo por antigüedad.
      expect(datos?.archivoIds).toEqual([
        fotoSegundo.id,
        fotoPrimero.id,
        adjunto.id,
      ]);
    });

    it('vacíos y JSON borrados salen como null', async () => {
      const cliente = await crearCliente(ctx);
      const r = await ctx.prisma.relevamiento.create({
        data: { clienteId: cliente.id, direccion: 'Calle 1' },
      });
      expect(await ficha.datos(r.id)).toMatchObject({
        tipoInmueble: null,
        superficieTotal: null,
        superficieIntervenir: null,
        servicios: null,
        reglamento: null,
        archivoIds: [],
      });
    });

    it('null si el relevamiento no existe', async () => {
      expect(await ficha.datos(randomUUID())).toBeNull();
    });
  });

  describe('AmbientesParaPresupuesto (CA-5.7)', () => {
    it('propone los ambientes en el orden en que se relevaron, con medidas exactas', async () => {
      const { r, primero, segundo } = await relevamiento();
      expect(await ambientes.de(r.id)).toEqual([
        {
          ambienteId: primero.id,
          tipo: 'COCINA',
          nombre: 'Cocina principal',
          largo: '3.20',
          ancho: '2.55',
          alto: '2.60',
          observaciones: null,
        },
        {
          ambienteId: segundo.id,
          tipo: 'BANO',
          nombre: null,
          largo: '1.50',
          ancho: '2.00',
          alto: null,
          observaciones: 'Cambiar la bañera',
        },
      ]);
    });

    it('[] si no existe o no tiene ambientes', async () => {
      expect(await ambientes.de(randomUUID())).toEqual([]);
      const cliente = await crearCliente(ctx);
      const r = await ctx.prisma.relevamiento.create({
        data: { clienteId: cliente.id, direccion: 'Calle 2' },
      });
      expect(await ambientes.de(r.id)).toEqual([]);
    });
  });
});
