// Apoyo de los e2e de pagos a contratistas (spec 010, RF-8 a RF-10): tareas
// aprobadas directo en la base, comprobantes por tus, anticipos y pagos por la API.
import { randomUUID } from 'node:crypto';
import type { Contexto } from './app-de-prueba.js';
import { apiLegajos, diaArgentina, PDF } from './legajos.js';

type SesionMinima = { auth: { Authorization: string } };

export const ENTIDAD_COMPROBANTE = 'pago-contratista-comprobante';

export function apiPagosContratistas(ctx: Contexto, adm: SesionMinima) {
  const legajos = apiLegajos(ctx);
  const { get, post } = legajos;
  let orden = 10_000;

  /**
   * Tarea Aprobada del contratista en la obra (como la deja la aprobación de
   * la Arquitecta, regla 2). `aprobadaEn` ordena el reparto (H18).
   */
  async function tareaAprobada(
    obraId: string,
    contratistaId: string,
    monto: string,
    opciones: {
      titulo?: string;
      aprobadaEn?: Date;
      estado?: 'APROBADA' | 'EN_REVISION' | 'PAGADA' | 'CANCELADA';
    } = {},
  ) {
    const etapa = await ctx.prisma.etapa.findFirstOrThrow({
      where: { obraId },
      orderBy: { orden: 'asc' },
    });
    const estado = opciones.estado ?? 'APROBADA';
    return ctx.prisma.tarea.create({
      data: {
        obraId,
        etapaId: etapa.id,
        titulo: opciones.titulo ?? `Tarea ${randomUUID().slice(0, 8)}`,
        orden: orden++,
        estado,
        contratistaPrevistoId: contratistaId,
        montoContratista: monto,
        aprobadaEn:
          estado === 'APROBADA' || estado === 'PAGADA'
            ? (opciones.aprobadaEn ?? new Date())
            : null,
      },
    });
  }

  /** Comprobante PDF por tus (entidadId = contratista); devuelve el id. */
  async function subirComprobante(contratistaId: string, s = adm) {
    const { res, archivoId } = await legajos.subir(
      ENTIDAD_COMPROBANTE,
      contratistaId,
      s,
      PDF,
      { nombre: 'transferencia.pdf', tipo: 'application/pdf' },
    );
    if (res.status !== 204)
      throw new Error(`comprobante: ${res.status} ${res.text}`);
    return archivoId;
  }

  /** POST /anticipos con comprobante subido (salvo que venga en `datos`). */
  async function registrarAnticipo(datos: {
    contratistaId: string;
    obraId: string;
    tareaId?: string;
    monto: string;
    medio?: 'TRANSFERENCIA' | 'EFECTIVO';
    fecha?: string;
    comprobanteId?: string;
    nota?: string;
  }) {
    const comprobanteId =
      datos.comprobanteId ?? (await subirComprobante(datos.contratistaId));
    return post(
      '/anticipos',
      {
        id: randomUUID(),
        medio: 'TRANSFERENCIA',
        fecha: diaArgentina(),
        ...datos,
        comprobanteId,
      },
      adm,
    );
  }

  /** Como `registrarAnticipo`, exigiendo 201; devuelve el anticipo. */
  async function anticipo(datos: Parameters<typeof registrarAnticipo>[0]) {
    const r = await registrarAnticipo(datos);
    if (r.status !== 201)
      throw new Error(`anticipo: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body as { id: string; saldo: string };
  }

  /** Cuerpo de POST /pagos-contratistas con id nuevo, transferencia y hoy. */
  const cuerpoPago = (datos: {
    contratistaId: string;
    tareaIds: string[];
    descuentos?: { anticipoId: string; monto: string }[];
    medio?: 'TRANSFERENCIA' | 'EFECTIVO';
    fecha?: string;
    comprobanteId?: string;
  }) => ({
    id: randomUUID(),
    descuentos: [],
    medio: 'TRANSFERENCIA',
    fecha: diaArgentina(),
    ...datos,
  });

  const pagar = (cuerpo: object, s = adm) =>
    post('/pagos-contratistas', cuerpo, s);

  return {
    get,
    post,
    tareaAprobada,
    subirComprobante,
    registrarAnticipo,
    anticipo,
    cuerpoPago,
    pagar,
  };
}
