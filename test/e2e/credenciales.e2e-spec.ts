// Spec 010, T013: credencial digital QR (RF-6, RF-7). Mi credencial y las de
// los ayudantes, la página pública mínima, "habilitado hoy" con el turno del
// cronograma y la ART del ayudante, revocación, baja, reemisión y el token
// guardado solo como hash y cifrado (CA-6.1, 6.2, 7.1, 7.1b, 7.2).
import { createHash, randomBytes } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import {
  ayudante,
  apiLegajos,
  archivoDePrueba,
  DATOS_LEGAJO,
  VENCIMIENTO_LEJANO,
} from './apoyo/legajos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';
import { LUNES } from './apoyo/cronograma.js';

type Credencial = {
  id: string;
  persona: 'CONTRATISTA' | 'AYUDANTE';
  nombre: string;
  dni?: string;
  gremios: string[];
  obrasHoy: { id: string; nombre: string }[];
  artVence: string | null;
  habilitadoHoy: boolean;
  estado: 'ACTIVA' | 'REVOCADA';
  url?: string;
};

const API = '/api/v1';
const tokenDe = (url: string) => {
  const m = /\/c\/([A-Za-z0-9_-]{22})$/.exec(url);
  if (!m) throw new Error(`url de credencial inesperada: ${url}`);
  return m[1];
};
const masDias = (dia: string, n: number) =>
  new Date(new Date(`${dia}T00:00:00Z`).getTime() + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

describe('Credencial digital QR (RF-6, RF-7)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let arq: Sesion;
  let sis: Sesion;
  let api: ReturnType<typeof apiLegajos>;
  let tareas: ReturnType<typeof apiTareas>;

  beforeAll(async () => {
    // LEGAJOS real: la baja de la cuenta revoca las credenciales (CA-7.2).
    ctx = await crearAppDePrueba({ reales: ['legajos'] });
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    arq = await sesionComo(ctx, 'ARQUITECTA');
    sis = await sesionComo(ctx, 'SISTEMA');
    api = apiLegajos(ctx);
    tareas = apiTareas(ctx, arq, adm);
  });
  afterEach(() => irA(null));
  afterAll(() => ctx?.cerrar());

  /** Mueve el RelojFalso al mediodía de Buenos Aires de `dia` (null: hoy real). */
  function irA(dia: string | null) {
    const reloj = ctx.dobles.reloj;
    const objetivo = dia ? Date.parse(`${dia}T15:00:00Z`) : Date.now();
    reloj.avanzar(objetivo - reloj.ahora().getTime());
  }

  const publica = (token: string) =>
    ctx.http().get(`${API}/publico/credenciales/${token}`);

  const contratista = async () => {
    const usuario = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const legajo = await api.legajoDe(usuario.id);
    return { usuario, legajo, sesion: await iniciarSesion(ctx, usuario.email) };
  };

  async function miCredencial(s: Sesion) {
    const r = await api.get('/mi-credencial', s);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as { titular: Credencial; ayudantes: Credencial[] };
  }

  it('mi credencial y las de mis ayudantes, con DNI, gremio, ART y QR; se emiten al primer uso (CA-6.1, CA-6.2, H13)', async () => {
    const c = await contratista();
    const conArt = await ayudante(ctx, c.legajo.id, {
      cargadoPor: adm.usuarioId,
      nombre: 'Pedro Ayudante',
      dni: '30111222',
      art: '2099-06-30',
    });
    await ayudante(ctx, c.legajo.id, {
      cargadoPor: adm.usuarioId,
      nombre: 'Dado De baja',
      baja: true,
    });
    expect(
      await ctx.prisma.credencial.count({ where: { usuarioId: c.usuario.id } }),
    ).toBe(0);

    const m = await miCredencial(c.sesion);
    expect(m.titular).toMatchObject({
      persona: 'CONTRATISTA',
      nombre: 'Nombre Apellido',
      dni: DATOS_LEGAJO.dni,
      gremios: ['Gremio de pruebas (legajos)'],
      obrasHoy: [],
      artVence: VENCIMIENTO_LEJANO,
      habilitadoHoy: false,
      estado: 'ACTIVA',
    });
    const web = process.env.WEB_URL ?? 'http://localhost:3000';
    expect(m.titular.url!.startsWith(`${web}/c/`)).toBe(true);
    expect(m.ayudantes).toHaveLength(1);
    expect(m.ayudantes[0]).toMatchObject({
      persona: 'AYUDANTE',
      nombre: 'Pedro Ayudante',
      dni: '30111222',
      gremios: ['Gremio de pruebas (legajos)'],
      artVence: '2099-06-30',
      estado: 'ACTIVA',
    });
    expect(tokenDe(m.ayudantes[0].url!)).not.toBe(tokenDe(m.titular.url!));

    // La segunda vez es la misma credencial: una activa por persona.
    const otra = await miCredencial(c.sesion);
    expect(otra.titular.url).toBe(m.titular.url);
    expect(otra.ayudantes[0].url).toBe(m.ayudantes[0].url);
    expect(
      await ctx.prisma.credencial.count({
        where: { OR: [{ usuarioId: c.usuario.id }, { ayudanteId: conArt.id }] },
      }),
    ).toBe(2);
    const emitidas = await ctx.prisma.registroAuditoria.count({
      where: {
        accion: 'CREDENCIAL_EMITIDA',
        entidadId: { in: [m.titular.id, m.ayudantes[0].id] },
      },
    });
    expect(emitidas).toBe(2);
  });

  it('Administración ve todo; la Arquitecta sin DNI ni URL; los demás perfiles no (plan §6.5)', async () => {
    const c = await contratista();
    await ayudante(ctx, c.legajo.id, { cargadoPor: adm.usuarioId });
    await miCredencial(c.sesion);

    const deAdm = await api.get(`/legajos/${c.legajo.id}/credenciales`, adm);
    expect(deAdm.status, JSON.stringify(deAdm.body)).toBe(200);
    expect(deAdm.body).toHaveLength(2);
    for (const x of deAdm.body as Credencial[]) {
      expect(x.dni).toMatch(/^\d{7,8}$/);
      expect(x.url).toMatch(/\/c\/[A-Za-z0-9_-]{22}$/);
    }

    const deArq = await api.get(`/legajos/${c.legajo.id}/credenciales`, arq);
    expect(deArq.status, JSON.stringify(deArq.body)).toBe(200);
    expect(deArq.body).toHaveLength(2);
    for (const x of deArq.body as Credencial[]) {
      expect(x).not.toHaveProperty('dni');
      expect(x).not.toHaveProperty('url');
    }
    expect(JSON.stringify(deArq.body)).not.toContain(DATOS_LEGAJO.dni);

    // Otro contratista no ve credenciales ajenas; el cliente ni Sis entran.
    const otro = await contratista();
    esProblema(
      await api.get(`/legajos/${c.legajo.id}/credenciales`, otro.sesion),
      404,
      'NO_ENCONTRADO',
    );
    const cliente = await sesionComo(ctx, 'CLIENTE');
    expect((await api.get('/mi-credencial', cliente)).status).toBe(403);
    expect((await api.get('/mi-credencial', sis)).status).toBe(403);
    expect(
      (await api.get(`/legajos/${c.legajo.id}/credenciales`, sis)).status,
    ).toBe(403);

    // El diseñador no tiene credencial (CA-1.4).
    const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const legDis = await api.legajoDe(dis.id);
    esProblema(
      await api.get(`/legajos/${legDis.id}/credenciales`, adm),
      404,
      'NO_ENCONTRADO',
    );
    esProblema(
      await api.post(`/legajos/${legDis.id}/credenciales`, {}, adm),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('la página pública muestra solo nombre, gremios, habilitado hoy y si hay foto, sin DNI ni obra, y no se guarda en caché (CA-7.1)', async () => {
    const c = await contratista();
    const fotoId = await api.subirFoto(c.legajo.id, adm);
    const ed = await api.editar(c.legajo.id, { fotoId }, adm);
    expect(ed.status, JSON.stringify(ed.body)).toBe(200);
    const m = await miCredencial(c.sesion);
    const token = tokenDe(m.titular.url!);

    const r = await publica(token);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual([
      'gremios',
      'habilitadoHoy',
      'nombre',
      'tieneFoto',
    ]);
    expect(r.body).toEqual({
      nombre: 'Nombre Apellido',
      gremios: ['Gremio de pruebas (legajos)'],
      habilitadoHoy: false,
      tieneFoto: true,
    });
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.text).not.toContain(DATOS_LEGAJO.dni);

    const foto = await ctx
      .http()
      .get(`${API}/publico/credenciales/${token}/foto`);
    expect(foto.status).toBe(200);
    expect(foto.headers['content-type']).toMatch(/^image\//);
    expect(foto.headers['cache-control']).toBe('no-store');
  });

  it('si la foto no está en el almacenamiento, la pública y la del legajo dan 404, no 500 (N-041)', async () => {
    const c = await contratista();
    const archivo = await archivoDePrueba(ctx, {
      entidad: 'legajo-foto',
      entidadId: c.legajo.id,
      subidoPorId: adm.usuarioId,
      mime: 'image/jpeg',
      nombre: 'foto.jpg',
    });
    await ctx.prisma.legajo.update({
      where: { id: c.legajo.id },
      data: { fotoArchivoId: archivo.id },
    });
    const token = tokenDe((await miCredencial(c.sesion)).titular.url!);
    esProblema(
      await ctx.http().get(`${API}/publico/credenciales/${token}/foto`),
      404,
      'NO_ENCONTRADO',
    );
    esProblema(
      await api.get(`/legajos/${c.legajo.id}/foto`, adm),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('habilitado hoy: con turno hoy en una tarea suya abierta sí, sin turno no; el ayudante, según su ART (CA-7.1b, H8, H15)', async () => {
    const o = await tareas.obraAsignada();
    const usuarioId = o.contratista.usuarioId;
    // Un turno del cronograma (006) en su tarea asignada, el lunes LUNES.
    const conTurno = LUNES;
    await ctx.prisma.ocupacionTarea.create({
      data: {
        tareaId: o.tareaId,
        fecha: new Date(`${conTurno}T00:00:00Z`),
        turno: 'M',
        horas: '4',
        obraId: o.obra.id,
        contratistaId: usuarioId,
      },
    });
    const legajo = await api.legajoDe(usuarioId);
    const vigente = await ayudante(ctx, legajo.id, {
      cargadoPor: adm.usuarioId,
      nombre: 'Con ART',
      art: conTurno,
    });
    const vencida = await ayudante(ctx, legajo.id, {
      cargadoPor: adm.usuarioId,
      nombre: 'ART vencida',
      art: masDias(conTurno, -1),
    });

    irA(conTurno);
    // Con el reloj movido, el access token anterior venció: otra sesión.
    const m = await miCredencial(await iniciarSesion(ctx, o.contratista.email));
    expect(m.titular.habilitadoHoy).toBe(true);
    expect(m.titular.obrasHoy).toEqual([
      { id: o.obra.id, nombre: o.obra.nombre },
    ]);
    const de = (id: string) => m.ayudantes.find((a) => a.nombre === id)!;
    expect(de('Con ART').habilitadoHoy).toBe(true);
    expect(de('ART vencida').habilitadoHoy).toBe(false);

    const titular = await publica(tokenDe(m.titular.url!));
    expect(titular.body.habilitadoHoy).toBe(true);
    expect(JSON.stringify(titular.body)).not.toContain(o.obra.nombre);
    expect(
      (await publica(tokenDe(de('Con ART').url!))).body.habilitadoHoy,
    ).toBe(true);
    expect(
      (await publica(tokenDe(de('ART vencida').url!))).body.habilitadoHoy,
    ).toBe(false);
    expect(vigente.id).not.toBe(vencida.id);

    // Sin turno ese día: no habilitado, y su ayudante tampoco.
    irA(masDias(conTurno, 1));
    expect((await publica(tokenDe(m.titular.url!))).body.habilitadoHoy).toBe(
      false,
    );
    expect(
      (await publica(tokenDe(de('Con ART').url!))).body.habilitadoHoy,
    ).toBe(false);

    // Con turno pero la tarea ya no está abierta (rechazada): no habilitado.
    irA(conTurno);
    await ctx.prisma.tarea.update({
      where: { id: o.tareaId },
      data: { estado: 'RECHAZADA' },
    });
    expect((await publica(tokenDe(m.titular.url!))).body.habilitadoHoy).toBe(
      false,
    );
  });

  it('Administración revoca: el token deja de valer (404 como uno desconocido) y queda auditado sin el token (CA-7.2, H12)', async () => {
    const c = await contratista();
    const m = await miCredencial(c.sesion);
    const token = tokenDe(m.titular.url!);
    expect((await publica(token)).status).toBe(200);

    esProblema(
      await api.post(
        `/credenciales/${m.titular.id}/revocar`,
        { motivo: 'Perdió el celular' },
        arq,
      ),
      403,
      'SIN_PERMISO',
    );
    const r = await api.post(
      `/credenciales/${m.titular.id}/revocar`,
      { motivo: 'Perdió el celular' },
      adm,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ id: m.titular.id, estado: 'REVOCADA' });
    expect(r.body).not.toHaveProperty('url');

    const revocada = await publica(token);
    esProblema(revocada, 404, 'NO_ENCONTRADO');
    const desconocida = await publica(randomBytes(16).toString('base64url'));
    esProblema(desconocida, 404, 'NO_ENCONTRADO');
    esProblema(await publica('no-es-un-token'), 404, 'NO_ENCONTRADO');
    expect(revocada.body.detail).toBe(desconocida.body.detail);
    esProblema(
      await ctx.http().get(`${API}/publico/credenciales/${token}/foto`),
      404,
      'NO_ENCONTRADO',
    );

    esProblema(
      await api.post(
        `/credenciales/${m.titular.id}/revocar`,
        { motivo: 'Otra vez' },
        adm,
      ),
      409,
      'TRANSICION_INVALIDA',
    );

    // El titular la ve revocada, sin QR, hasta que Administración la reemita.
    const despues = await miCredencial(c.sesion);
    expect(despues.titular).toMatchObject({
      id: m.titular.id,
      estado: 'REVOCADA',
    });
    expect(despues.titular).not.toHaveProperty('url');

    const fila = await ctx.prisma.credencial.findUniqueOrThrow({
      where: { id: m.titular.id },
    });
    expect(fila).toMatchObject({
      estado: 'REVOCADA',
      revocadaPor: adm.usuarioId,
      motivoRevocacion: 'Perdió el celular',
    });
    const audit = await ctx.prisma.registroAuditoria.findFirstOrThrow({
      where: { accion: 'CREDENCIAL_REVOCADA', entidadId: m.titular.id },
    });
    expect(audit.usuarioId).toBe(adm.usuarioId);
    expect(JSON.stringify(audit.detalle)).not.toContain(token);
  });

  it('la baja del ayudante y la del contratista revocan sus credenciales, auditadas (CA-7.2)', async () => {
    const c = await contratista();
    const a = await ayudante(ctx, c.legajo.id, { cargadoPor: adm.usuarioId });
    await ayudante(ctx, c.legajo.id, {
      cargadoPor: adm.usuarioId,
      nombre: 'Sigue activo',
    });
    const m = await miCredencial(c.sesion);
    const credA = m.ayudantes.find((x) => x.nombre === 'Ayudante De prueba')!;
    const credOtro = m.ayudantes.find((x) => x.nombre === 'Sigue activo')!;

    const baja = await api.post(
      `/legajos/${c.legajo.id}/ayudantes/${a.id}/baja`,
      { version: await api.versionAyudante(a.id) },
      adm,
    );
    expect(baja.status, JSON.stringify(baja.body)).toBe(200);
    esProblema(await publica(tokenDe(credA.url!)), 404, 'NO_ENCONTRADO');
    expect(
      await ctx.prisma.credencial.findUniqueOrThrow({
        where: { id: credA.id },
      }),
    ).toMatchObject({
      estado: 'REVOCADA',
      motivoRevocacion: 'Baja del ayudante',
      revocadaPor: adm.usuarioId,
    });
    expect((await publica(tokenDe(credOtro.url!))).status).toBe(200);
    // A un ayudante dado de baja no se le emite otra (409).
    esProblema(
      await api.post(
        `/legajos/${c.legajo.id}/credenciales`,
        { ayudanteId: a.id },
        adm,
      ),
      409,
      'TRANSICION_INVALIDA',
    );

    const r = await ctx
      .http()
      .post(`${API}/usuarios/${c.usuario.id}/baja`)
      .set(sis.auth);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    esProblema(await publica(tokenDe(m.titular.url!)), 404, 'NO_ENCONTRADO');
    esProblema(await publica(tokenDe(credOtro.url!)), 404, 'NO_ENCONTRADO');
    const auditadas = await ctx.prisma.registroAuditoria.findMany({
      where: {
        accion: 'CREDENCIAL_REVOCADA',
        entidadId: { in: [credA.id, credOtro.id, m.titular.id] },
      },
    });
    expect(new Set(auditadas.map((x) => x.entidadId))).toEqual(
      new Set([credA.id, credOtro.id, m.titular.id]),
    );
    expect(auditadas).toHaveLength(3);
    esProblema(
      await api.post(`/legajos/${c.legajo.id}/credenciales`, {}, adm),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('Administración reemite: la anterior queda revocada como "Reemitida" y su token deja de valer (H14)', async () => {
    const c = await contratista();
    const a = await ayudante(ctx, c.legajo.id, { cargadoPor: adm.usuarioId });
    const m = await miCredencial(c.sesion);
    const viejo = tokenDe(m.titular.url!);

    esProblema(
      await api.post(`/legajos/${c.legajo.id}/credenciales`, {}, arq),
      403,
      'SIN_PERMISO',
    );
    const r = await api.post(`/legajos/${c.legajo.id}/credenciales`, {}, adm);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ persona: 'CONTRATISTA', estado: 'ACTIVA' });
    const nuevo = tokenDe(r.body.url);
    expect(nuevo).not.toBe(viejo);
    esProblema(await publica(viejo), 404, 'NO_ENCONTRADO');
    expect((await publica(nuevo)).status).toBe(200);
    expect(
      await ctx.prisma.credencial.findUniqueOrThrow({
        where: { id: m.titular.id },
      }),
    ).toMatchObject({ estado: 'REVOCADA', motivoRevocacion: 'Reemitida' });
    expect((await miCredencial(c.sesion)).titular.url).toBe(r.body.url);

    // La del ayudante, igual; y a una persona sin credencial se le emite la primera.
    const ra = await api.post(
      `/legajos/${c.legajo.id}/credenciales`,
      { ayudanteId: a.id },
      adm,
    );
    expect(ra.status, JSON.stringify(ra.body)).toBe(201);
    expect(ra.body).toMatchObject({ persona: 'AYUDANTE', estado: 'ACTIVA' });
    esProblema(
      await publica(tokenDe(m.ayudantes[0].url!)),
      404,
      'NO_ENCONTRADO',
    );
    const sinEmitir = await contratista();
    const primera = await api.post(
      `/legajos/${sinEmitir.legajo.id}/credenciales`,
      {},
      adm,
    );
    expect(primera.status, JSON.stringify(primera.body)).toBe(201);

    // Un ayudante de otro legajo: 404.
    esProblema(
      await api.post(
        `/legajos/${sinEmitir.legajo.id}/credenciales`,
        { ayudanteId: a.id },
        adm,
      ),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('el token no queda en texto plano en la base: solo su hash y una copia cifrada (CA-7.2, H12)', async () => {
    const c = await contratista();
    const m = await miCredencial(c.sesion);
    const token = tokenDe(m.titular.url!);
    const fila = await ctx.prisma.credencial.findUniqueOrThrow({
      where: { id: m.titular.id },
    });
    expect(fila.tokenHash).toBe(
      createHash('sha256').update(token).digest('hex'),
    );
    expect(fila.tokenCifrado).not.toContain(token);
    const [{ n }] = await ctx.prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM credenciales
      WHERE token_hash = ${token} OR token_cifrado LIKE ${`%${token}%`}`;
    expect(n).toBe(0);
    const [{ a }] = await ctx.prisma.$queryRaw<{ a: number }[]>`
      SELECT count(*)::int AS a FROM registro_auditoria
      WHERE detalle::text LIKE ${`%${token}%`}`;
    expect(a).toBe(0);
  });
});
