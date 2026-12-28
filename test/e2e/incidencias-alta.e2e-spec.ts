// Spec 015, T004 · RF-1: abrir una incidencia o un reclamo. Quién abre qué
// tipo (CA-1.1, CA-1.3), campos y fotos obligatorias sin EXIF (CA-1.2, regla
// 1), nace Abierta e idempotente (CA-1.4), el reclamo entra Media y la
// Arquitecta la ajusta (CA-1.5) y solo con la obra Pendiente de inicio, En
// curso o Suspendida (CA-1.6, regla 5).
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import {
  apiIncidencias,
  ENTIDAD_FOTO_RECLAMO,
  jpegConExif,
  TIPOS,
} from './apoyo/incidencias.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Abrir una incidencia (RF-1)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiIncidencias>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiIncidencias(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  describe('quién abre qué tipo (CA-1.1, CA-1.3)', () => {
    it('la Arquitecta abre los cuatro tipos: nace Abierta con el evento ABRIR, las fotos de apertura, auditoría y outbox (CA-1.4)', async () => {
      const o = await api.obraEnCurso();
      for (const tipo of TIPOS) {
        const r = await api.abrir(o.obra.id, {
          tipo,
          criticidad: 'BAJA',
          ...(tipo === 'BLOQUEO_TAREA' && { tareaId: o.tareaId }),
        });
        expect(r.status, `${tipo}: ${JSON.stringify(r.body)}`).toBe(201);
        expect(r.body).toMatchObject({
          tipo,
          criticidad: 'BAJA',
          estado: 'ABIERTA',
          visibleCliente: false,
          deCliente: false,
        });
        const id = r.body.id as string;
        const fila = await ctx.prisma.incidencia.findUniqueOrThrow({
          where: { id },
          include: { eventos: true, fotos: true },
        });
        expect(fila).toMatchObject({
          estado: 'ABIERTA',
          abiertaPor: arq.usuarioId,
          enGarantia: false,
          migrada: false,
        });
        expect(fila.eventos).toEqual([
          expect.objectContaining({ accion: 'ABRIR', de: null, a: 'ABIERTA' }),
        ]);
        expect(fila.fotos).toEqual([
          expect.objectContaining({
            momento: 'APERTURA',
            subidaPor: arq.usuarioId,
          }),
        ]);
        expect((await api.auditoria(id))[0]).toMatchObject({
          accion: 'INCIDENCIA_ABIERTA',
          entidad: 'incidencia',
          obraId: o.obra.id,
          usuarioId: arq.usuarioId,
          ip: expect.any(String),
        });
        expect(
          (await api.eventos('incidencias.abierta')).some(
            (e) => e.incidenciaId === id,
          ),
        ).toBe(true);
      }
    });

    it('el contratista abre bloqueo, problema técnico y seguridad sobre su tarea; un reclamo da 422 (CA-1.3)', async () => {
      const o = await api.obraEnCurso();
      for (const tipo of ['PROBLEMA_TECNICO', 'SEGURIDAD_VECINOS'] as const) {
        const r = await api.abrir(
          o.obra.id,
          { tipo, tareaId: o.tareaId },
          o.contratista,
        );
        expect(r.status, `${tipo}: ${JSON.stringify(r.body)}`).toBe(201);
        expect(r.body.estado).toBe('ABIERTA');
      }
      esProblema(
        await api.abrir(
          o.obra.id,
          { tipo: 'RECLAMO_CLIENTE', tareaId: o.tareaId },
          o.contratista,
        ),
        422,
        'TIPO_INCIDENCIA_NO_PERMITIDO',
      );
      // El bloqueo va último: deja la tarea Bloqueada (CA-4.1).
      const b = await api.abrir(
        o.obra.id,
        { tipo: 'BLOQUEO_TAREA', tareaId: o.tareaId },
        o.contratista,
      );
      expect(b.status, JSON.stringify(b.body)).toBe(201);
    });

    it('el contratista siempre manda su tarea: sin tarea 400; la de otro contratista 404 (H4)', async () => {
      const o = await api.obraEnCurso();
      const otra = await api.obraEnCurso();
      esProblema(
        await api.abrir(o.obra.id, { tipo: 'PROBLEMA_TECNICO' }, o.contratista),
        400,
        'VALIDACION',
      );
      // Tarea de otra obra y de otro contratista: no es suya (404).
      const fotoIds = await api.fotos(o.obra.id, o.contratista);
      esProblema(
        await api.abrir(
          o.obra.id,
          { tipo: 'PROBLEMA_TECNICO', tareaId: otra.tareaId, fotoIds },
          o.contratista,
        ),
        404,
        'NO_ENCONTRADO',
      );
    });

    it('el titular y el contacto Completo abren reclamos; el Solo lectura no (CA-1.1, H1)', async () => {
      const o = await api.obraEnCurso();
      const r = await api.reclamar(o.obra.id, o.cliente);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        tipo: 'RECLAMO_CLIENTE',
        estado: 'ABIERTA',
        propio: true,
      });
      const fila = await ctx.prisma.incidencia.findUniqueOrThrow({
        where: { id: r.body.id },
      });
      expect(fila).toMatchObject({
        tipo: 'RECLAMO_CLIENTE',
        criticidad: 'MEDIA',
        deCliente: true,
        abiertaPor: o.cliente.usuarioId,
      });

      const completo = await api.contacto(o.ficha.id, 'COMPLETO');
      const c = await api.reclamar(o.obra.id, completo.sesion);
      expect(c.status, JSON.stringify(c.body)).toBe(201);

      const lectura = await api.contacto(o.ficha.id, 'SOLO_LECTURA');
      const { res } = await api.subirFoto(o.obra.id, lectura.sesion, {
        entidad: ENTIDAD_FOTO_RECLAMO,
      });
      expect(res.status).toBe(403);
      esProblema(
        await api.reclamar(o.obra.id, lectura.sesion, {
          fotoIds: [randomUUID()],
        }),
        403,
        'SIN_PERMISO',
      );
    });

    it('Administración (H2), el Diseñador y Sis no abren: 403; el cliente tampoco entra por la ruta interna (regla 3)', async () => {
      const o = await api.obraEnCurso();
      const dis = await sesionComo(ctx, 'DISENADOR');
      const sis = await sesionComo(ctx, 'SISTEMA');
      for (const s of [adm, dis, sis, o.cliente])
        esProblema(
          await api.abrir(o.obra.id, { fotoIds: [randomUUID()] }, s),
          403,
          'SIN_PERMISO',
        );
      // Los reclamos son solo del cliente y sus contactos.
      for (const s of [arq, adm, o.contratista])
        expect(
          (await api.reclamar(o.obra.id, s, { fotoIds: [randomUUID()] }))
            .status,
        ).toBe(403);
    });

    it('el cliente no elige tipo ni criticidad: 400 (strictObject, CA-1.5)', async () => {
      const o = await api.obraEnCurso();
      const fotoIds = await api.fotos(
        o.obra.id,
        o.cliente,
        1,
        ENTIDAD_FOTO_RECLAMO,
      );
      for (const extra of [
        { tipo: 'PROBLEMA_TECNICO' },
        { criticidad: 'CRITICA' },
      ])
        esProblema(
          await api.reclamar(o.obra.id, o.cliente, { fotoIds }, extra),
          400,
          'VALIDACION',
        );
    });
  });

  describe('campos y fotos (CA-1.2, regla 1)', () => {
    it('descripción y criticidad válidas; el bloqueo exige tarea; las fotos van de 1 a 10', async () => {
      const o = await api.obraEnCurso();
      const fotoIds = await api.fotos(o.obra.id, arq);
      esProblema(
        await api.abrir(o.obra.id, {
          criticidad: 'URGENTE' as never,
          fotoIds,
        }),
        400,
        'VALIDACION',
      );
      esProblema(
        await api.abrir(o.obra.id, { descripcion: '', fotoIds }),
        400,
        'VALIDACION',
      );
      esProblema(
        await api.abrir(o.obra.id, { tipo: 'BLOQUEO_TAREA', fotoIds }),
        400,
        'VALIDACION',
      );
      esProblema(
        await api.abrir(o.obra.id, {
          fotoIds: Array.from({ length: 11 }, () => randomUUID()),
        }),
        400,
        'VALIDACION',
      );
      // Sin fotos: la regla 1 la aplica el servicio.
      esProblema(
        await api.abrir(o.obra.id, { fotoIds: [] }),
        422,
        'FOTO_REQUERIDA',
      );
      // Las fotos rechazadas siguen sin usar: el alta con ellas funciona.
      expect((await api.abrir(o.obra.id, { fotoIds })).status).toBe(201);
    });

    it('dos fotos se guardan recomprimidas sin EXIF en la carpeta del cliente y se descargan', async () => {
      const o = await api.obraEnCurso();
      const fotoIds = [
        await api.foto(o.obra.id, arq, { contenido: await jpegConExif() }),
        await api.foto(o.obra.id, arq, { contenido: await jpegConExif() }),
      ];
      const i = await api.incidencia(o.obra.id, { fotoIds });
      expect(i.fotos?.map((f) => f.id).sort()).toEqual([...fotoIds].sort());
      for (const fotoId of fotoIds) {
        const a = await ctx.prisma.archivo.findUniqueOrThrow({
          where: { id: fotoId },
        });
        expect(a.storageKey).toBeTruthy();
        const r = await api.fotoIncidencia(i.id, fotoId);
        expect(r.status).toBe(200);
        expect(r.headers['content-type']).toMatch(/^image\//);
        const meta = await sharp(r.body as Buffer).metadata();
        expect(meta.exif).toBeUndefined();
      }
    });

    it('una foto de otra obra, de otro usuario o ya usada: 422 ARCHIVO_INVALIDO', async () => {
      const o = await api.obraEnCurso();
      const otra = await api.obraEnCurso();
      esProblema(
        await api.abrir(o.obra.id, {
          fotoIds: await api.fotos(otra.obra.id, arq),
        }),
        422,
        'ARCHIVO_INVALIDO',
      );
      esProblema(
        await api.abrir(o.obra.id, {
          tipo: 'PROBLEMA_TECNICO',
          tareaId: o.tareaId,
          fotoIds: await api.fotos(o.obra.id, o.contratista),
        }),
        422,
        'ARCHIVO_INVALIDO',
      );
      const fotoIds = await api.fotos(o.obra.id, arq);
      await api.incidencia(o.obra.id, { fotoIds });
      esProblema(
        await api.abrir(o.obra.id, { fotoIds }),
        422,
        'ARCHIVO_INVALIDO',
      );
    });

    it('la Arquitecta vincula contactos externos del cliente o de la obra; de otro cliente: 422 (CA-1.2, H16)', async () => {
      const o = await api.obraEnCurso();
      const otra = await api.obraEnCurso();
      const delCliente = await ctx.prisma.contactoExterno.create({
        data: { nombre: 'Jorge Plomero', clienteId: o.ficha.id },
      });
      const deLaObra = await ctx.prisma.contactoExterno.create({
        data: { nombre: 'Vecino del 2B', obraId: o.obra.id, rol: 'Vecino' },
      });
      const ajeno = await ctx.prisma.contactoExterno.create({
        data: { nombre: 'Otro plomero', clienteId: otra.ficha.id },
      });
      esProblema(
        await api.abrir(o.obra.id, { contactoExternoIds: [ajeno.id] }),
        422,
        'VALIDACION',
      );
      const i = await api.incidencia(o.obra.id, {
        contactoExternoIds: [delCliente.id, deLaObra.id],
      });
      const d = await api.vista(i.id);
      expect(d.contactosExternos?.map((c) => c.id).sort()).toEqual(
        [delCliente.id, deLaObra.id].sort(),
      );
    });

    it('la tarea que elige la Arquitecta es de la obra y no está Planificada ni Cancelada: si no, 422 TAREA_INVALIDA (H4)', async () => {
      const o = await api.obraEnCurso();
      const otra = await api.obraEnCurso();
      esProblema(
        await api.abrir(o.obra.id, { tareaId: otra.tareaId }),
        422,
        'TAREA_INVALIDA',
      );
      for (const estado of ['PLANIFICADA', 'CANCELADA'] as const) {
        const x = await api.obraEnCurso();
        await ctx.prisma.tarea.update({
          where: { id: x.tareaId },
          data: { estado },
        });
        esProblema(
          await api.abrir(x.obra.id, { tareaId: x.tareaId }),
          422,
          'TAREA_INVALIDA',
        );
      }
      // Un problema técnico sobre la tarea en curso no la bloquea.
      const i = await api.incidencia(o.obra.id, { tareaId: o.tareaId });
      expect(i.tarea?.id).toBe(o.tareaId);
      expect((await api.tarea(o.tareaId)).estado).toBe('EN_CURSO');
    });
  });

  describe('idempotencia (CA-1.4)', () => {
    it('el reintento con el mismo id da 200 sin duplicar; otro cuerpo con el mismo id da 409', async () => {
      const o = await api.obraEnCurso();
      const fotoIds = await api.fotos(o.obra.id, arq);
      const cuerpo = api.cuerpo({ fotoIds });
      const r1 = await api.post(`/obras/${o.obra.id}/incidencias`, cuerpo, arq);
      expect(r1.status, JSON.stringify(r1.body)).toBe(201);
      const r2 = await api.post(`/obras/${o.obra.id}/incidencias`, cuerpo, arq);
      expect(r2.status, JSON.stringify(r2.body)).toBe(200);
      expect(r2.body.id).toBe(cuerpo.id);
      expect(
        await ctx.prisma.incidencia.count({ where: { id: cuerpo.id } }),
      ).toBe(1);
      expect(
        await ctx.prisma.fotoIncidencia.count({
          where: { incidenciaId: cuerpo.id },
        }),
      ).toBe(1);
      esProblema(
        await api.post(
          `/obras/${o.obra.id}/incidencias`,
          { ...cuerpo, descripcion: 'Otra cosa' },
          arq,
        ),
        409,
        'ID_EN_USO',
      );
    });
  });

  describe('criticidad inicial (CA-1.5)', () => {
    it('el reclamo entra Media; la Arquitecta lo pasa a Alta con evento EDITAR y auditoría con antes y después; el responsable no edita', async () => {
      const o = await api.obraEnCurso();
      const r = await api.reclamo(o.obra.id, o.cliente);
      const e = await api.editar(r.id, { criticidad: 'ALTA' });
      expect(e.status, JSON.stringify(e.body)).toBe(200);
      expect(e.body.criticidad).toBe('ALTA');
      const eventos = await ctx.prisma.eventoIncidencia.findMany({
        where: { incidenciaId: r.id, accion: 'EDITAR' },
      });
      expect(eventos).toHaveLength(1);
      expect(JSON.stringify(eventos[0].detalle)).toContain('MEDIA');
      expect(JSON.stringify(eventos[0].detalle)).toContain('ALTA');
      const audit = (await api.auditoria(r.id)).find(
        (a) => a.accion === 'INCIDENCIA_EDITADA',
      );
      expect(audit).toMatchObject({
        usuarioId: arq.usuarioId,
        obraId: o.obra.id,
        ip: expect.any(String),
      });
      expect(JSON.stringify(audit?.detalle)).toContain('MEDIA');
      expect(JSON.stringify(audit?.detalle)).toContain('ALTA');
      // Versión vieja: 409.
      esProblema(
        await api.editar(r.id, { criticidad: 'BAJA' }, arq, 0),
        409,
        'INCIDENCIA_MODIFICADA',
      );
      // El responsable no ajusta la criticidad.
      expect((await api.asignar(r.id, o.contratista.usuarioId)).status).toBe(
        200,
      );
      esProblema(
        await api.editar(r.id, { criticidad: 'BAJA' }, o.contratista),
        403,
        'SIN_PERMISO',
      );
    });

    it('la criticidad que pide el contratista se respeta', async () => {
      const o = await api.obraEnCurso();
      const i = await api.incidencia(
        o.obra.id,
        { criticidad: 'BAJA', tareaId: o.tareaId },
        o.contratista,
      );
      expect(
        (await ctx.prisma.incidencia.findUniqueOrThrow({ where: { id: i.id } }))
          .criticidad,
      ).toBe('BAJA');
    });
  });

  describe('estado de la obra (CA-1.6, regla 5)', () => {
    it.each(['PENDIENTE_DE_INICIO', 'SUSPENDIDA'] as const)(
      'con la obra %s se abre',
      async (estado) => {
        const o = await api.obraEnCurso();
        const fotoIds = await api.fotos(o.obra.id, arq);
        const fotosCli = await api.fotos(
          o.obra.id,
          o.cliente,
          1,
          ENTIDAD_FOTO_RECLAMO,
        );
        await api.forzarEstado(o.obra.id, estado);
        expect((await api.abrir(o.obra.id, { fotoIds })).status).toBe(201);
        expect(
          (await api.reclamar(o.obra.id, o.cliente, { fotoIds: fotosCli }))
            .status,
        ).toBe(201);
      },
    );

    it.each(['CANCELADA', 'FINALIZADA'] as const)(
      'con la obra %s: 409 en las dos rutas y en la subida tus del reclamo',
      async (estado) => {
        const o = await api.obraEnCurso();
        const fotoIds = await api.fotos(o.obra.id, arq);
        const fotosCli = await api.fotos(
          o.obra.id,
          o.cliente,
          1,
          ENTIDAD_FOTO_RECLAMO,
        );
        await api.forzarEstado(o.obra.id, estado);
        esProblema(
          await api.abrir(o.obra.id, { fotoIds }),
          409,
          'TRANSICION_INVALIDA',
        );
        esProblema(
          await api.reclamar(o.obra.id, o.cliente, { fotoIds: fotosCli }),
          409,
          'TRANSICION_INVALIDA',
        );
        // `incidencia-foto` admite la obra salvo Cerrada (plan §6.2 y H9: se
        // resuelve con foto en una obra cancelada); `reclamo-foto`, solo los
        // estados de apertura.
        expect(
          (
            await api.subirFoto(o.obra.id, o.cliente, {
              entidad: ENTIDAD_FOTO_RECLAMO,
            })
          ).res.status,
        ).toBe(409);
        expect(
          await ctx.prisma.incidencia.count({ where: { obraId: o.obra.id } }),
        ).toBe(0);
      },
    );
  });
});
