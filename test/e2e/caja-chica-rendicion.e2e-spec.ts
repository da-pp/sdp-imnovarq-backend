// Spec 011, T007: rendición del fondo (RF-5). Totales por estado, el saldo de
// la API coincide con el CSV (regla 4), el CSV tiene cabecera, una fila por
// movimiento con saldo acumulado y la última fila es el saldo; el responsable
// ve la suya y otro Diseñador recibe 404 (CA-5.2).
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCajaChica, type Rendicion } from './apoyo/caja-chica.js';
import { crearUsuario } from './apoyo/datos.js';
import { diaArgentina } from './apoyo/legajos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

const CABECERA =
  'Fecha;Movimiento;Concepto;Proveedor;Estado;Motivo;Monto;Efecto en el saldo;Saldo acumulado;Cargado por;Reintegro';

/** Celdas de una fila del CSV (respeta las comillas). */
const celdas = (f: string) => f.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);

/** "2031-03-05" → "05/03/2031". */
const diaAr = (d: string) => d.split('-').reverse().join('/');

describe('Caja chica: rendición (RF-5)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let arq: Sesion;
  let api: ReturnType<typeof apiCajaChica>;
  let obraId: string;
  let fondoId: string;
  let dis: {
    usuario: { id: string; nombre: string; apellido: string };
    sesion: Sesion;
  };
  let reintegroId: string;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiCajaChica(ctx, arq, adm);

    // Fondo de 5.000 + 1.000; gastos en los cuatro estados (uno con fórmula).
    const usuario = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    dis = { usuario, sesion: await iniciarSesion(ctx, usuario.email) };
    const obra = await api.obraNueva();
    obraId = obra.id;
    const f = await api.fondo({
      obraId,
      responsableId: usuario.id,
      monto: '5000.00',
      fecha: diaArgentina(-3),
    });
    fondoId = f.fondo.id;
    await api.ampliar(fondoId, obraId, {
      monto: '1000.00',
      fecha: diaArgentina(-2),
      nota: 'Refuerzo',
    });
    const cargar = async (concepto: string, monto: string, dia: number) => {
      const g = await api.cargarGasto(fondoId, obraId, dis.sesion, {
        concepto,
        monto,
        fecha: diaArgentina(dia),
      });
      if (g.status !== 201) throw new Error(JSON.stringify(g.body));
      return g.body.gasto.id as string;
    };
    const reintegrado = await cargar('Cemento', '1200.00', -2);
    const aprobado = await cargar('Arena', '800.50', -1);
    const rechazado = await cargar('=SUMA(A1:A9)', '300.00', -1);
    await cargar('Clavos; y tornillos', '150.25', 0);
    await api.aprobar(reintegrado);
    await api.aprobar(aprobado);
    await api.rechazar(rechazado, 'Sin ticket legible');
    const r = await api.reintegrar(fondoId, obraId, [reintegrado], {
      fecha: diaArgentina(),
    });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    reintegroId = r.body.reintegro.id;
  });
  afterAll(() => ctx?.cerrar());

  it('totales por estado, reintegrado y saldo (CA-5.1, regla 4)', async () => {
    for (const s of [adm, arq, dis.sesion]) {
      const r = await api.rendicion(obraId, s);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const b = r.body as Rendicion;
      expect(b.resumen).toEqual({
        inicial: '5000.00',
        ampliado: '1000.00',
        asignado: '6000.00',
        gastado: {
          CARGADO: '150.25',
          APROBADO: '800.50',
          RECHAZADO: '300.00',
          REINTEGRADO: '1200.00',
          total: '2450.75',
        },
        reintegrado: '1200.00',
        porReintegrar: '800.50',
        saldo: '4749.25',
      });
      expect(b.gastos.map((g) => g.estado)).toEqual([
        'REINTEGRADO',
        'APROBADO',
        'RECHAZADO',
        'CARGADO',
      ]);
      expect(b.gastos[2].motivo).toBe('Sin ticket legible');
      expect(b.ampliaciones).toHaveLength(1);
      expect(b.reintegros).toEqual([
        expect.objectContaining({ id: reintegroId, monto: '1200.00' }),
      ]);
    }
  });

  it('CSV: cabecera, una fila por movimiento con saldo acumulado, fórmulas neutralizadas y la última fila igual al saldo (CA-5.1, H16)', async () => {
    const r = await api.csv(obraId, adm);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/^text\/csv; charset=utf-8/);
    const texto = r.body as string;
    expect(texto.charCodeAt(0)).toBe(0xfeff);
    const filas = texto.slice(1).trimEnd().split('\r\n');
    expect(filas[0]).toBe(CABECERA);

    const movimientos = filas.slice(1, 8);
    expect(movimientos.map((f) => celdas(f)[1])).toEqual([
      'Asignación',
      'Ampliación',
      'Gasto',
      'Gasto',
      'Gasto',
      'Gasto',
      'Reintegro',
    ]);
    expect(movimientos[0].startsWith(`${diaAr(diaArgentina(-3))};`)).toBe(true);
    // Saldo acumulado: 5000, 6000, 4800, 3999,5, 3699,5, 3549,25, 4749,25.
    expect(movimientos.map((f) => celdas(f)[8])).toEqual([
      '5000,00',
      '6000,00',
      '4800,00',
      '3999,50',
      '3699,50',
      '3549,25',
      '4749,25',
    ]);
    expect(movimientos[4]).toContain(";'=SUMA(A1:A9);");
    expect(movimientos[4]).toContain(';Rechazado;Sin ticket legible;');
    expect(movimientos[5]).toContain(';"Clavos; y tornillos";');
    expect(movimientos[6]).toContain(reintegroId);

    expect(filas.slice(8).map((f) => celdas(f)[1])).toEqual([
      'Asignado',
      'Total gastado',
      'Total gastado',
      'Total gastado',
      'Total gastado',
      'Total reintegrado',
      'Saldo',
    ]);
    const saldo = (await api.rendicion(obraId, adm)).body.resumen.saldo;
    expect(filas.at(-1)).toBe(
      `;Saldo;;;;;${saldo.replace('.', ',')};;${saldo.replace('.', ',')};;`,
    );
  });

  it('el responsable ve su rendición y su CSV; otro Diseñador recibe 404 (CA-5.2)', async () => {
    expect((await api.rendicion(obraId, dis.sesion)).body.puedo).toEqual({
      cargarGasto: true,
      aprobar: false,
      reintegrar: false,
      ampliar: false,
      cambiarResponsable: false,
    });
    expect((await api.csv(obraId, dis.sesion)).status).toBe(200);
    const otro = await sesionComo(ctx, 'DISENADOR');
    esProblema(await api.rendicion(obraId, otro), 404, 'NO_ENCONTRADO');
    expect((await api.csv(obraId, otro)).status).toBe(404);
    expect(fondoId).toBeTruthy();
  });
});
