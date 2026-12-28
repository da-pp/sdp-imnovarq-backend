// Spec 014, T010: la instalación de un encargo con un pedido de materiales
// de la 009 (CA-3.3, plan §6.7): el lector del cronograma toma el día mayor
// entre el día siguiente a la entrega de materiales y el día hábil siguiente
// a la entrega del encargo.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiEncargos, LUNES, PARTIDAS } from './apoyo/encargos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

/** Semana del 01/03/2027, sin feriados. */
const VIERNES = '2027-03-05';
const LUNES_SIGUIENTE = '2027-03-08';
const COCINA = PARTIDAS[0].titulo;

describe('Encargos: instalación con materiales de la 009 (CA-3.3)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiEncargos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiEncargos(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  /** Pedido de la 009 para la tarea, comprado con entrega en tránsito para `fecha` (en la base). */
  async function pedidoConEntrega(
    obraId: string,
    tareaId: string,
    contratistaId: string,
    fecha: string,
  ) {
    const tarea = await ctx.prisma.tarea.findUniqueOrThrow({
      where: { id: tareaId },
    });
    const pedido = await ctx.prisma.pedidoMaterialTarea.create({
      data: {
        asignacionId: tarea.asignacionVigenteId!,
        tareaId,
        obraId,
        material: `Herrajes ${randomUUID().slice(0, 6)}`,
        cantidad: '1',
        fechaNecesaria: new Date(`${LUNES}T00:00:00Z`),
        estado: 'COMPRADO',
        cargadoPor: contratistaId,
      },
    });
    const entrega = await ctx.prisma.entregaMaterial.create({
      data: {
        obraId,
        tipo: 'DIRECTA',
        fecha: new Date(`${fecha}T00:00:00Z`),
        franjaDesde: '09:00',
        franjaHasta: '12:00',
        recibe: 'ARQUITECTA',
        proveedor: 'Ferretería',
        descripcion: 'Herrajes de la cocina',
        registradaPor: arq.usuarioId,
      },
    });
    await ctx.prisma.entregaMaterialPedido.create({
      data: { entregaId: entrega.id, pedidoId: pedido.id },
    });
  }

  it('gana la fecha mayor entre la entrega del encargo y la de un pedido de materiales atrasado', async () => {
    const e = await api.encargoPrincipal({ plazo: { fecha: VIERNES } });
    const { tarea } = await api.conCronograma(e.obra.id);
    const cocina = tarea(COCINA).id;
    await esperarA(
      async () => (await api.inicio(e.obra.id, cocina)) === LUNES_SIGUIENTE,
      { timeoutMs: 10_000 },
    );
    const contratista = await api.asignar(e.obra.id, cocina);

    // Materiales el martes 9: la tarea va el miércoles 10 (gana la 009).
    await pedidoConEntrega(
      e.obra.id,
      cocina,
      contratista.usuarioId,
      '2027-03-09',
    );
    expect(await api.inicio(e.obra.id, cocina)).toBe('2027-03-10');

    // El encargo se atrasa al jueves 11: la tarea va el viernes 12 (gana el encargo).
    const r = await api.reprogramar(e.encargo.id, {
      fecha: '2027-03-11',
      motivo: 'Demora del taller',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await esperarA(
      async () => (await api.inicio(e.obra.id, cocina)) === '2027-03-12',
      { timeoutMs: 10_000 },
    );
  });
});
