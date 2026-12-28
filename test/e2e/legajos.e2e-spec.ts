// Spec 010, T008: Administración completa el legajo (CA-1.1, CA-1.1b), el del
// diseñador sin documentos (CA-1.4) y el listado de pendientes (CA-1.6).
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearUsuario, telefonoUnico } from './apoyo/datos.js';
import {
  apiLegajos,
  ayudante,
  DATOS_LEGAJO,
  diaArgentina,
  gremioDePrueba,
  legajoCompleto,
} from './apoyo/legajos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

const CBU_INVALIDO = '2850590940090418135202';
const OTRO_CBU = '0110599540000001234563';

describe('Legajos (RF-1)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let arq: Sesion;
  let api: ReturnType<typeof apiLegajos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiLegajos(ctx);
  });
  afterAll(() => ctx?.cerrar());

  const contratistaVacio = async () => {
    const u = await crearUsuario(ctx, {
      perfil: 'CONTRATISTA',
      legajo: 'vacio',
    });
    return { usuario: u, legajo: await api.legajoDe(u.id) };
  };

  it('Administración completa todo: faltantes vacío, habilitado, teléfono en la cuenta y CBU confirmado (CA-1.1)', async () => {
    const { usuario, legajo } = await contratistaVacio();
    const inicial = await api.get(`/legajos/${legajo.id}`, adm);
    expect(inicial.status, JSON.stringify(inicial.body)).toBe(200);
    expect(inicial.body.faltantes).toEqual(
      expect.arrayContaining(['dni', 'foto', 'gremios', 'ART']),
    );
    expect(inicial.body.habilitado).toBe(false);

    const fotoId = await api.subirFoto(legajo.id, adm);
    for (const tipo of ['ART', 'SEGURO_RC', 'ANTECEDENTES'] as const) {
      const d = await api.cargarDocumento(legajo.id, adm, { tipo });
      expect(d.status, JSON.stringify(d.body)).toBe(201);
    }
    const gremio = await gremioDePrueba(ctx);
    const telefono = telefonoUnico();
    const r = await api.editar(
      legajo.id,
      {
        dni: DATOS_LEGAJO.dni,
        fechaNacimiento: DATOS_LEGAJO.fechaNacimiento,
        fotoId,
        nombreFantasia: 'Pinturas Pérez',
        telefono,
        cuit: DATOS_LEGAJO.cuit,
        condicionIva: 'MONOTRIBUTO',
        banco: 'Banco Nación',
        cbu: DATOS_LEGAJO.cbu,
        gremioIds: [gremio.id],
        zona: 'Zona norte',
        cantidadAyudantes: 2,
      },
      adm,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      id: legajo.id,
      dni: DATOS_LEGAJO.dni,
      fechaNacimiento: DATOS_LEGAJO.fechaNacimiento,
      tieneFoto: true,
      nombreFantasia: 'Pinturas Pérez',
      cuit: DATOS_LEGAJO.cuit,
      condicionIva: 'MONOTRIBUTO',
      banco: 'Banco Nación',
      cbu: DATOS_LEGAJO.cbu,
      alias: null,
      zona: 'Zona norte',
      cantidadAyudantes: 2,
      gremios: [{ id: gremio.id, nombre: gremio.nombre }],
      faltantes: [],
      habilitado: true,
      motivos: [],
      usuario: {
        id: usuario.id,
        nombre: usuario.nombre,
        apellido: usuario.apellido,
        email: usuario.email,
        telefono,
        perfil: 'CONTRATISTA',
        estado: 'ACTIVA',
      },
    });
    expect(r.body.documentos).toHaveLength(3);

    // El teléfono vive en la cuenta, con su historial (H1).
    const cuenta = await ctx.prisma.usuario.findUniqueOrThrow({
      where: { id: usuario.id },
    });
    expect(cuenta.telefono).toBe(telefono);
    const historial = await ctx.prisma.historialDatoUsuario.findMany({
      where: { usuarioId: usuario.id, campo: 'telefono' },
    });
    expect(historial).toEqual([
      expect.objectContaining({ despues: telefono, porId: adm.usuarioId }),
    ]);

    // El CBU que carga Administración queda como cambio CONFIRMADO (H10).
    const cambios = await ctx.prisma.cambioCbu.findMany({
      where: { legajoId: legajo.id },
    });
    expect(cambios).toEqual([
      expect.objectContaining({
        cbuAnterior: null,
        cbuNuevo: DATOS_LEGAJO.cbu,
        estado: 'CONFIRMADO',
        solicitadoPor: adm.usuarioId,
        resueltoPor: adm.usuarioId,
      }),
    ]);

    // Auditoría: nombres de campos y CBU enmascarado (regla 5).
    const auditoria = await ctx.prisma.registroAuditoria.findMany({
      where: { entidadId: legajo.id },
      orderBy: { fecha: 'asc' },
    });
    const editado = auditoria.find((a) => a.accion === 'LEGAJO_EDITADO');
    expect(editado?.detalle).toMatchObject({
      campos: expect.arrayContaining(['dni', 'cuit', 'telefono', 'cbu']),
    });
    const cbu = auditoria.find((a) => a.accion === 'CBU_EDITADO');
    expect(cbu?.detalle).toMatchObject({ cbuNuevo: '****5201' });
    const texto = JSON.stringify(auditoria.map((a) => a.detalle));
    for (const sensible of [
      DATOS_LEGAJO.cbu,
      DATOS_LEGAJO.dni,
      DATOS_LEGAJO.cuit,
    ])
      expect(texto).not.toContain(sensible);
  });

  it('con una versión vieja responde LEGAJO_MODIFICADO', async () => {
    const { legajo } = await contratistaVacio();
    const v = await api.versionLegajo(legajo.id);
    expect(
      (await api.patch(`/legajos/${legajo.id}`, { version: v, zona: 'A' }, adm))
        .status,
    ).toBe(200);
    esProblema(
      await api.patch(`/legajos/${legajo.id}`, { version: v, zona: 'B' }, adm),
      409,
      'LEGAJO_MODIFICADO',
    );
  });

  it('un CBU, alias o CUIT inválido da 400 con el motivo y sin repetir el valor (CA-1.1b)', async () => {
    const { legajo } = await contratistaVacio();
    const cbu = await api.editar(legajo.id, { cbu: CBU_INVALIDO }, adm);
    esProblema(cbu, 400, 'VALIDACION');
    expect(cbu.body.errores).toEqual([
      { campo: 'cbu', mensaje: 'los dígitos verificadores no coinciden' },
    ]);
    expect(JSON.stringify(cbu.body)).not.toContain(CBU_INVALIDO);

    const corto = await api.editar(legajo.id, { cbu: '123' }, adm);
    esProblema(corto, 400, 'VALIDACION');
    expect(corto.body.errores[0]).toEqual({
      campo: 'cbu',
      mensaje: 'tiene que tener 22 dígitos',
    });

    const alias = await api.editar(legajo.id, { alias: 'ab' }, adm);
    esProblema(alias, 400, 'VALIDACION');
    expect(alias.body.errores[0].campo).toBe('alias');
    expect(JSON.stringify(alias.body)).not.toContain('"ab"');

    const cuit = await api.editar(legajo.id, { cuit: '20123456780' }, adm);
    esProblema(cuit, 400, 'VALIDACION');
    expect(cuit.body.errores[0].campo).toBe('cuit');
    expect(JSON.stringify(cuit.body)).not.toContain('20123456780');

    const dni = await api.editar(legajo.id, { dni: '12' }, adm);
    esProblema(dni, 400, 'VALIDACION');

    // Nada cambió.
    const l = await ctx.prisma.legajo.findUniqueOrThrow({
      where: { id: legajo.id },
    });
    expect({ cbu: l.cbu, alias: l.aliasCbu, cuit: l.cuit }).toEqual({
      cbu: null,
      alias: null,
      cuit: null,
    });
  });

  it('cambiar el CBU deja el anterior en el registro de cambios; el alias también vale', async () => {
    const u = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const legajo = await api.legajoDe(u.id);
    const r = await api.editar(legajo.id, { cbu: OTRO_CBU }, adm);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const a = await api.editar(legajo.id, { alias: 'pintor.perez' }, adm);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body).toMatchObject({ cbu: OTRO_CBU, alias: 'pintor.perez' });
    const cambios = await ctx.prisma.cambioCbu.findMany({
      where: { legajoId: legajo.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(
      cambios.map((c) => [c.cbuAnterior, c.cbuNuevo, c.aliasNuevo, c.estado]),
    ).toEqual([
      [DATOS_LEGAJO.cbu, OTRO_CBU, null, 'CONFIRMADO'],
      [OTRO_CBU, OTRO_CBU, 'pintor.perez', 'CONFIRMADO'],
    ]);
    // Sin cuenta bancaria no se puede quedar.
    esProblema(
      await api.editar(legajo.id, { cbu: null, alias: null }, adm),
      400,
      'VALIDACION',
    );
  });

  it('una foto de otro legajo no vale (COMPROBANTE_INVALIDO)', async () => {
    const a = await contratistaVacio();
    const b = await contratistaVacio();
    const fotoDeB = await api.subirFoto(b.legajo.id, adm);
    esProblema(
      await api.editar(a.legajo.id, { fotoId: fotoDeB }, adm),
      422,
      'COMPROBANTE_INVALIDO',
    );
  });

  it('el diseñador completa identidad, fiscal y bancario, sin documentos ni gremios (CA-1.4)', async () => {
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const legajo = await api.legajoDe(u.id);
    const fotoId = await api.subirFoto(legajo.id, adm);
    const r = await api.editar(
      legajo.id,
      {
        dni: DATOS_LEGAJO.dni,
        fechaNacimiento: DATOS_LEGAJO.fechaNacimiento,
        fotoId,
        telefono: telefonoUnico(),
        cuit: DATOS_LEGAJO.cuit,
        condicionIva: 'RESPONSABLE_INSCRIPTO',
        banco: 'Banco Galicia',
        alias: 'disenadora.uno',
      },
      adm,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      faltantes: [],
      habilitado: null,
      motivos: [],
      usuario: { perfil: 'DISENADOR' },
    });
    const gremio = await gremioDePrueba(ctx);
    for (const cuerpo of [
      { gremioIds: [gremio.id] },
      { zona: 'Centro' },
      { cantidadAyudantes: 1 },
    ])
      esProblema(await api.editar(legajo.id, cuerpo, adm), 400, 'VALIDACION');
    esProblema(
      await api.cargarDocumento(legajo.id, adm, { tipo: 'ART' }),
      400,
      'VALIDACION',
    );

    // El diseñador lee su legajo (sin editarlo).
    const dis = await iniciarSesion(ctx, u.email);
    const propio = await api.get(`/legajos/${legajo.id}`, dis);
    expect(propio.status).toBe(200);
    expect(propio.body.dni).toBe(DATOS_LEGAJO.dni);
    esProblema(
      await api.editar(legajo.id, { banco: 'Otro' }, dis),
      403,
      'SIN_PERMISO',
    );
  });

  it('pendientes: incompleto, vencido, por vencer y ayudante; el completo y vigente no (CA-1.6)', async () => {
    const incompleto = await crearUsuario(ctx, {
      perfil: 'CONTRATISTA',
      legajo: 'vacio',
    });
    const vencido = await crearUsuario(ctx, {
      perfil: 'CONTRATISTA',
      legajo: 'ninguno',
    });
    await legajoCompleto(ctx, vencido.id, { vencimiento: diaArgentina(-1) });
    const porVencer = await crearUsuario(ctx, {
      perfil: 'CONTRATISTA',
      legajo: 'ninguno',
    });
    await legajoCompleto(ctx, porVencer.id, { vencimiento: diaArgentina(10) });
    const conAyudante = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const legajoAyudante = await api.legajoDe(conAyudante.id);
    const a = await ayudante(ctx, legajoAyudante.id, {
      cargadoPor: adm.usuarioId,
      art: diaArgentina(-3),
    });
    const completo = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });

    // Administración ve los pendientes por defecto.
    const r = await api.get('/legajos', adm);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const de = (usuarioId: string) =>
      r.body.find(
        (l: { usuario: { id: string } }) => l.usuario.id === usuarioId,
      );
    expect(de(incompleto.id)).toMatchObject({
      habilitado: false,
      motivos: ['LEGAJO_INCOMPLETO'],
      faltantes: expect.arrayContaining(['dni', 'ART']),
    });
    expect(de(vencido.id)).toMatchObject({
      habilitado: false,
      motivos: ['ART_VENCIDA', 'SEGURO_VENCIDO', 'ANTECEDENTES_VENCIDOS'],
      faltantes: [],
    });
    expect(de(vencido.id).documentos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tipo: 'ART',
          vencimiento: diaArgentina(-1),
          vencido: true,
          ayudante: null,
        }),
      ]),
    );
    expect(de(porVencer.id)).toMatchObject({ habilitado: true, motivos: [] });
    expect(de(porVencer.id).documentos).toHaveLength(3);
    expect(de(porVencer.id).documentos[0]).toMatchObject({ vencido: false });
    expect(de(conAyudante.id)).toMatchObject({ habilitado: true });
    expect(de(conAyudante.id).documentos).toEqual([
      expect.objectContaining({
        tipo: 'ART',
        vencido: true,
        ayudante: { id: a.id, nombre: a.nombre },
      }),
    ]);
    expect(de(completo.id)).toBeUndefined();
    // Las claves sensibles no van en el resumen.
    expect(JSON.stringify(r.body)).not.toContain(DATOS_LEGAJO.cbu);

    // Sin el filtro, aparece también el completo.
    const todos = await api.get('/legajos?pendientes=false', adm);
    expect(
      todos.body.some(
        (l: { usuario: { id: string } }) => l.usuario.id === completo.id,
      ),
    ).toBe(true);
  });

  it('filtra por perfil y busca por nombre o email; la Arquitecta ve todos por defecto', async () => {
    const email = `buscado-${randomUUID()}@prueba.com`;
    const u = await crearUsuario(ctx, { perfil: 'CONTRATISTA', email });
    const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const r = await api.get(`/legajos?q=${encodeURIComponent(email)}`, arq);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual([
      expect.objectContaining({
        usuario: expect.objectContaining({ id: u.id }),
        habilitado: true,
      }),
    ]);
    const disenadores = await api.get(
      '/legajos?perfil=DISENADOR&pendientes=false',
      adm,
    );
    const perfiles = new Set(
      disenadores.body.map(
        (l: { usuario: { perfil: string } }) => l.usuario.perfil,
      ),
    );
    expect([...perfiles]).toEqual(['DISENADOR']);
    expect(
      disenadores.body.some(
        (l: { usuario: { id: string } }) => l.usuario.id === dis.id,
      ),
    ).toBe(true);
  });

  it('el contratista ve su legajo y no el de otro (404); no lista ni edita (CA-1.7, regla 5)', async () => {
    const yo = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const otro = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const s = await iniciarSesion(ctx, yo.email);
    const mio = await api.legajoDe(yo.id);
    const ajeno = await api.legajoDe(otro.id);
    const r = await api.get(`/legajos/${mio.id}`, s);
    expect(r.status).toBe(200);
    expect(r.body.cbu).toBe(DATOS_LEGAJO.cbu);
    esProblema(await api.get(`/legajos/${ajeno.id}`, s), 404, 'NO_ENCONTRADO');
    esProblema(await api.get('/legajos', s), 403, 'SIN_PERMISO');
    esProblema(await api.editar(mio.id, { zona: 'X' }, s), 403, 'SIN_PERMISO');
    esProblema(
      await api.get(`/legajos/${randomUUID()}`, adm),
      404,
      'NO_ENCONTRADO',
    );
    for (const perfil of ['SISTEMA', 'CLIENTE'] as const) {
      const otroPerfil = await sesionComo(ctx, perfil);
      esProblema(await api.get('/legajos', otroPerfil), 403, 'SIN_PERMISO');
    }
  });

  it('la Arquitecta lee el legajo sin DNI, CUIT, CBU, alias ni fecha de nacimiento (CA-1.7)', async () => {
    const u = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const legajo = await api.legajoDe(u.id);
    await api.editar(legajo.id, { alias: 'alias.secreto' }, adm);
    const r = await api.get(`/legajos/${legajo.id}`, arq);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    for (const clave of ['dni', 'cuit', 'cbu', 'alias', 'fechaNacimiento'])
      expect(r.body).not.toHaveProperty(clave);
    expect(r.body).not.toHaveProperty('cambioCbuPendiente');
    expect(r.body).toHaveProperty('calificacion');
    expect(r.body.documentos[0]).not.toHaveProperty('archivo');
    const texto = JSON.stringify(r.body);
    for (const v of [DATOS_LEGAJO.dni, DATOS_LEGAJO.cuit, DATOS_LEGAJO.cbu])
      expect(texto).not.toContain(v);
    expect(texto).not.toContain('alias.secreto');
    // Administración no recibe la calificación (CA-5.2).
    const deAdm = await api.get(`/legajos/${legajo.id}`, adm);
    expect(deAdm.body).not.toHaveProperty('calificacion');
    // La Arquitecta no edita.
    esProblema(
      await api.editar(legajo.id, { zona: 'X' }, arq),
      403,
      'SIN_PERMISO',
    );
  });

  it('foto del legajo: Administración, Arquitecta y titular', async () => {
    const u = await crearUsuario(ctx, {
      perfil: 'CONTRATISTA',
      legajo: 'vacio',
    });
    const legajo = await api.legajoDe(u.id);
    esProblema(
      await api.get(`/legajos/${legajo.id}/foto`, adm),
      404,
      'NO_ENCONTRADO',
    );
    const fotoId = await api.subirFoto(legajo.id, adm);
    expect((await api.editar(legajo.id, { fotoId }, adm)).status).toBe(200);
    const titular = await iniciarSesion(ctx, u.email);
    for (const s of [adm, arq, titular]) {
      const f = await api.get(`/legajos/${legajo.id}/foto`, s);
      expect(f.status).toBe(200);
      expect(f.headers['content-type']).toContain('image/');
    }
    // Solo Administración sube la foto.
    const { res } = await api.subir(
      'legajo-foto',
      legajo.id,
      titular,
      await api.jpeg(),
      { nombre: 'f.jpg', tipo: 'image/jpeg' },
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('gremios: Administración y la Arquitecta leen id y nombre de los rubros; los demás 403 (N-041)', async () => {
    const gremio = await gremioDePrueba(ctx);
    const rubros = await ctx.prisma.rubro.findMany({
      orderBy: [{ orden: 'asc' }, { nombre: 'asc' }],
    });
    for (const s of [adm, arq]) {
      const r = await api.get('/legajos/gremios', s);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toEqual(
        rubros.map((x) => ({ id: x.id, nombre: x.nombre })),
      );
      expect(r.body).toContainEqual({ id: gremio.id, nombre: gremio.nombre });
    }
    // El catálogo sigue cerrado para Administración.
    esProblema(await api.get('/rubros', adm), 403, 'SIN_PERMISO');
    const contratista = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const disenador = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const otros = [
      await iniciarSesion(ctx, contratista.email),
      await iniciarSesion(ctx, disenador.email),
      await sesionComo(ctx, 'SISTEMA'),
      await sesionComo(ctx, 'CLIENTE'),
    ];
    for (const s of otros)
      esProblema(await api.get('/legajos/gremios', s), 403, 'SIN_PERMISO');
  });
});
