import { type Contexto, esperarA } from './app-de-prueba.js';
import { apiCobros } from './cobros.js';
import { crearClienteConCuenta } from './datos.js';
import { iniciarSesion, type Sesion } from './sesion.js';

/** Ayudas de la spec 005: una obra creada como en producción (seña validada). */
export function apiObras(ctx: Contexto, arq: Sesion, adm: Sesion) {
  const cobros = apiCobros(ctx, arq);

  const obraDe = (presupuestoId: string) =>
    esperarA(() => ctx.prisma.obra.findUnique({ where: { presupuestoId } }));

  /**
   * Cliente con cuenta, relevamiento con una cocina, presupuesto aceptado y
   * seña pagada: la obra queda en Pendiente de inicio.
   */
  async function obraCreada(
    relevamiento: Record<string, unknown> = {},
    opciones: { variables?: Record<string, unknown> } = {},
  ) {
    const { usuario, ficha } = await crearClienteConCuenta(ctx);
    const cliente = await iniciarSesion(ctx, usuario.email);
    const r = await ctx.prisma.relevamiento.create({
      data: {
        clienteId: ficha.id,
        direccion: 'Av. Cabildo 1234, Belgrano',
        tipoInmueble: 'CASA',
        ambientes: { create: [{ tipo: 'COCINA' }] },
        ...relevamiento,
      },
    });
    const p = await cobros.obraLista({
      clienteId: ficha.id,
      origen: { tipo: 'RELEVAMIENTO', relevamientoId: r.id },
    });
    if (opciones.variables)
      await ctx.prisma.presupuesto.update({
        where: { id: p.id },
        data: { variables: opciones.variables as object },
      });
    const { token } = await cobros.enviar(p.id);
    const a = await cobros.publico.aceptar(
      token,
      { aceptaTerminos: true },
      cliente.auth,
    );
    if (a.status !== 200) throw new Error(JSON.stringify(a.body));
    const [sena] = await cobros.esperarCuotas(p.id);
    await cobros.pagar(adm, cliente, sena);
    const obra = await obraDe(p.id);
    return { obra, cliente, usuario, ficha, presupuesto: p, relevamiento: r };
  }

  return { ...cobros, obraDe, obraCreada };
}
