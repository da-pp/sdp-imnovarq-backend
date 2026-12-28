// Spec 010, T009: documentación del legajo (CA-1.2) y ayudantes con su ART,
// sin cuenta propia (CA-2.1, CA-2.2), y su baja.
import { randomUUID } from 'node:crypto';
import { ArchivosService } from '../../src/modules/archivos/archivos.service.js';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { apiLegajos, diaArgentina } from './apoyo/legajos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Documentos y ayudantes del legajo (CA-1.2, RF-2)', () => {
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

  const contratista = async () => {
    const usuario = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const legajo = await api.legajoDe(usuario.id);
    return { usuario, legajo, sesion: await iniciarSesion(ctx, usuario.email) };
  };

  const altaAyudante = (legajoId: string, extra: object = {}) =>
    api.post(
      `/legajos/${legajoId}/ayudantes`,
      { id: randomUUID(), nombre: 'Juan Ayudante', dni: '30111222', ...extra },
      adm,
    );

  it('sube un documento por tus y lo registra; reemplazarlo deja el anterior (CA-1.2)', async () => {
    const c = await contratista();
    expect(
      await ctx.app
        .get(ArchivosService)
        .carpetaDe('legajo-documento', c.legajo.id),
    ).toBe(`legajo-${c.legajo.id}`);
    const anterior = await ctx.prisma.documentoLegajo.findFirstOrThrow({
      where: { legajoId: c.legajo.id, tipo: 'ART', actual: true },
    });
    const r = await api.cargarDocumento(c.legajo.id, adm, {
      tipo: 'ART',
      vencimiento: diaArgentina(200),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const art = r.body.documentos.find(
      (d: { tipo: string }) => d.tipo === 'ART',
    );
    expect(art).toMatchObject({
      tipo: 'ART',
      vencimiento: diaArgentina(200),
      vigente: true,
      archivo: { nombre: 'art.pdf', mime: 'application/pdf' },
    });
    expect(r.body.documentos).toHaveLength(3);

    // El anterior sigue en la base y se puede descargar (Constitución IV).
    const viejo = await ctx.prisma.documentoLegajo.findUniqueOrThrow({
      where: { id: anterior.id },
    });
    expect(viejo.actual).toBe(false);
    const actuales = await ctx.prisma.documentoLegajo.count({
      where: { legajoId: c.legajo.id, tipo: 'ART', actual: true },
    });
    expect(actuales).toBe(1);

    const nuevo = await api.get(
      `/legajos/${c.legajo.id}/documentos/${art.id}/archivo`,
      adm,
    );
    expect(nuevo.status).toBe(200);
    expect(nuevo.headers['content-type']).toContain('application/pdf');
    expect(
      (
        await api.get(
          `/legajos/${c.legajo.id}/documentos/${art.id}/archivo`,
          c.sesion,
        )
      ).status,
    ).toBe(200);
    // La Arquitecta ve tipo y vencimiento, pero no el archivo (H11).
    esProblema(
      await api.get(
        `/legajos/${c.legajo.id}/documentos/${art.id}/archivo`,
        arq,
      ),
      403,
      'SIN_PERMISO',
    );
    // Auditoría del documento.
    const audit = await ctx.prisma.registroAuditoria.findFirst({
      where: { accion: 'LEGAJO_DOCUMENTO_CARGADO', entidadId: c.legajo.id },
    });
    expect(audit?.detalle).toMatchObject({ tipo: 'ART' });
  });

  it('un archivo de otro legajo o ya usado no vale; con el mismo id es idempotente', async () => {
    const a = await contratista();
    const b = await contratista();
    const deB = await api.subirDocumento(b.legajo.id, adm);
    const cuerpo = {
      id: randomUUID(),
      tipo: 'SEGURO_RC',
      archivoId: deB,
      vencimiento: diaArgentina(30),
    };
    esProblema(
      await api.post(`/legajos/${a.legajo.id}/documentos`, cuerpo, adm),
      422,
      'COMPROBANTE_INVALIDO',
    );
    const propio = await api.subirDocumento(a.legajo.id, adm);
    const ok = { ...cuerpo, archivoId: propio };
    const r1 = await api.post(`/legajos/${a.legajo.id}/documentos`, ok, adm);
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    const r2 = await api.post(`/legajos/${a.legajo.id}/documentos`, ok, adm);
    expect(r2.status, JSON.stringify(r2.body)).toBe(200);
    // El mismo archivo con otro id: ya está usado.
    esProblema(
      await api.post(
        `/legajos/${a.legajo.id}/documentos`,
        { ...ok, id: randomUUID() },
        adm,
      ),
      422,
      'COMPROBANTE_INVALIDO',
    );
    // Solo Administración registra documentos.
    esProblema(
      await api.post(
        `/legajos/${a.legajo.id}/documentos`,
        { ...ok, id: randomUUID() },
        a.sesion,
      ),
      403,
      'SIN_PERMISO',
    );
  });

  it('ayudantes con su ART, sin cuenta propia (CA-2.1, CA-2.2)', async () => {
    const c = await contratista();
    const usuarios = await ctx.prisma.usuario.count();
    const fotoId = await api.subirFoto(c.legajo.id, adm);
    const r = await altaAyudante(c.legajo.id, { fotoId });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      nombre: 'Juan Ayudante',
      dni: '30111222',
      tieneFoto: true,
      activo: true,
      art: null,
      version: 0,
    });
    const aid = r.body.id;
    expect(await ctx.prisma.usuario.count()).toBe(usuarios);

    // ART propia del ayudante; otro tipo no corresponde (H7).
    const art = await api.cargarDocumento(c.legajo.id, adm, {
      tipo: 'ART',
      ayudanteId: aid,
      vencimiento: diaArgentina(60),
    });
    expect(art.status, JSON.stringify(art.body)).toBe(201);
    const enLegajo = art.body.ayudantes.find(
      (a: { id: string }) => a.id === aid,
    );
    expect(enLegajo.art).toMatchObject({
      vencimiento: diaArgentina(60),
      vigente: true,
    });
    // La ART del ayudante no reemplaza la del contratista.
    expect(
      art.body.documentos.find((d: { tipo: string }) => d.tipo === 'ART')
        .vencimiento,
    ).not.toBe(diaArgentina(60));
    esProblema(
      await api.cargarDocumento(c.legajo.id, adm, {
        tipo: 'SEGURO_RC',
        ayudanteId: aid,
      }),
      400,
      'VALIDACION',
    );

    // Foto del ayudante: Administración, Arquitecta y titular.
    for (const s of [adm, arq, c.sesion]) {
      const f = await api.get(
        `/legajos/${c.legajo.id}/ayudantes/${aid}/foto`,
        s,
      );
      expect(f.status).toBe(200);
    }

    // La Arquitecta no ve el DNI del ayudante (H11).
    const deArq = await api.get(`/legajos/${c.legajo.id}`, arq);
    const ayArq = deArq.body.ayudantes.find(
      (a: { id: string }) => a.id === aid,
    );
    expect(ayArq).toMatchObject({ nombre: 'Juan Ayudante' });
    expect(ayArq).not.toHaveProperty('dni');
    expect(JSON.stringify(deArq.body)).not.toContain('30111222');

    // Edición con versión.
    const e = await api.patch(
      `/legajos/${c.legajo.id}/ayudantes/${aid}`,
      { version: 0, nombre: 'Juan Pérez' },
      adm,
    );
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect(e.body).toMatchObject({ nombre: 'Juan Pérez', version: 1 });
    esProblema(
      await api.patch(
        `/legajos/${c.legajo.id}/ayudantes/${aid}`,
        { version: 0, nombre: 'Otro' },
        adm,
      ),
      409,
      'AYUDANTE_MODIFICADO',
    );
    esProblema(
      await api.patch(
        `/legajos/${c.legajo.id}/ayudantes/${aid}`,
        { version: 1, dni: '1' },
        adm,
      ),
      400,
      'VALIDACION',
    );
    // El alta con el mismo id y otro cuerpo (ya se editó): ID_EN_USO.
    const otra = await altaAyudante(c.legajo.id, { id: aid });
    expect([otra.status, otra.body.codigo]).toEqual([409, 'ID_EN_USO']);
    // Solo Administración da de alta.
    esProblema(
      await api.post(
        `/legajos/${c.legajo.id}/ayudantes`,
        { id: randomUUID(), nombre: 'X Y', dni: '30111223' },
        c.sesion,
      ),
      403,
      'SIN_PERMISO',
    );
    const audit = await ctx.prisma.registroAuditoria.findMany({
      where: { entidadId: aid },
    });
    expect(audit.map((a) => a.accion).sort()).toEqual([
      'AYUDANTE_ALTA',
      'AYUDANTE_EDITADO',
    ]);
    expect(JSON.stringify(audit.map((a) => a.detalle))).not.toContain(
      '30111222',
    );
  });

  it('el alta repetida con el mismo cuerpo devuelve el ayudante (200)', async () => {
    const c = await contratista();
    const cuerpo = {
      id: randomUUID(),
      nombre: 'Ana Ayudante',
      dni: '30999888',
    };
    const r1 = await api.post(`/legajos/${c.legajo.id}/ayudantes`, cuerpo, adm);
    expect(r1.status).toBe(201);
    const r2 = await api.post(`/legajos/${c.legajo.id}/ayudantes`, cuerpo, adm);
    expect(r2.status).toBe(200);
    expect(r2.body.id).toBe(cuerpo.id);
  });

  it('baja del ayudante: queda inactivo, no se edita y no se da de baja dos veces', async () => {
    const c = await contratista();
    const r = await altaAyudante(c.legajo.id);
    const aid = r.body.id;
    const b = await api.post(
      `/legajos/${c.legajo.id}/ayudantes/${aid}/baja`,
      { version: 0 },
      adm,
    );
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    expect(b.body).toMatchObject({ activo: false, version: 1 });
    expect(b.body.bajaEn).toEqual(expect.any(String));
    const fila = await ctx.prisma.ayudante.findUniqueOrThrow({
      where: { id: aid },
    });
    expect(fila.bajaPor).toBe(adm.usuarioId);
    esProblema(
      await api.post(
        `/legajos/${c.legajo.id}/ayudantes/${aid}/baja`,
        { version: 1 },
        adm,
      ),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.patch(
        `/legajos/${c.legajo.id}/ayudantes/${aid}`,
        { version: 1, nombre: 'Otro' },
        adm,
      ),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.cargarDocumento(c.legajo.id, adm, {
        tipo: 'ART',
        ayudanteId: aid,
      }),
      409,
      'TRANSICION_INVALIDA',
    );
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'AYUDANTE_BAJA', entidadId: aid },
      }),
    ).toBe(1);
    // Un ayudante de otro legajo no existe para este.
    const otro = await contratista();
    esProblema(
      await api.post(
        `/legajos/${otro.legajo.id}/ayudantes/${aid}/baja`,
        { version: 1 },
        adm,
      ),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('el legajo de un diseñador no tiene ayudantes (CA-1.4)', async () => {
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const legajo = await api.legajoDe(u.id);
    esProblema(await altaAyudante(legajo.id), 400, 'VALIDACION');
  });
});
