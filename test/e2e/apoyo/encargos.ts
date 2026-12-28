// Apoyo de los e2e de la spec 014: proveedores del estudio y encargos a
// terceros. El encargo nace como en producción (plan §6.4): presupuesto
// ENCARGO aceptado (todo o por partida) y anticipo validado; el principal crea
// su obra con `obra.creada` y el adicional cuelga de una obra existente con
// `cobros.adicional-validado`. El proveedor y el plazo del presupuesto se
// escriben en la base (así la activación no depende del editor de la T008);
// lo demás va por la API. Reutiliza obras, contactos, descargas, auditoría y
// emails de los apoyos de la 012 y la 013.
import { randomUUID } from 'node:crypto';
import { Outbox } from '@nestjs/outbox';
import { PrismaService } from '../../../src/infraestructura/prisma.service.js';
import { cuitValido } from '../../../src/modules/proveedores/dominio/cuit.js';
import { type Contexto, esperarA } from './app-de-prueba.js';
import { apiCobros } from './cobros.js';
import { apiCronograma, type Gantt, LUNES } from './cronograma.js';
import { crearClienteConCuenta } from './datos.js';
import { pdf } from './diseno.js';
import { apiGastosCliente } from './gastos-cliente.js';
import { apiLegajos } from './legajos.js';
import { eventosOutbox } from './presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './sesion.js';

export { claves } from './gastos-cliente.js';
export { jpegConExif, pdf } from './diseno.js';
export { LUNES } from './cronograma.js';

type SesionMinima = { auth: { Authorization: string } };

export const ENTIDAD_PLANO_PARTIDA = 'partida-plano';
export const ENTIDAD_DOCUMENTO = 'encargo-documento';
export const ENTIDAD_COMPROBANTE_PROVEEDOR = 'encargo-pago-proveedor';

/** Motivo que ve el cliente en el fin estimado cambiado (plan §6.7). */
export const MOTIVO_CLIENTE_ENCARGO =
  'Reprogramación por la entrega de un encargo.';

export type Moneda = 'ARS' | 'USD';

/** CUIT válido (módulo 11) y distinto en cada llamada: la base es compartida. */
export function cuitUnico(prefijo: '20' | '27' | '30' = '30'): string {
  for (;;) {
    const cuerpo = `${prefijo}${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    for (let dv = 0; dv <= 9; dv++)
      if (cuitValido(`${cuerpo}${dv}`)) return `${cuerpo}${dv}`;
  }
}

export type CuerpoProveedor = {
  id?: string;
  nombre?: string;
  cuit?: string | null;
  telefono?: string | null;
  email?: string | null;
  contactoExternoId?: string | null;
  notas?: string | null;
};

export type CuerpoPartida = {
  titulo: string;
  precio: string;
  costo: string;
  vinietas?: string[];
  incluye?: string[];
  noIncluye?: string[];
};

/** Tres partidas: la tercera es el "adicional propio" que el cliente puede no aceptar (H4). */
export const PARTIDAS: CuerpoPartida[] = [
  { titulo: 'Muebles de cocina', precio: '1000.00', costo: '700.00' },
  { titulo: 'Placares', precio: '2000.00', costo: '1500.00' },
  { titulo: 'Módulo de heladera', precio: '500.00', costo: '300.00' },
];

export const HITO_FABRICACION = 'Fin de fabricación';
export const HITO_ENTREGA = 'Contra entrega';

/** Plan propio 50/30/20: anticipo, fin de fabricación y contra entrega (CA-1.1, CA-3.1). */
export const PLAN_ENCARGO = [
  { numero: 1, porcentaje: '50', disparadorTipo: 'AL_ACEPTAR' },
  {
    numero: 2,
    porcentaje: '30',
    disparadorTipo: 'HITO_EVENTO',
    disparadorValor: { hito: HITO_FABRICACION },
  },
  {
    numero: 3,
    porcentaje: '20',
    disparadorTipo: 'HITO_EVENTO',
    disparadorValor: { hito: HITO_ENTREGA },
  },
];

/** Plazo del presupuesto: relativo (`dias_entrega`), fijo (`fecha_entrega`) o ninguno (H3). */
export type Plazo = { dias: number } | { fecha: string } | null;

export type OpcionesEncargo = {
  moneda?: Moneda;
  objeto?: string;
  /** Por defecto 30 días corridos desde la acreditación. */
  plazo?: Plazo;
  /** Por defecto, un proveedor nuevo; null: sin proveedor (H2). */
  proveedorId?: string | null;
  partidas?: CuerpoPartida[];
  /** Índices de las partidas que acepta el cliente; por defecto todas. */
  aceptar?: number[];
  plan?: object[];
  /** Día de acreditación del anticipo (regla 4). */
  fechaAcreditacion?: string;
  /** Antes de enviar (por ejemplo, subir el plano de una partida). */
  antesDeEnviar?: (p: PresupuestoArmado) => Promise<unknown>;
};

export type PresupuestoArmado = {
  id: string;
  clienteId: string;
  partidas: { id: string; titulo: string; precio: string; costo: string }[];
};

export function apiEncargos(ctx: Contexto, arq: Sesion, adm: Sesion) {
  const g = apiGastosCliente(ctx, arq, adm);
  const cobros = apiCobros(ctx, arq);
  const cron = apiCronograma(ctx, arq, adm);
  const legajos = apiLegajos(ctx);
  const { get, post, put } = g;
  const { patch } = legajos;
  const del = (ruta: string, s: SesionMinima) =>
    ctx.http().delete(`/api/v1${ruta}`).set(s.auth);

  const exigir = <T>(
    r: { status: number; body: unknown },
    status: number,
    que: string,
  ) => {
    if (r.status !== status)
      throw new Error(`${que}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body as T;
  };

  /** Día en Argentina según el reloj de la app, corrido `dias`. */
  function hoy(dias = 0): string {
    const dia = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Argentina/Buenos_Aires',
    }).format(ctx.dobles.reloj.ahora());
    const d = new Date(`${dia}T00:00:00Z`);
    return new Date(d.getTime() + dias * 86_400_000).toISOString().slice(0, 10);
  }

  const dia = (d: Date | null | undefined) =>
    d ? d.toISOString().slice(0, 10) : null;

  // -------------------------------------------------------------- proveedores

  const cuerpoProveedor = (d: CuerpoProveedor = {}) => ({
    id: randomUUID(),
    nombre: `Carpintería ${randomUUID().slice(0, 8)}`,
    cuit: cuitUnico(),
    telefono: '+54 11 4555-0000',
    email: `taller-${randomUUID().slice(0, 8)}@proveedores.test`,
    notas: 'Trabaja con melamina y laqueado',
    ...d,
  });

  /** POST /proveedores. */
  const crearProveedor = (d: CuerpoProveedor = {}, s: SesionMinima = arq) =>
    post('/proveedores', cuerpoProveedor(d), s);

  /** Como `crearProveedor`, exigiendo 201; devuelve el proveedor. */
  async function proveedor(d: CuerpoProveedor = {}, s: SesionMinima = arq) {
    return exigir<Proveedor>(await crearProveedor(d, s), 201, 'proveedor');
  }

  const versionProveedor = async (id: string) =>
    (await ctx.prisma.proveedor.findUniqueOrThrow({ where: { id } })).version;

  /** PATCH /proveedores/:id con la versión vigente (salvo que venga). */
  const editarProveedor = async (
    id: string,
    cambios: Omit<CuerpoProveedor, 'id'> & { estado?: 'ACTIVO' | 'INACTIVO' },
    s: SesionMinima = arq,
    version?: number,
  ) =>
    patch(
      `/proveedores/${id}`,
      { version: version ?? (await versionProveedor(id)), ...cambios },
      s,
    );

  /** DELETE /proveedores/:id. */
  const borrarProveedor = (id: string, s: SesionMinima = arq) =>
    del(`/proveedores/${id}`, s);

  /** GET /proveedores con filtros (`?estado=…&q=…`). */
  const proveedores = (q: string = '', s: SesionMinima = arq) =>
    get(`/proveedores${q}`, s);

  /**
   * Proveedor ACTIVO escrito en la base: lo usan los encargos armados por el
   * apoyo, así la activación no depende de la API de proveedores (T008).
   */
  const proveedorEnBase = (d: { nombre?: string } = {}) =>
    ctx.prisma.proveedor.create({
      data: {
        nombre: d.nombre ?? `Taller ${randomUUID().slice(0, 8)}`,
        cuit: cuitUnico(),
        creadoPor: arq.usuarioId,
      },
    });

  /** Contacto externo de la 002 (sin API propia en estos e2e). */
  const contactoExterno = (d: { nombre?: string } = {}) =>
    ctx.prisma.contactoExterno.create({
      data: {
        nombre: d.nombre ?? 'Jorge Carpintero',
        telefono: '+54 11 4777-1234',
        email: `jorge-${randomUUID().slice(0, 8)}@proveedores.test`,
      },
    });

  // ------------------------------------------------------ presupuesto ENCARGO

  /**
   * Presupuesto ENCARGO en Borrador con sus partidas y su plan, el proveedor y
   * el plazo escritos en la base. `obraId` lo hace adicional (CA-1.1).
   */
  async function presupuestoEncargo(
    clienteId: string,
    o: OpcionesEncargo & { obraId?: string } = {},
  ): Promise<PresupuestoArmado> {
    const p = await cobros.crear({
      tipo: 'ENCARGO',
      moneda: o.moneda ?? 'USD',
      objeto: o.objeto ?? `Amoblamiento ${randomUUID().slice(0, 6)}`,
      clienteId,
      ...(o.obraId && { obraId: o.obraId }),
    });
    const partidas = [];
    for (const x of o.partidas ?? PARTIDAS) {
      const r = await cobros.partida(p.id, x);
      partidas.push({
        id: r.id,
        titulo: x.titulo,
        precio: x.precio,
        costo: x.costo,
      });
    }
    const plan = await cobros.plan(p.id, o.plan ?? PLAN_ENCARGO);
    if (plan.status !== 200)
      throw new Error(`plan: ${plan.status} ${JSON.stringify(plan.body)}`);
    const proveedorId =
      o.proveedorId === undefined
        ? (await proveedorEnBase()).id
        : o.proveedorId;
    const actual = await ctx.prisma.presupuesto.findUniqueOrThrow({
      where: { id: p.id },
    });
    const {
      dias_entrega: _d,
      fecha_entrega: _f,
      ...resto
    } = (actual.variables ?? {}) as Record<string, unknown>;
    const plazo = o.plazo === undefined ? { dias: 30 } : o.plazo;
    await ctx.prisma.presupuesto.update({
      where: { id: p.id },
      data: {
        proveedorId,
        variables: {
          ...resto,
          ...(plazo && 'dias' in plazo && { dias_entrega: plazo.dias }),
          ...(plazo && 'fecha' in plazo && { fecha_entrega: plazo.fecha }),
        },
      },
    });
    return { id: p.id, clienteId, partidas };
  }

  /**
   * Envía, el cliente acepta (todas o las partidas pedidas; con aceptación
   * parcial la Arquitecta confirma el plan) y Administración valida el
   * anticipo en `fechaAcreditacion`.
   */
  async function aceptarYPagar(
    p: PresupuestoArmado,
    cliente: Sesion,
    o: OpcionesEncargo,
  ) {
    await o.antesDeEnviar?.(p);
    const { token } = await cobros.enviar(p.id);
    const elegidas = (o.aceptar ?? p.partidas.map((_, i) => i)).map(
      (i) => p.partidas[i].id,
    );
    const a = await cobros.publico.aceptar(
      token,
      { aceptaTerminos: true, partidas: elegidas },
      cliente.auth,
    );
    if (a.status !== 200)
      throw new Error(`aceptar: ${a.status} ${JSON.stringify(a.body)}`);
    if (a.body.planPendiente) {
      const c = await cobros.post(`/presupuestos/${p.id}/confirmar-plan`, {});
      if (c.status !== 200)
        throw new Error(
          `confirmar plan: ${c.status} ${JSON.stringify(c.body)}`,
        );
    }
    const cuotas = await cobros.esperarCuotas(
      p.id,
      (o.plan ?? PLAN_ENCARGO).length,
    );
    const fechaAcreditacion = o.fechaAcreditacion ?? '2026-12-08';
    await cobros.pagar(adm, cliente, cuotas[0], fechaAcreditacion);
    return { token, cuotas, fechaAcreditacion };
  }

  /**
   * Encargo principal sin esperar a la activación: cliente con cuenta,
   * presupuesto ENCARGO aceptado y anticipo validado; la obra nace (005).
   */
  async function armarPrincipal(o: OpcionesEncargo = {}) {
    const { usuario, ficha } = await crearClienteConCuenta(ctx);
    const cliente = await iniciarSesion(ctx, usuario.email);
    const presupuesto = await presupuestoEncargo(ficha.id, o);
    const pagado = await aceptarYPagar(presupuesto, cliente, o);
    const obra = await esperarA(
      () =>
        ctx.prisma.obra.findUnique({
          where: { presupuestoId: presupuesto.id },
        }),
      { timeoutMs: 10_000 },
    );
    return { obra, cliente, usuario, ficha, presupuesto, ...pagado };
  }

  /** Espera el encargo del presupuesto (lo crea el consumidor `encargos`). */
  const encargoDe = (presupuestoId: string) =>
    esperarA(
      () => ctx.prisma.encargo.findUnique({ where: { presupuestoId } }),
      { timeoutMs: 10_000 },
    ).catch(() => {
      throw new Error(
        `No se activó el encargo del presupuesto ${presupuestoId}`,
      );
    });

  /** Encargo principal activo (EN_FABRICACION). */
  async function encargoPrincipal(o: OpcionesEncargo = {}) {
    const a = await armarPrincipal(o);
    const encargo = await encargoDe(a.presupuesto.id);
    return { ...a, encargo };
  }

  /** Obra de tipo OBRA (005) con su titular, para colgarle adicionales. */
  const obraConCliente = () => g.obraConCliente();

  /**
   * Adicional ENCARGO de la obra dada, sin esperar a la activación. `clienteId`
   * y `cliente` permiten armarlo para otro cliente (H13).
   */
  async function armarAdicional(
    obraId: string,
    titular: { ficha: { id: string }; cliente: Sesion },
    o: OpcionesEncargo = {},
  ) {
    const presupuesto = await presupuestoEncargo(titular.ficha.id, {
      ...o,
      obraId,
    });
    const pagado = await aceptarYPagar(presupuesto, titular.cliente, o);
    return { presupuesto, ...pagado };
  }

  /** Obra con su titular y un encargo adicional activo. */
  async function encargoAdicional(o: OpcionesEncargo = {}) {
    const base = await obraConCliente();
    const a = await armarAdicional(base.obra.id, base, o);
    const encargo = await encargoDe(a.presupuesto.id);
    return { ...base, ...a, encargo };
  }

  /**
   * Vuelve a publicar un evento por el outbox (reintento de N-022), como lo
   * hace el dominio: en una transacción y con notify después.
   */
  async function republicar(topic: string, key: string, payload: object) {
    const outbox = ctx.app.get(Outbox, { strict: false });
    await ctx.app.get(PrismaService).$transaction(async (tx) => {
      await outbox.add(tx, { topic, key, payload });
    });
    outbox.notify();
  }

  /** Mensajes de un tópico que quedaron en dead letters para el presupuesto. */
  const muertos = async (topic: string, presupuestoId: string) =>
    (
      await ctx.prisma.$queryRawUnsafe<{ payload: Record<string, unknown> }[]>(
        'SELECT payload FROM nest_outbox.dead_letters WHERE topic = $1',
        topic,
      )
    ).filter((f) => f.payload?.presupuestoId === presupuestoId);

  /** Mensajes pendientes o en dead letters con esa clave (p. ej. `obra-<id>`). */
  const retenidos = async (key: string) => {
    const [{ n }] = await ctx.prisma.$queryRawUnsafe<{ n: number }[]>(
      `SELECT (
         (SELECT count(*) FROM nest_outbox.messages WHERE key = $1) +
         (SELECT count(*) FROM nest_outbox.dead_letters WHERE key = $1)
       )::int AS n`,
      key,
    );
    return n;
  };

  // ----------------------------------------------------------- cronograma

  /**
   * Espera el cronograma de la obra (006 genera una tarea por partida) y lo
   * deja desde el lunes 01/03/2027 con 8 h por tarea, así cada tarea ocupa
   * un día de obra. Devuelve el Gantt y las tareas por título de partida.
   */
  async function conCronograma(obraId: string) {
    await esperarA(
      () => ctx.prisma.cronograma.findUnique({ where: { obraId } }),
      { timeoutMs: 10_000 },
    );
    const g0 = (await cron.ver(obraId)).body as Gantt;
    const gantt = await cron.aplicar(obraId, [
      { tipo: 'inicioPrevisto', fecha: LUNES },
      ...g0.tareas.map((t) => ({
        tipo: 'duracion',
        tareaId: t.id,
        horas: '8',
      })),
    ]);
    const tarea = (titulo: string) => {
      const t = gantt.tareas.find((x) => x.titulo === titulo);
      if (!t) throw new Error(`sin tarea «${titulo}»`);
      return t;
    };
    return { gantt, tarea };
  }

  /** Inicio de una tarea en el Gantt de la Arquitecta. */
  const inicio = async (obraId: string, tareaId: string) =>
    ((await cron.ver(obraId)).body as Gantt).tareas.find(
      (t) => t.id === tareaId,
    )?.inicio ?? null;

  /** Contratista nuevo con la tarea asignada y enviada (Asignada, 007). */
  async function asignar(obraId: string, tareaId: string) {
    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    await cron.aplicar(obraId, [
      { tipo: 'contratista', tareaId, contratistaId: contratista.usuarioId },
    ]);
    const r = await post(`/obras/${obraId}/tareas/enviar`, {}, arq);
    if (r.status !== 200)
      throw new Error(`enviar tareas: ${r.status} ${JSON.stringify(r.body)}`);
    return contratista;
  }

  // -------------------------------------------------------------- encargos

  /** GET /obras/:obraId/encargos. */
  const lista = (obraId: string, s: SesionMinima = arq) =>
    get(`/obras/${obraId}/encargos`, s);

  /** GET /encargos/:id. */
  const detalle = (id: string, s: SesionMinima = arq) =>
    get(`/encargos/${id}`, s);

  /** Como `detalle`, exigiendo 200. */
  async function vista(id: string, s: SesionMinima = arq) {
    return exigir<EncargoVista>(await detalle(id, s), 200, 'encargo');
  }

  const versionEncargo = async (id: string) =>
    (await ctx.prisma.encargo.findUniqueOrThrow({ where: { id } })).version;

  /** PATCH /encargos/:id/proveedor con la versión vigente (salvo que venga). */
  const cambiarProveedor = async (
    id: string,
    proveedorId: string,
    s: SesionMinima = arq,
    version?: number,
  ) =>
    patch(
      `/encargos/${id}/proveedor`,
      { version: version ?? (await versionEncargo(id)), proveedorId },
      s,
    );

  /** PATCH /encargos/:id/entrega con la versión vigente (salvo que venga). */
  const reprogramar = async (
    id: string,
    d: { fecha: string; desde?: string; hasta?: string; motivo?: string },
    s: SesionMinima = arq,
    version?: number,
  ) =>
    patch(
      `/encargos/${id}/entrega`,
      { version: version ?? (await versionEncargo(id)), ...d },
      s,
    );

  /** POST /encargos/:id/recibir con la versión vigente (salvo que venga). */
  const recibir = async (
    id: string,
    d: { fecha?: string } = {},
    s: SesionMinima = arq,
    version?: number,
  ) =>
    post(
      `/encargos/${id}/recibir`,
      { version: version ?? (await versionEncargo(id)), ...d },
      s,
    );

  /** PUT /encargos/:id/instalaciones con la versión vigente (salvo que venga). */
  const vincular = async (
    id: string,
    tareaIds: string[],
    s: SesionMinima = arq,
    version?: number,
  ) =>
    put(
      `/encargos/${id}/instalaciones`,
      { version: version ?? (await versionEncargo(id)), tareaIds },
      s,
    );

  /** POST /cuotas/:id/hito-cumplido (004, sin cambios). */
  const hitoCumplido = (cuotaId: string, s: SesionMinima = adm) =>
    post(`/cuotas/${cuotaId}/hito-cumplido`, {}, s);

  // ------------------------------------------------------------ documentos

  /** Plano o especificación por tus (entidadId = encargo); PDF salvo que venga otro. */
  async function subirDocumento(
    encargoId: string,
    s: SesionMinima = arq,
    archivo: { contenido?: Buffer; nombre?: string; tipo?: string } = {},
  ) {
    return legajos.subir(
      ENTIDAD_DOCUMENTO,
      encargoId,
      s,
      archivo.contenido ?? pdf(),
      {
        nombre: archivo.nombre ?? 'plano-cocina.pdf',
        tipo: archivo.tipo ?? 'application/pdf',
      },
    );
  }

  /** Como `subirDocumento`, exigiendo 204; devuelve el id del archivo. */
  async function archivoDocumento(
    encargoId: string,
    archivo: Parameters<typeof subirDocumento>[2] = {},
  ) {
    const { res, archivoId } = await subirDocumento(encargoId, arq, archivo);
    if (res.status !== 204)
      throw new Error(`documento: ${res.status} ${res.text}`);
    return archivoId;
  }

  /** POST /encargos/:id/documentos. */
  const crearDocumento = (
    encargoId: string,
    d: {
      id?: string;
      tipo?: 'PLANO' | 'ESPECIFICACION';
      titulo?: string;
      archivoId: string;
      reemplazaId?: string;
    },
    s: SesionMinima = arq,
  ) =>
    post(
      `/encargos/${encargoId}/documentos`,
      { id: randomUUID(), tipo: 'PLANO', titulo: 'Plano de cocina', ...d },
      s,
    );

  /** Sube y registra un documento, exigiendo 201; devuelve el documento. */
  async function documento(
    encargoId: string,
    d: {
      tipo?: 'PLANO' | 'ESPECIFICACION';
      titulo?: string;
      reemplazaId?: string;
    } = {},
  ) {
    const archivoId = await archivoDocumento(encargoId);
    return exigir<Documento>(
      await crearDocumento(encargoId, { ...d, archivoId }),
      201,
      'documento',
    );
  }

  /** GET /encargos/:id/archivos/:archivoId (documento o plano de partida). */
  const archivo = (encargoId: string, archivoId: string, s: SesionMinima) =>
    g.descargar(`/encargos/${encargoId}/archivos/${archivoId}`, s);

  /** GET /tareas/:tareaId/planos-encargo (contratista). */
  const planosTarea = (tareaId: string, s: SesionMinima) =>
    get(`/tareas/${tareaId}/planos-encargo`, s);

  /** GET /tareas/:tareaId/planos-encargo/:archivoId. */
  const planoTarea = (tareaId: string, archivoId: string, s: SesionMinima) =>
    g.descargar(`/tareas/${tareaId}/planos-encargo/${archivoId}`, s);

  /** Plano de la partida por tus (entidadId = partida), JPEG o PDF. */
  async function subirPlanoPartida(
    partidaId: string,
    s: SesionMinima = arq,
    archivo: { contenido?: Buffer; nombre?: string; tipo?: string } = {},
  ) {
    return legajos.subir(
      ENTIDAD_PLANO_PARTIDA,
      partidaId,
      s,
      archivo.contenido ?? pdf(),
      {
        nombre: archivo.nombre ?? 'plano-partida.pdf',
        tipo: archivo.tipo ?? 'application/pdf',
      },
    );
  }

  /** GET /presupuestos/:id/partidas/:partidaId/plano. */
  const planoPartida = (
    presupuestoId: string,
    partidaId: string,
    s: SesionMinima = arq,
  ) =>
    g.descargar(
      `/presupuestos/${presupuestoId}/partidas/${partidaId}/plano`,
      s,
    );

  /** DELETE /presupuestos/:id/partidas/:partidaId/plano. */
  const quitarPlanoPartida = (
    presupuestoId: string,
    partidaId: string,
    s: SesionMinima = arq,
  ) => del(`/presupuestos/${presupuestoId}/partidas/${partidaId}/plano`, s);

  /** GET /publico/presupuestos/:token/partidas/:partidaId/plano (sin sesión). */
  const planoPublico = (token: string, partidaId: string) =>
    ctx
      .http()
      .get(`/api/v1/publico/presupuestos/${token}/partidas/${partidaId}/plano`)
      .buffer(true)
      .parse((res, cb) => {
        const partes: Buffer[] = [];
        res.on('data', (c: Buffer) => partes.push(c));
        res.on('end', () => cb(null, Buffer.concat(partes)));
      });

  // ------------------------------------------------------ pagos al proveedor

  /** Comprobante del pago al proveedor por tus (entidadId = encargo); devuelve la respuesta y el id. */
  async function subirComprobantePago(
    encargoId: string,
    s: SesionMinima = adm,
  ) {
    return legajos.subir(ENTIDAD_COMPROBANTE_PROVEEDOR, encargoId, s, pdf(), {
      nombre: 'transferencia-proveedor.pdf',
      tipo: 'application/pdf',
    });
  }

  /** Como `subirComprobantePago`, exigiendo 204; devuelve el id. */
  async function comprobantePagoId(encargoId: string, s: SesionMinima = adm) {
    const { res, archivoId } = await subirComprobantePago(encargoId, s);
    if (res.status !== 204)
      throw new Error(`comprobante al proveedor: ${res.status} ${res.text}`);
    return archivoId;
  }

  type CuerpoPago = {
    id?: string;
    monto?: string;
    moneda?: Moneda;
    fecha?: string;
    medio?: 'TRANSFERENCIA' | 'EFECTIVO';
    comprobanteId?: string;
    notas?: string;
  };

  const cuerpoPago = (d: CuerpoPago = {}) => ({
    id: randomUUID(),
    monto: '400.00',
    moneda: 'USD' as Moneda,
    fecha: hoy(),
    medio: 'TRANSFERENCIA' as const,
    notas: 'Anticipo al taller',
    ...d,
  });

  /** POST /encargos/:id/pagos-proveedor, subiendo el comprobante si no viene. */
  async function registrarPago(
    encargoId: string,
    d: CuerpoPago = {},
    s: SesionMinima = adm,
  ) {
    const comprobanteId =
      d.comprobanteId ?? (await comprobantePagoId(encargoId, s));
    return post(
      `/encargos/${encargoId}/pagos-proveedor`,
      { ...cuerpoPago(d), comprobanteId },
      s,
    );
  }

  /** Como `registrarPago`, exigiendo 201; devuelve el pago. */
  async function pagoProveedor(encargoId: string, d: CuerpoPago = {}) {
    return exigir<{ pago: PagoProveedor }>(
      await registrarPago(encargoId, d),
      201,
      'pago al proveedor',
    ).pago;
  }

  const versionPago = async (id: string) =>
    (await ctx.prisma.pagoProveedor.findUniqueOrThrow({ where: { id } }))
      .version;

  /** POST /pagos-proveedor/:id/anular con la versión vigente (salvo que venga). */
  const anularPago = async (
    id: string,
    motivo: string | undefined,
    s: SesionMinima = adm,
    version?: number,
  ) =>
    post(
      `/pagos-proveedor/${id}/anular`,
      {
        version: version ?? (await versionPago(id)),
        ...(motivo !== undefined && { motivo }),
      },
      s,
    );

  /** GET /pagos-proveedor/:id/comprobante. */
  const comprobantePago = (id: string, s: SesionMinima) =>
    g.descargar(`/pagos-proveedor/${id}/comprobante`, s);

  return {
    get,
    post,
    patch,
    put,
    del,
    exigir,
    hoy,
    dia,
    cobros,
    cron,
    forzarEstado: g.forzarEstado,
    contacto: g.contacto,
    descargar: g.descargar,
    auditoria: g.auditoria,
    emails: g.emails,
    esperarEmail: g.esperarEmail,
    eventos: (topic: string) => eventosOutbox(ctx, topic),
    // proveedores
    cuerpoProveedor,
    crearProveedor,
    proveedor,
    versionProveedor,
    editarProveedor,
    borrarProveedor,
    proveedores,
    contactoExterno,
    proveedorEnBase,
    // activación
    presupuestoEncargo,
    aceptarYPagar,
    armarPrincipal,
    encargoDe,
    encargoPrincipal,
    obraConCliente,
    armarAdicional,
    encargoAdicional,
    republicar,
    muertos,
    retenidos,
    // cronograma
    conCronograma,
    inicio,
    asignar,
    // encargos
    lista,
    detalle,
    vista,
    versionEncargo,
    cambiarProveedor,
    reprogramar,
    recibir,
    vincular,
    hitoCumplido,
    // documentos
    subirDocumento,
    archivoDocumento,
    crearDocumento,
    documento,
    archivo,
    planosTarea,
    planoTarea,
    subirPlanoPartida,
    planoPartida,
    quitarPlanoPartida,
    planoPublico,
    // pagos al proveedor
    subirComprobantePago,
    comprobantePagoId,
    cuerpoPago,
    registrarPago,
    pagoProveedor,
    versionPago,
    anularPago,
    comprobantePago,
  };
}

/** Proveedor (plan §6.1). */
export type Proveedor = {
  id: string;
  nombre: string;
  cuit: string | null;
  telefono: string | null;
  email: string | null;
  contactoExterno: {
    id: string;
    nombre: string;
    telefono: string | null;
    email: string | null;
  } | null;
  notas: string | null;
  estado: 'ACTIVO' | 'INACTIVO';
  enUso: boolean;
  version: number;
};

export type MontoMoneda = { moneda: Moneda; monto: string };

/** Documento del encargo (plan §6.8). */
export type Documento = {
  id: string;
  tipo: 'PLANO' | 'ESPECIFICACION';
  titulo: string;
  archivo: { id?: string; nombre: string; mime: string };
  subidoEn: string;
  reemplazado: boolean;
  reemplazaId?: string | null;
};

/** Pago al proveedor (plan §6.5). */
export type PagoProveedor = {
  id: string;
  monto: string;
  moneda: Moneda;
  fecha: string;
  medio: 'TRANSFERENCIA' | 'EFECTIVO';
  notas: string | null;
  estado: 'REGISTRADO' | 'ANULADO';
  motivoAnulacion: string | null;
  version: number;
};

/** Encargo (plan §6.8); las claves dependen del rol. */
export type EncargoVista = {
  id: string;
  titulo: string;
  esAdicional?: boolean;
  presupuesto?: { id: string; codigo: string };
  moneda?: Moneda;
  estado: 'EN_FABRICACION' | 'ENTREGADO';
  proveedor?: {
    id: string;
    nombre: string;
    cuit: string | null;
    estado: 'ACTIVO' | 'INACTIVO';
  } | null;
  plazo?: { dias?: number | null; fecha?: string | null };
  fechaAnticipo?: string;
  fechaEstimada: string | null;
  entrega: {
    fecha: string | null;
    desde?: string | null;
    hasta?: string | null;
    entregado?: boolean;
    entregadoEn?: string | null;
    entregadoDia?: string | null;
  };
  partidas: {
    id?: string;
    numero: number;
    titulo: string;
    precio?: string;
    costo?: string;
    plano?: { nombre: string; mime: string; archivoId?: string } | null;
  }[];
  cuotas?: {
    id?: string;
    numero: number;
    concepto?: string;
    monto: string;
    estado: string;
    disparadorTipo?: string;
    hito?: string | null;
    puedoMarcarHito?: boolean;
  }[];
  totales?: { precio: string; cobrado: MontoMoneda[]; saldo: MontoMoneda[] };
  pagado?: MontoMoneda[];
  saldo?: MontoMoneda[];
  pagosProveedor?: PagoProveedor[];
  margen?: {
    presupuestado: {
      moneda?: Moneda;
      precio: string;
      costo: string;
      monto: string;
      porcentaje: string | null;
    };
    real: { moneda: Moneda; cobrado: string; pagado: string; margen: string }[];
  };
  instalaciones?: {
    tareaId: string;
    titulo: string;
    origen: 'PARTIDA' | 'MANUAL';
  }[];
  documentos: Documento[];
  historial?: unknown[];
  puedo?: Record<string, boolean>;
  version?: number;
};

/** GET /obras/:obraId/encargos (plan §6.5). */
export type ListaEncargos = {
  obra: { id: string; nombre: string; estado: string };
  encargos: EncargoVista[];
};
