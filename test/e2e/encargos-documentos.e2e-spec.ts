// Spec 014, T006: planos del encargo (RF-4, H11, H16, N-072, plan §6.2, §6.3
// y §6.8). El plano de referencia de cada partida se sube por tus en el
// presupuesto ENCARGO en Borrador (003 CA-7.1, D-026), se comparte entre
// versiones y se ve en el link público y en el portal. Los planos y
// especificaciones del encargo los sube la Arquitecta, son inmutables y se
// versionan por reemplazo (CA-4.1). El Diseñador de la obra los ve sin montos;
// el contratista que instala ve solo los planos de ese encargo (CA-4.2).
import sharp from 'sharp';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearClienteConCuenta } from './apoyo/datos.js';
import {
  apiEncargos,
  type Documento,
  jpegConExif,
  PARTIDAS,
} from './apoyo/encargos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Encargos: planos y especificaciones (RF-4)', () => {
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

  /** Plano JPEG con EXIF de la primera partida; exige 204 y devuelve el id. */
  async function planoJpeg(partidaId: string) {
    const { res, archivoId } = await api.subirPlanoPartida(partidaId, arq, {
      contenido: await jpegConExif(),
      nombre: 'plano-cocina.jpg',
      tipo: 'image/jpeg',
    });
    if (res.status !== 204)
      throw new Error(`plano de partida: ${res.status} ${res.text}`);
    return archivoId;
  }

  describe('plano de referencia de la partida (CA-4.1, N-072)', () => {
    it('en Borrador: se guarda sin EXIF, la vista lo muestra por partida, se descarga y queda auditado', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const p = await api.presupuestoEncargo(ficha.id);
      const partida = p.partidas[0];
      await planoJpeg(partida.id);
      const fila = await ctx.prisma.partida.findUniqueOrThrow({
        where: { id: partida.id },
      });
      expect(fila.planoKey).toEqual(expect.any(String));
      const v = await api.get(`/presupuestos/${p.id}`, arq);
      expect(
        v.body.partidas.find((x: { id: string }) => x.id === partida.id).plano,
      ).toEqual({ nombre: 'plano-cocina.jpg', mime: 'image/jpeg' });
      expect(
        v.body.partidas.find((x: { id: string }) => x.id === p.partidas[1].id)
          .plano,
      ).toBeNull();
      const d = await api.planoPartida(p.id, partida.id);
      expect(d.status).toBe(200);
      expect(d.headers['content-disposition']).toMatch(/^inline/);
      expect((await sharp(d.body as Buffer).metadata()).exif).toBeUndefined();
      expect((await api.auditoria(partida.id)).map((x) => x.accion)).toContain(
        'PARTIDA_PLANO_CARGADO',
      );
    });

    it('reemplazar y quitar en Borrador; Administración no sube (403) (plan §6.2, §6.3)', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const p = await api.presupuestoEncargo(ficha.id);
      const partida = p.partidas[0];
      await planoJpeg(partida.id);
      const { res } = await api.subirPlanoPartida(partida.id);
      expect(res.status, res.text).toBe(204);
      const v = await api.get(`/presupuestos/${p.id}`, arq);
      expect(
        v.body.partidas.find((x: { id: string }) => x.id === partida.id).plano,
      ).toEqual({ nombre: 'plano-partida.pdf', mime: 'application/pdf' });
      expect((await api.subirPlanoPartida(partida.id, adm)).res.status).toBe(
        403,
      );
      const q = await api.quitarPlanoPartida(p.id, partida.id);
      expect(q.status, JSON.stringify(q.body)).toBe(204);
      expect(
        (
          await ctx.prisma.partida.findUniqueOrThrow({
            where: { id: partida.id },
          })
        ).planoKey,
      ).toBeNull();
      expect((await api.auditoria(partida.id)).map((x) => x.accion)).toContain(
        'PARTIDA_PLANO_QUITADO',
      );
    });

    it('con el presupuesto enviado no se sube ni se quita (409); se ve en el link público y la versión nueva lo conserva (003 CA-7.1)', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const p = await api.presupuestoEncargo(ficha.id);
      const partida = p.partidas[0];
      await planoJpeg(partida.id);
      const { token } = await api.cobros.enviar(p.id);
      expect((await api.subirPlanoPartida(partida.id)).res.status).toBe(409);
      esProblema(
        await api.quitarPlanoPartida(p.id, partida.id),
        409,
        'PRESUPUESTO_NO_EDITABLE',
      );
      const pub = await api.planoPublico(token, partida.id);
      expect(pub.status).toBe(200);
      expect(pub.headers['content-type']).toMatch(/^image\/jpeg/);
      const ver = await api.cobros.publico.ver(token);
      expect(
        ver.body.partidas.find(
          (x: { titulo: string }) => x.titulo === partida.titulo,
        ).plano,
      ).toEqual({ nombre: 'plano-cocina.jpg', mime: 'image/jpeg' });

      const nueva = await api.post(
        `/presupuestos/${p.id}/nueva-version`,
        {},
        arq,
      );
      expect(nueva.status, JSON.stringify(nueva.body)).toBe(201);
      const v2 = await api.get(`/presupuestos/${nueva.body.id}`, arq);
      expect(
        v2.body.partidas.find(
          (x: { titulo: string }) => x.titulo === partida.titulo,
        ).plano,
      ).toEqual({ nombre: 'plano-cocina.jpg', mime: 'image/jpeg' });
    });

    it('el plano de una partida aceptada se ve en el portal y se descarga desde el encargo (CA-4.1)', async () => {
      let planoId = '';
      const e = await api.encargoPrincipal({
        antesDeEnviar: async (p) => {
          planoId = await planoJpeg(p.partidas[0].id);
        },
      });
      const v = await api.vista(e.encargo.id, e.cliente);
      expect(
        v.partidas.find((x) => x.titulo === PARTIDAS[0].titulo)?.plano,
      ).toMatchObject({ nombre: 'plano-cocina.jpg', mime: 'image/jpeg' });
      const d = await api.archivo(e.encargo.id, planoId, e.cliente);
      expect(d.status).toBe(200);
      expect((await sharp(d.body as Buffer).metadata()).exif).toBeUndefined();
    });
  });

  describe('documentos del encargo (CA-4.1, H11)', () => {
    it('la Arquitecta sube un plano y una especificación: 201, idempotente, auditado; el reemplazo marca el anterior sin borrarlo', async () => {
      const e = await api.encargoPrincipal();
      const archivoId = await api.archivoDocumento(e.encargo.id);
      const cuerpo = {
        id: crypto.randomUUID(),
        tipo: 'PLANO' as const,
        titulo: 'Plano de cocina',
        archivoId,
      };
      const r = await api.crearDocumento(e.encargo.id, cuerpo);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        id: cuerpo.id,
        tipo: 'PLANO',
        titulo: 'Plano de cocina',
        archivo: { nombre: 'plano-cocina.pdf', mime: 'application/pdf' },
        subidoEn: expect.any(String),
        reemplazado: false,
      });
      expect((await api.crearDocumento(e.encargo.id, cuerpo)).status).toBe(200);
      esProblema(
        await api.crearDocumento(e.encargo.id, { ...cuerpo, titulo: 'Otro' }),
        409,
        'ID_EN_USO',
      );
      expect((await api.auditoria(cuerpo.id))[0]).toMatchObject({
        accion: 'ENCARGO_DOCUMENTO_SUBIDO',
        usuarioId: arq.usuarioId,
        obraId: e.obra.id,
      });

      const espec = await api.documento(e.encargo.id, {
        tipo: 'ESPECIFICACION',
        titulo: 'Herrajes y terminaciones',
      });
      const nuevo = await api.documento(e.encargo.id, {
        titulo: 'Plano de cocina v2',
        reemplazaId: cuerpo.id,
      });
      expect(nuevo).toMatchObject({
        reemplazaId: cuerpo.id,
        reemplazado: false,
      });
      const v = await api.vista(e.encargo.id);
      const porId = new Map(v.documentos.map((d) => [d.id, d]));
      expect(porId.get(cuerpo.id)).toMatchObject({ reemplazado: true });
      expect(porId.get(nuevo.id)).toMatchObject({ reemplazado: false });
      expect(porId.get(espec.id)).toMatchObject({ tipo: 'ESPECIFICACION' });
      // Inmutable: el archivo reemplazado sigue descargándose.
      expect((await api.archivo(e.encargo.id, archivoId, arq)).status).toBe(
        200,
      );
    });

    it('solo la Arquitecta sube; archivo de otro encargo o ya usado 422; con la obra Cancelada 409 (H7, H11)', async () => {
      const e = await api.encargoPrincipal();
      expect((await api.subirDocumento(e.encargo.id, adm)).res.status).toBe(
        403,
      );
      const propio = await api.archivoDocumento(e.encargo.id);
      expect(
        (await api.crearDocumento(e.encargo.id, { archivoId: propio }, adm))
          .status,
      ).toBe(403);
      const otro = await api.encargoPrincipal();
      const ajeno = await api.archivoDocumento(otro.encargo.id);
      esProblema(
        await api.crearDocumento(e.encargo.id, { archivoId: ajeno }),
        422,
        'ARCHIVO_INVALIDO',
      );
      expect(
        (await api.crearDocumento(e.encargo.id, { archivoId: propio })).status,
      ).toBe(201);
      esProblema(
        await api.crearDocumento(e.encargo.id, { archivoId: propio }),
        422,
        'ARCHIVO_INVALIDO',
      );
      const pendiente = await api.archivoDocumento(e.encargo.id);
      await api.forzarEstado(e.obra.id, 'CANCELADA');
      esProblema(
        await api.crearDocumento(e.encargo.id, { archivoId: pendiente }),
        409,
        'TRANSICION_INVALIDA',
      );
    });

    it('el cliente y el Diseñador de la obra ven y descargan los documentos; un Diseñador ajeno 404; un archivo que no es del encargo 404 (CA-4.2)', async () => {
      const e = await api.encargoPrincipal();
      const doc = await api.documento(e.encargo.id);
      const archivoId = (
        await ctx.prisma.documentoEncargo.findUniqueOrThrow({
          where: { id: doc.id },
        })
      ).archivoId;
      const dis = await sesionComo(ctx, 'DISENADOR');
      await ctx.prisma.obra.update({
        where: { id: e.obra.id },
        data: { disenadorId: dis.usuarioId, tieneDiseno: true },
      });
      for (const s of [e.cliente, dis]) {
        const v = await api.vista(e.encargo.id, s);
        expect(v.documentos.map((d: Documento) => d.id)).toEqual([doc.id]);
        expect((await api.archivo(e.encargo.id, archivoId, s)).status).toBe(
          200,
        );
      }
      const ajeno = await sesionComo(ctx, 'DISENADOR');
      expect((await api.detalle(e.encargo.id, ajeno)).status).toBe(404);
      expect((await api.archivo(e.encargo.id, archivoId, ajeno)).status).toBe(
        404,
      );
      const otro = await api.encargoPrincipal();
      const deOtro = await api.documento(otro.encargo.id);
      const archivoOtro = (
        await ctx.prisma.documentoEncargo.findUniqueOrThrow({
          where: { id: deOtro.id },
        })
      ).archivoId;
      expect((await api.archivo(e.encargo.id, archivoOtro, arq)).status).toBe(
        404,
      );
    });
  });

  describe('planos para el contratista que instala (CA-4.2, H16)', () => {
    it('ve solo los planos (documentos PLANO y planos de partida) de su tarea de instalación, no las especificaciones; otro contratista 404; el detalle del encargo 403', async () => {
      let planoPartidaId = '';
      const e = await api.encargoPrincipal({
        antesDeEnviar: async (p) => {
          planoPartidaId = await planoJpeg(p.partidas[0].id);
        },
      });
      const plano = await api.documento(e.encargo.id, { titulo: 'Despiece' });
      await api.documento(e.encargo.id, {
        tipo: 'ESPECIFICACION',
        titulo: 'Herrajes',
      });
      const espec = await ctx.prisma.documentoEncargo.findFirstOrThrow({
        where: { encargoId: e.encargo.id, tipo: 'ESPECIFICACION' },
      });
      const { tarea } = await api.conCronograma(e.obra.id);
      const tareaId = tarea(PARTIDAS[0].titulo).id;
      const contratista = await api.asignar(e.obra.id, tareaId);

      const r = await api.planosTarea(tareaId, contratista);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toEqual([
        {
          encargoId: e.encargo.id,
          titulo: e.encargo.titulo,
          planos: expect.arrayContaining([
            expect.objectContaining({
              titulo: 'Despiece',
              origen: 'DOCUMENTO',
            }),
            expect.objectContaining({
              archivoId: planoPartidaId,
              origen: 'PARTIDA',
            }),
          ]),
        },
      ]);
      expect(r.body[0].planos).toHaveLength(2);
      expect(JSON.stringify(r.body)).not.toContain('Herrajes');
      expect(JSON.stringify(r.body)).not.toMatch(/precio|costo|monto/);
      const planoArchivo = (
        await ctx.prisma.documentoEncargo.findUniqueOrThrow({
          where: { id: plano.id },
        })
      ).archivoId;
      expect(
        (await api.planoTarea(tareaId, planoArchivo, contratista)).status,
      ).toBe(200);
      expect(
        (await api.planoTarea(tareaId, planoPartidaId, contratista)).status,
      ).toBe(200);
      expect(
        (await api.planoTarea(tareaId, espec.archivoId, contratista)).status,
      ).toBe(404);

      const otro = await sesionComo(ctx, 'CONTRATISTA');
      expect((await api.planosTarea(tareaId, otro)).status).toBe(404);
      expect((await api.planoTarea(tareaId, planoArchivo, otro)).status).toBe(
        404,
      );
      expect((await api.detalle(e.encargo.id, contratista)).status).toBe(403);
      expect((await api.lista(e.obra.id, contratista)).status).toBe(403);
    });

    it('una tarea asignada que no es instalación de ningún encargo no trae planos (404)', async () => {
      const e = await api.encargoAdicional();
      const { gantt } = await api.conCronograma(e.obra.id);
      const tareaId = gantt.tareas[0].id;
      const contratista = await api.asignar(e.obra.id, tareaId);
      await api.documento(e.encargo.id);
      expect((await api.planosTarea(tareaId, contratista)).status).toBe(404);
      // Al vincularla, aparecen.
      expect((await api.vincular(e.encargo.id, [tareaId])).status).toBe(200);
      const r = await api.planosTarea(tareaId, contratista);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body[0].planos).toHaveLength(1);
    });
  });
});
