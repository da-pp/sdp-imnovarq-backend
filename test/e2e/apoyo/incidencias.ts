// Apoyo de los e2e de la spec 015: incidencias y reclamos del cliente. La obra
// nace como en producción (seña validada, 005) y la tarea llega a En curso con
// su contratista por la API de la 007 (`apiTareas.obraEnCurso`). Las fotos se
// suben por tus antes del alta o de la resolución, con `entidadId` = obra y el
// id del archivo generado en el cliente (plan §6.2, H3), y se referencian por
// id. Reutiliza contactos, descargas, auditoría y emails de los apoyos de la
// 012 y la 014.
import { randomUUID } from 'node:crypto';
import type { EstadoObra } from '../../../src/generated/prisma/enums.js';
import { PrismaService } from '../../../src/infraestructura/prisma.service.js';
import { cancelarTareasDeObra } from '../../../src/modules/tareas/cancelacion.js';
import { type Contexto, esperarA } from './app-de-prueba.js';
import type { TipoMensaje } from './dobles.js';
import { apiGastosCliente } from './gastos-cliente.js';
import { apiLegajos } from './legajos.js';
import { eventosOutbox } from './presupuestos.js';
import type { Sesion } from './sesion.js';
import { apiTareas } from './tareas.js';

export { claves } from './gastos-cliente.js';
export { jpegConExif } from './diseno.js';

type SesionMinima = { auth: { Authorization: string } };

export const ENTIDAD_FOTO = 'incidencia-foto';
export const ENTIDAD_FOTO_RECLAMO = 'reclamo-foto';

export type TipoIncidencia =
  | 'BLOQUEO_TAREA'
  | 'PROBLEMA_TECNICO'
  | 'RECLAMO_CLIENTE'
  | 'SEGURIDAD_VECINOS';
export type Criticidad = 'BAJA' | 'MEDIA' | 'ALTA' | 'CRITICA';
export type EstadoIncidencia =
  'ABIERTA' | 'EN_GESTION' | 'RESUELTA' | 'CERRADA';

export const TIPOS: TipoIncidencia[] = [
  'BLOQUEO_TAREA',
  'PROBLEMA_TECNICO',
  'RECLAMO_CLIENTE',
  'SEGURIDAD_VECINOS',
];

/** Cuerpo de POST /obras/:obraId/incidencias (plan §6.1). */
export type CuerpoIncidencia = {
  id?: string;
  tipo?: TipoIncidencia;
  criticidad?: Criticidad;
  descripcion?: string;
  fotoIds?: string[];
  tareaId?: string;
  contactoExternoIds?: string[];
};

/** Claves que el cliente nunca ve (CA-6.5, plan §6.6). */
export const PROHIBIDAS_CLIENTE = [
  'responsable',
  'responsableId',
  'tarea',
  'tareaId',
  'criticidad',
  'abiertaPor',
  'contactosExternos',
  'historial',
  'usuario',
  'presupuestoAdicional',
  'visibleCliente',
  'version',
  'puedo',
];

export function apiIncidencias(ctx: Contexto, arq: Sesion, adm: Sesion) {
  const t = apiTareas(ctx, arq, adm);
  const g = apiGastosCliente(ctx, arq, adm);
  const legajos = apiLegajos(ctx);
  const { get, post, patch } = legajos;

  const exigir = <T>(
    r: { status: number; body: unknown },
    status: number,
    que: string,
  ) => {
    if (r.status !== status)
      throw new Error(`${que}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body as T;
  };

  // ------------------------------------------------------------------ obras

  /**
   * Obra En curso (005) con una tarea En curso (007) de un contratista: la
   * seña validada deja la obra con el titular (`cliente`, `ficha`).
   */
  const obraEnCurso = () => t.obraEnCurso();

  /** Obra Pendiente de inicio con su titular, sin tareas asignadas. */
  const obraPendiente = () => t.obraCreada();

  /** Fuerza el estado de la obra en la base. */
  const forzarEstado = (obraId: string, estado: EstadoObra) =>
    g.forzarEstado(obraId, estado);

  // ------------------------------------------------------------------ fotos

  /** Sube una imagen por tus (entidadId = obra); devuelve la respuesta y el id. */
  async function subirFoto(
    obraId: string,
    s: SesionMinima,
    o: {
      entidad?: string;
      contenido?: Buffer;
      nombre?: string;
      tipo?: string;
    } = {},
  ) {
    return legajos.subir(
      o.entidad ?? ENTIDAD_FOTO,
      obraId,
      s,
      o.contenido ?? (await legajos.jpeg()),
      { nombre: o.nombre ?? 'problema.jpg', tipo: o.tipo ?? 'image/jpeg' },
    );
  }

  /** Como `subirFoto`, exigiendo 204; devuelve el id del archivo. */
  async function foto(
    obraId: string,
    s: SesionMinima,
    o: Parameters<typeof subirFoto>[2] = {},
  ) {
    const { res, archivoId } = await subirFoto(obraId, s, o);
    if (res.status !== 204)
      throw new Error(
        `subida tus ${o.entidad ?? ENTIDAD_FOTO}: ${res.status} ${res.text}`,
      );
    return archivoId;
  }

  /** `n` fotos de la entidad dada; devuelve sus ids. */
  async function fotos(
    obraId: string,
    s: SesionMinima,
    n = 1,
    entidad = ENTIDAD_FOTO,
  ) {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) ids.push(await foto(obraId, s, { entidad }));
    return ids;
  }

  // ------------------------------------------------------------- incidencias

  const cuerpo = (d: CuerpoIncidencia = {}) => ({
    id: randomUUID(),
    tipo: 'PROBLEMA_TECNICO' as TipoIncidencia,
    criticidad: 'MEDIA' as Criticidad,
    descripcion: `Filtración ${randomUUID().slice(0, 8)} en el baño`,
    ...d,
  });

  /**
   * POST /obras/:obraId/incidencias. Si no vienen `fotoIds`, sube una foto
   * `incidencia-foto` con la misma sesión.
   */
  async function abrir(
    obraId: string,
    d: CuerpoIncidencia = {},
    s: SesionMinima = arq,
  ) {
    const fotoIds = d.fotoIds ?? (await fotos(obraId, s));
    return post(`/obras/${obraId}/incidencias`, cuerpo({ ...d, fotoIds }), s);
  }

  /** Como `abrir`, exigiendo 201; devuelve la incidencia (proyección del rol). */
  async function incidencia(
    obraId: string,
    d: CuerpoIncidencia = {},
    s: SesionMinima = arq,
  ) {
    return exigir<Incidencia>(await abrir(obraId, d, s), 201, 'incidencia');
  }

  /** Bloqueo de la tarea abierto por quien se indique (contratista por defecto). */
  const bloqueo = (
    obraId: string,
    tareaId: string,
    s: SesionMinima,
    d: CuerpoIncidencia = {},
  ) =>
    incidencia(
      obraId,
      {
        tipo: 'BLOQUEO_TAREA',
        descripcion: 'No llegó el agua a la obra',
        tareaId,
        ...d,
      },
      s,
    );

  /** GET /obras/:obraId/incidencias (filtros como `?estado=…`). */
  const lista = (obraId: string, s: SesionMinima = arq, q = '') =>
    get(`/obras/${obraId}/incidencias${q}`, s);

  /** Ids de la lista de la obra, exigiendo 200. */
  const idsLista = async (obraId: string, s: SesionMinima = arq, q = '') =>
    exigir<ListaIncidencias>(
      await lista(obraId, s, q),
      200,
      'lista',
    ).incidencias.map((i) => i.id);

  /** GET /incidencias (bandeja; `q` con `?pendientes=true&obraId=…`). */
  const bandeja = (q: string, s: SesionMinima = arq) =>
    get(`/incidencias${q}`, s);

  /**
   * Bandeja de pendientes acotada a la obra (la base es compartida, N-048):
   * `incidencias` y, para la Arquitecta, `enGestion` aparte (H14).
   */
  async function pendientes(obraId: string, s: SesionMinima = arq) {
    return exigir<Bandeja>(
      await bandeja(`?pendientes=true&obraId=${obraId}`, s),
      200,
      'bandeja',
    );
  }

  /** GET /incidencias/:id. */
  const detalle = (id: string, s: SesionMinima = arq) =>
    get(`/incidencias/${id}`, s);

  /** Como `detalle`, exigiendo 200. */
  async function vista(id: string, s: SesionMinima = arq) {
    return exigir<Incidencia>(await detalle(id, s), 200, 'detalle');
  }

  /** GET /obras/:obraId/incidencias/responsables. */
  const responsables = (obraId: string, s: SesionMinima = arq) =>
    get(`/obras/${obraId}/incidencias/responsables`, s);

  const version = async (id: string) =>
    (await ctx.prisma.incidencia.findUniqueOrThrow({ where: { id } })).version;

  const obraDe = async (id: string) =>
    (await ctx.prisma.incidencia.findUniqueOrThrow({ where: { id } })).obraId;

  /** PATCH /incidencias/:id con la versión vigente (salvo que venga). */
  const editar = async (
    id: string,
    cambios: {
      criticidad?: Criticidad;
      visibleCliente?: boolean;
      contactoExternoIds?: string[];
    },
    s: SesionMinima = arq,
    v?: number,
  ) =>
    patch(
      `/incidencias/${id}`,
      { version: v ?? (await version(id)), ...cambios },
      s,
    );

  /** POST /incidencias/:id/asignar con la versión vigente (salvo que venga). */
  const asignar = async (
    id: string,
    responsableId: string,
    s: SesionMinima = arq,
    extra: { comentario?: string; version?: number } = {},
  ) =>
    post(
      `/incidencias/${id}/asignar`,
      { version: await version(id), responsableId, ...extra },
      s,
    );

  /**
   * POST /incidencias/:id/resolver con la versión vigente. Si no vienen
   * `fotoIds`, sube una foto `incidencia-foto` del responsable.
   */
  async function resolver(
    id: string,
    s: SesionMinima,
    d: {
      comentario?: string | null;
      fotoIds?: string[];
      version?: number;
    } = {},
  ) {
    const fotoIds = d.fotoIds ?? (await fotos(await obraDe(id), s));
    const { comentario, ...resto } = d;
    return post(
      `/incidencias/${id}/resolver`,
      {
        version: await version(id),
        ...(comentario !== null && {
          comentario: comentario ?? 'Se cambió la junta',
        }),
        ...resto,
        fotoIds,
      },
      s,
    );
  }

  /** POST /incidencias/:id/cerrar con la versión vigente (salvo que venga). */
  const cerrar = async (
    id: string,
    s: SesionMinima = arq,
    d: {
      comentario?: string;
      comentarioVisible?: boolean;
      version?: number;
    } = {},
  ) =>
    post(`/incidencias/${id}/cerrar`, { version: await version(id), ...d }, s);

  /** POST /incidencias/:id/reabrir con la versión vigente (salvo que venga). */
  const reabrir = async (
    id: string,
    s: SesionMinima = arq,
    d: { motivo?: string; comentarioVisible?: boolean; version?: number } = {},
  ) =>
    post(
      `/incidencias/${id}/reabrir`,
      { version: await version(id), motivo: 'Volvió a filtrar', ...d },
      s,
    );

  /** POST /incidencias/:id/adicional (id del presupuesto generado en el cliente). */
  const adicional = (
    id: string,
    s: SesionMinima = arq,
    presupuestoId: string = randomUUID(),
  ) => post(`/incidencias/${id}/adicional`, { presupuestoId }, s);

  /** GET /incidencias/:id/fotos/:fotoId (binario). */
  const fotoIncidencia = (id: string, fotoId: string, s: SesionMinima = arq) =>
    g.descargar(`/incidencias/${id}/fotos/${fotoId}`, s);

  /** Incidencia abierta y asignada (En gestión); devuelve la incidencia abierta. */
  async function enGestion(
    obraId: string,
    responsableId: string,
    d: CuerpoIncidencia = {},
    s: SesionMinima = arq,
  ) {
    const i = await incidencia(obraId, d, s);
    exigir(await asignar(i.id, responsableId), 200, 'asignar');
    return i;
  }

  /** En gestión y resuelta por el responsable. */
  async function resuelta(
    obraId: string,
    responsable: Sesion,
    d: CuerpoIncidencia = {},
    s: SesionMinima = arq,
  ) {
    const i = await enGestion(obraId, responsable.usuarioId, d, s);
    exigir(await resolver(i.id, responsable), 200, 'resolver');
    return i;
  }

  // ---------------------------------------------------------------- reclamos

  /**
   * POST /obras/:obraId/reclamos. Si no vienen `fotoIds`, sube una foto
   * `reclamo-foto` con la misma sesión. `extra` agrega claves prohibidas
   * (`tipo`, `criticidad`) para probar el `strictObject`.
   */
  async function reclamar(
    obraId: string,
    s: SesionMinima,
    d: { id?: string; descripcion?: string; fotoIds?: string[] } = {},
    extra: object = {},
  ) {
    const fotoIds =
      d.fotoIds ?? (await fotos(obraId, s, 1, ENTIDAD_FOTO_RECLAMO));
    return post(
      `/obras/${obraId}/reclamos`,
      {
        id: randomUUID(),
        descripcion: `Mancha de humedad ${randomUUID().slice(0, 8)}`,
        ...d,
        fotoIds,
        ...extra,
      },
      s,
    );
  }

  /** Como `reclamar`, exigiendo 201; devuelve el reclamo (vista reducida). */
  async function reclamo(
    obraId: string,
    s: SesionMinima,
    d: { id?: string; descripcion?: string; fotoIds?: string[] } = {},
  ) {
    return exigir<Reclamo>(await reclamar(obraId, s, d), 201, 'reclamo');
  }

  /** GET /obras/:obraId/reclamos. */
  const reclamos = (obraId: string, s: SesionMinima) =>
    get(`/obras/${obraId}/reclamos`, s);

  /** Ids de los reclamos visibles para la sesión, exigiendo 200. */
  const idsReclamos = async (obraId: string, s: SesionMinima) =>
    exigir<ListaReclamos>(
      await reclamos(obraId, s),
      200,
      'reclamos',
    ).reclamos.map((r) => r.id);

  /** GET /reclamos/:id. */
  const verReclamo = (id: string, s: SesionMinima) => get(`/reclamos/${id}`, s);

  /** GET /reclamos/:id/fotos/:fotoId (binario). */
  const fotoReclamo = (id: string, fotoId: string, s: SesionMinima) =>
    g.descargar(`/reclamos/${id}/fotos/${fotoId}`, s);

  // ------------------------------------------------------------------ tareas

  const tarea = (id: string) =>
    ctx.prisma.tarea.findUniqueOrThrow({ where: { id } });

  /** Bloqueos de la tarea en orden de alta. */
  const bloqueos = (tareaId: string) =>
    ctx.prisma.bloqueoTarea.findMany({
      where: { tareaId },
      orderBy: { createdAt: 'asc' },
    });

  /** Cancela las tareas de la obra como lo hace la 007 al cancelar la obra. */
  const cancelarTareas = (obraId: string) =>
    cancelarTareasDeObra(ctx.app.get(PrismaService), obraId);

  /** Los manuales de la 007 que la 015 borra (regla 4). */
  const bloquearManual = (tareaId: string, s: Sesion) =>
    t.accion(tareaId, 'bloquear', s, { motivo: 'Llueve adentro' });
  const desbloquearManual = (tareaId: string, s: Sesion) =>
    t.accion(tareaId, 'desbloquear', s);

  // ----------------------------------------------------------------- avisos

  /** Emails de ese tipo a esa dirección sobre la incidencia. */
  const avisos = (para: string, tipo: TipoMensaje, incidenciaId: string) =>
    g.emails(para, tipo, 'incidenciaId', incidenciaId);

  /** Espera el primer email de ese tipo sobre la incidencia. */
  const esperarAviso = (
    para: string,
    tipo: TipoMensaje,
    incidenciaId: string,
  ) => g.esperarEmail(para, tipo, 'incidenciaId', incidenciaId);

  /**
   * Espera a que el outbox entregue un tópico de la incidencia y da margen
   * para que un aviso que no debería salir tampoco salga.
   */
  async function entregado(topic: string, incidenciaId: string) {
    await esperarA(
      async () =>
        ctx.publicados.some(
          (m) =>
            m.topic === topic &&
            (m.payload as { incidenciaId?: string })?.incidenciaId ===
              incidenciaId,
        ),
      { timeoutMs: 10_000 },
    );
    await new Promise((ok) => setTimeout(ok, 300));
  }

  /** Lleva el reloj de la app hacia atrás hasta las 3 de la mañana de Argentina; devuelve cómo volver. */
  function relojALas3() {
    const ahora = ctx.dobles.reloj.ahora();
    const tres = new Date(ahora);
    tres.setUTCHours(6, 0, 0, 0); // 03:00 en Argentina (UTC-3)
    if (tres > ahora) tres.setUTCDate(tres.getUTCDate() - 1);
    const ms = tres.getTime() - ahora.getTime();
    ctx.dobles.reloj.avanzar(ms);
    return () => ctx.dobles.reloj.avanzar(-ms);
  }

  return {
    get,
    post,
    patch,
    exigir,
    tareas: t,
    cron: t,
    contacto: g.contacto,
    descargar: g.descargar,
    auditoria: g.auditoria,
    emails: g.emails,
    eventos: (topic: string) => eventosOutbox(ctx, topic),
    // obras
    obraEnCurso,
    obraPendiente,
    forzarEstado,
    // fotos
    subirFoto,
    foto,
    fotos,
    // incidencias
    cuerpo,
    abrir,
    incidencia,
    bloqueo,
    lista,
    idsLista,
    bandeja,
    pendientes,
    detalle,
    vista,
    responsables,
    version,
    editar,
    asignar,
    resolver,
    cerrar,
    reabrir,
    adicional,
    fotoIncidencia,
    enGestion,
    resuelta,
    // reclamos
    reclamar,
    reclamo,
    reclamos,
    idsReclamos,
    verReclamo,
    fotoReclamo,
    // tareas
    tarea,
    bloqueos,
    cancelarTareas,
    bloquearManual,
    desbloquearManual,
    // avisos
    avisos,
    esperarAviso,
    entregado,
    relojALas3,
  };
}

/** Incidencia (plan §6.6); las claves dependen del rol. */
export type Incidencia = {
  id: string;
  tipo: TipoIncidencia;
  criticidad?: Criticidad;
  descripcion: string;
  estado: EstadoIncidencia;
  obra?: { id: string; nombre: string };
  tarea?: { id: string; titulo: string } | null;
  responsable?: { id: string; nombre: string; perfil: string } | null;
  visibleCliente?: boolean;
  deCliente?: boolean;
  abiertaPor?: { id: string; nombre: string; perfil: string };
  contactosExternos?: {
    id: string;
    nombre: string;
    rol: string | null;
    telefono: string | null;
    email: string | null;
  }[];
  fotos?: {
    id: string;
    momento: 'APERTURA' | 'RESOLUCION';
    subidaEn?: string;
  }[];
  historial?: {
    accion: string;
    de: EstadoIncidencia | null;
    a: EstadoIncidencia;
    comentario: string | null;
    comentarioVisible: boolean;
    responsable?: { id: string; nombre: string } | null;
    usuario?: { nombre: string } | null;
    fecha: string;
  }[];
  presupuestoAdicional?: { id: string; numero: string; estado: string } | null;
  migrada?: boolean;
  version?: number;
  puedo?: Record<string, boolean>;
  creadaEn: string;
  actualizadaEn?: string;
};

/** Vista reducida del cliente y sus contactos (CA-6.5). */
export type Reclamo = {
  id: string;
  tipo: TipoIncidencia;
  descripcion: string;
  estado: EstadoIncidencia;
  creadaEn: string;
  resueltaEn?: string | null;
  cerradaEn?: string | null;
  propio: boolean;
  fotos: { id: string; momento: 'APERTURA' | 'RESOLUCION' }[];
  comentarios: { texto: string; fecha: string }[];
};

/** GET /obras/:obraId/incidencias. */
export type ListaIncidencias = {
  obra: { id: string; nombre: string; estado: string };
  incidencias: Incidencia[];
};

/** GET /incidencias?pendientes=true (H14). */
export type Bandeja = { incidencias: Incidencia[]; enGestion?: Incidencia[] };

/** GET /obras/:obraId/reclamos. */
export type ListaReclamos = {
  obra: { id: string; nombre: string; estado: string };
  puedo: { abrir: boolean };
  reclamos: Reclamo[];
};
