// Spec 015, T006 · RF-6 y Constitución II: visibilidad en el backend. Las
// incidencias son privadas (CA-6.1) salvo que la Arquitecta las haga visibles
// (CA-6.2); el cliente siempre ve los reclamos de su lado (CA-6.3, H10); el
// contratista ve las que abrió o tiene asignadas y Administración las
// asignadas (CA-6.4); el cliente ve solo tipo, descripción, fotos, estado,
// fechas y los comentarios visibles (CA-6.5, recorrido profundo de claves).
// Seis perfiles y los dos permisos de contacto; obra ajena 404; Administración
// descarga solo las fotos de sus asignadas (§11, H18).
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import {
  apiIncidencias,
  claves,
  type Incidencia,
  type ListaIncidencias,
  type ListaReclamos,
  PROHIBIDAS_CLIENTE,
  type Reclamo,
} from './apoyo/incidencias.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Visibilidad de incidencias y reclamos (RF-6)', () => {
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

  const sinProhibidas = (body: unknown) => {
    const k = claves(body);
    for (const p of PROHIBIDAS_CLIENTE)
      expect(k.has(p), `el cliente ve «${p}»`).toBe(false);
  };

  describe('cliente y contactos (CA-6.1 a CA-6.3)', () => {
    it('una incidencia interna no aparece en los reclamos y su detalle da 404 (CA-6.1)', async () => {
      const o = await api.obraEnCurso();
      const i = await api.incidencia(o.obra.id);
      expect(await api.idsReclamos(o.obra.id, o.cliente)).not.toContain(i.id);
      esProblema(await api.verReclamo(i.id, o.cliente), 404, 'NO_ENCONTRADO');
      expect(
        (await ctx.prisma.incidencia.findUniqueOrThrow({ where: { id: i.id } }))
          .visibleCliente,
      ).toBe(false);
    });

    it('marcada visible, el cliente la ve con la vista reducida; desmarcada, deja de verla (CA-6.2)', async () => {
      const o = await api.obraEnCurso();
      const i = await api.incidencia(o.obra.id);
      const e = await api.editar(i.id, { visibleCliente: true });
      expect(e.status, JSON.stringify(e.body)).toBe(200);
      expect(await api.idsReclamos(o.obra.id, o.cliente)).toContain(i.id);
      const r = await api.verReclamo(i.id, o.cliente);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({
        id: i.id,
        tipo: 'PROBLEMA_TECNICO',
        estado: 'ABIERTA',
        propio: false,
      });
      sinProhibidas(r.body);

      expect((await api.editar(i.id, { visibleCliente: false })).status).toBe(
        200,
      );
      expect(await api.idsReclamos(o.obra.id, o.cliente)).not.toContain(i.id);
      esProblema(await api.verReclamo(i.id, o.cliente), 404, 'NO_ENCONTRADO');
    });

    it('el titular ve el reclamo del contacto y viceversa; uno que cargó la Arquitecta no se ve hasta hacerlo visible (CA-6.3, H10)', async () => {
      const o = await api.obraEnCurso();
      const completo = await api.contacto(o.ficha.id, 'COMPLETO');
      const lectura = await api.contacto(o.ficha.id, 'SOLO_LECTURA');
      const delTitular = await api.reclamo(o.obra.id, o.cliente);
      const delContacto = await api.reclamo(o.obra.id, completo.sesion);
      const deLaArq = await api.incidencia(o.obra.id, {
        tipo: 'RECLAMO_CLIENTE',
      });
      for (const s of [o.cliente, completo.sesion, lectura.sesion]) {
        const ids = await api.idsReclamos(o.obra.id, s);
        expect(ids).toEqual(
          expect.arrayContaining([delTitular.id, delContacto.id]),
        );
        expect(ids).not.toContain(deLaArq.id);
      }
      expect(
        (await api.verReclamo(delContacto.id, o.cliente)).body.propio,
      ).toBe(true);
      esProblema(
        await api.verReclamo(deLaArq.id, o.cliente),
        404,
        'NO_ENCONTRADO',
      );
      expect(
        (await api.editar(deLaArq.id, { visibleCliente: true })).status,
      ).toBe(200);
      expect(await api.idsReclamos(o.obra.id, o.cliente)).toContain(deLaArq.id);
    });

    it('el contacto Completo puede abrir y el Solo lectura no (puedo.abrir); el cliente de otra obra: 404', async () => {
      const o = await api.obraEnCurso();
      const otra = await api.obraEnCurso();
      const completo = await api.contacto(o.ficha.id, 'COMPLETO');
      const lectura = await api.contacto(o.ficha.id, 'SOLO_LECTURA');
      const lista = async (s: Sesion) => {
        const r = await api.reclamos(o.obra.id, s);
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        return r.body as ListaReclamos;
      };
      expect((await lista(o.cliente)).puedo.abrir).toBe(true);
      expect((await lista(completo.sesion)).puedo.abrir).toBe(true);
      expect((await lista(lectura.sesion)).puedo.abrir).toBe(false);
      expect((await lista(o.cliente)).obra).toMatchObject({ id: o.obra.id });

      const r = await api.reclamo(o.obra.id, o.cliente);
      esProblema(
        await api.reclamos(o.obra.id, otra.cliente),
        404,
        'NO_ENCONTRADO',
      );
      esProblema(
        await api.verReclamo(r.id, otra.cliente),
        404,
        'NO_ENCONTRADO',
      );
    });
  });

  describe('vista reducida del cliente (CA-6.5)', () => {
    it('ve fotos de apertura y de resolución, estado, fechas y solo los comentarios visibles; nunca responsable, tarea, criticidad ni historial', async () => {
      const o = await api.obraEnCurso();
      const r = await api.reclamo(o.obra.id, o.cliente);
      expect(
        (
          await api.asignar(r.id, o.contratista.usuarioId, arq, {
            comentario: 'Interno: revisá la tarea de pintura',
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await api.resolver(r.id, o.contratista, {
            comentario: 'Interno: repasé con látex',
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await api.cerrar(r.id, arq, {
            comentario: 'Se repasó la pared',
            comentarioVisible: true,
          })
        ).status,
      ).toBe(200);

      for (const s of [
        o.cliente,
        (await api.contacto(o.ficha.id, 'SOLO_LECTURA')).sesion,
      ]) {
        const v = await api.verReclamo(r.id, s);
        expect(v.status, JSON.stringify(v.body)).toBe(200);
        const body = v.body as Reclamo;
        expect(body).toMatchObject({
          id: r.id,
          tipo: 'RECLAMO_CLIENTE',
          estado: 'CERRADA',
          propio: true,
          creadaEn: expect.any(String),
          resueltaEn: expect.any(String),
          cerradaEn: expect.any(String),
        });
        expect(body.fotos.map((f) => f.momento).sort()).toEqual([
          'APERTURA',
          'RESOLUCION',
        ]);
        expect(body.comentarios.map((c) => c.texto)).toEqual([
          'Se repasó la pared',
        ]);
        expect(JSON.stringify(body)).not.toContain('Interno');
        sinProhibidas(body);
        for (const f of body.fotos) {
          const d = await api.fotoReclamo(r.id, f.id, s);
          expect(d.status).toBe(200);
          expect(d.headers['content-type']).toMatch(/^image\//);
        }
      }
      // La lista tampoco filtra nada.
      const l = await api.reclamos(o.obra.id, o.cliente);
      sinProhibidas(l.body.reclamos);
      expect(JSON.stringify(l.body)).not.toContain(o.contratista.usuarioId);

      // Una foto de otra incidencia: 404 (la descarga parsea el cuerpo como
      // binario, así que se mira solo el status, como en las de Administración).
      const otra = await api.reclamo(o.obra.id, o.cliente);
      const ajena = (await api.verReclamo(otra.id, o.cliente)).body as Reclamo;
      expect(
        (await api.fotoReclamo(r.id, ajena.fotos[0].id, o.cliente)).status,
      ).toBe(404);
    });
  });

  describe('estudio y contratista (CA-6.4, §6.6)', () => {
    it('el contratista ve las que abrió y las asignadas, no otras de la misma obra; otro contratista: 404', async () => {
      const o = await api.obraEnCurso();
      const abierta = await api.incidencia(
        o.obra.id,
        { tareaId: o.tareaId },
        o.contratista,
      );
      const asignada = await api.enGestion(o.obra.id, o.contratista.usuarioId);
      const ajena = await api.enGestion(o.obra.id, adm.usuarioId);
      const interna = await api.incidencia(o.obra.id);

      expect((await api.idsLista(o.obra.id, o.contratista)).sort()).toEqual(
        [abierta.id, asignada.id].sort(),
      );
      for (const id of [abierta.id, asignada.id])
        expect((await api.detalle(id, o.contratista)).status).toBe(200);
      for (const id of [ajena.id, interna.id])
        esProblema(await api.detalle(id, o.contratista), 404, 'NO_ENCONTRADO');

      const otro = await sesionComo(ctx, 'CONTRATISTA');
      esProblema(await api.lista(o.obra.id, otro), 404, 'NO_ENCONTRADO');
      esProblema(await api.detalle(abierta.id, otro), 404, 'NO_ENCONTRADO');
    });

    it('Administración ve solo las asignadas y descarga solo sus fotos (§11, H18)', async () => {
      const o = await api.obraEnCurso();
      const suya = await api.enGestion(o.obra.id, adm.usuarioId);
      const otra = await api.incidencia(o.obra.id);
      expect(await api.idsLista(o.obra.id, adm)).toEqual([suya.id]);
      expect((await api.detalle(suya.id, adm)).status).toBe(200);
      esProblema(await api.detalle(otra.id, adm), 404, 'NO_ENCONTRADO');

      const fotoSuya = (await api.vista(suya.id)).fotos![0].id;
      const fotoOtra = (await api.vista(otra.id)).fotos![0].id;
      expect((await api.fotoIncidencia(suya.id, fotoSuya, adm)).status).toBe(
        200,
      );
      expect((await api.fotoIncidencia(otra.id, fotoOtra, adm)).status).toBe(
        404,
      );
      // Una foto de otra incidencia por la ruta de la suya: 404.
      expect((await api.fotoIncidencia(suya.id, fotoOtra, adm)).status).toBe(
        404,
      );
    });

    it('proyecciones: la Arquitecta ve todo; el responsable y el autor, sin visibilidad, adicional ni acciones de la Arquitecta', async () => {
      const o = await api.obraEnCurso();
      const contacto = await ctx.prisma.contactoExterno.create({
        data: { nombre: 'Vecino del 3A', obraId: o.obra.id },
      });
      const i = await api.incidencia(
        o.obra.id,
        { tareaId: o.tareaId },
        o.contratista,
      );
      expect(
        (await api.editar(i.id, { contactoExternoIds: [contacto.id] })).status,
      ).toBe(200);
      expect((await api.asignar(i.id, adm.usuarioId)).status).toBe(200);

      const a = await api.vista(i.id);
      for (const k of [
        'criticidad',
        'abiertaPor',
        'contactosExternos',
        'fotos',
        'historial',
        'visibleCliente',
        'migrada',
        'version',
        'puedo',
      ])
        expect(a, k).toHaveProperty(k);
      expect(a.puedo).toMatchObject({
        asignar: true,
        cerrar: false,
        editar: true,
        generarAdicional: true,
        resolver: false,
      });

      for (const [s, puedeResolver] of [
        [adm, true],
        [o.contratista, false],
      ] as const) {
        const v = (await api.vista(i.id, s)) as Incidencia;
        expect(v.contactosExternos?.map((c) => c.id)).toEqual([contacto.id]);
        expect(v.historial).toBeDefined();
        const k = claves(v);
        expect(k.has('visibleCliente')).toBe(false);
        expect(k.has('presupuestoAdicional')).toBe(false);
        expect(Object.keys(v.puedo ?? {})).toEqual(['resolver']);
        expect(v.puedo?.resolver).toBe(puedeResolver);
      }
    });

    it('la lista del estudio trae el resumen con la descripción recortada a 200 y la obra', async () => {
      const o = await api.obraEnCurso();
      const larga = 'Fisura en la viga del living '.repeat(20).trim();
      const i = await api.incidencia(o.obra.id, { descripcion: larga });
      const r = await api.lista(o.obra.id);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const body = r.body as ListaIncidencias;
      expect(body.obra).toMatchObject({ id: o.obra.id, estado: 'EN_CURSO' });
      const fila = body.incidencias.find((x) => x.id === i.id)!;
      expect(fila.descripcion.length).toBeLessThanOrEqual(200);
      expect(fila).toMatchObject({
        criticidad: 'MEDIA',
        estado: 'ABIERTA',
        obra: { id: o.obra.id },
      });
      expect(claves(fila).has('historial')).toBe(false);
      // Filtros.
      expect(await api.idsLista(o.obra.id, arq, '?estado=CERRADA')).toEqual([]);
      expect(await api.idsLista(o.obra.id, arq, '?criticidad=MEDIA')).toContain(
        i.id,
      );
    });
  });

  describe('el rol en la incidencia alcanza sin alcance de obra (T016 R1)', () => {
    it('un contratista con la tarea todavía Asignada, si es el responsable: ve el detalle y la bandeja, sube la foto y resuelve; no ve la obra ni otras', async () => {
      const o = await api.tareas.obraAsignada();
      expect((await api.tarea(o.tareaId)).estado).toBe('ASIGNADA');
      const i = await api.incidencia(o.obra.id);
      const otra = await api.incidencia(o.obra.id);
      expect((await api.asignar(i.id, o.contratista.usuarioId)).status).toBe(
        200,
      );

      const d = await api.detalle(i.id, o.contratista);
      expect(d.status, JSON.stringify(d.body)).toBe(200);
      expect((d.body as Incidencia).puedo?.resolver).toBe(true);
      expect(
        (await api.pendientes(o.obra.id, o.contratista)).incidencias.map(
          (x) => x.id,
        ),
      ).toEqual([i.id]);
      const b = await api.bandeja(`?obraId=${o.obra.id}`, o.contratista);
      expect(b.status, JSON.stringify(b.body)).toBe(200);
      expect(
        (b.body as { incidencias: Incidencia[] }).incidencias.map((x) => x.id),
      ).toEqual([i.id]);
      const fotoIds = await api.fotos(o.obra.id, o.contratista);
      const r = await api.resolver(i.id, o.contratista, { fotoIds });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect((r.body as Incidencia).estado).toBe('RESUELTA');
      const [f] = (await api.vista(i.id)).fotos!.filter(
        (x) => x.momento === 'RESOLUCION',
      );
      expect((await api.fotoIncidencia(i.id, f.id, o.contratista)).status).toBe(
        200,
      );

      // Nada más: ni la obra, ni su lista, ni otra incidencia.
      esProblema(
        await api.detalle(otra.id, o.contratista),
        404,
        'NO_ENCONTRADO',
      );
      esProblema(
        await api.lista(o.obra.id, o.contratista),
        404,
        'NO_ENCONTRADO',
      );
      esProblema(
        await api.get(`/obras/${o.obra.id}`, o.contratista),
        404,
        'NO_ENCONTRADO',
      );
      // Ya resuelta, no tiene asignadas En gestión: no sube más fotos.
      expect((await api.subirFoto(o.obra.id, o.contratista)).res.status).toBe(
        404,
      );
    });

    it('el autor de un bloqueo sigue viendo la incidencia si le reasignan la tarea; el nuevo contratista: 404', async () => {
      const o = await api.obraEnCurso();
      const i = await api.bloqueo(o.obra.id, o.tareaId, o.contratista);
      expect((await api.asignar(i.id, adm.usuarioId)).status).toBe(200);
      const nuevo = await sesionComo(ctx, 'CONTRATISTA');
      const re = await api.tareas.accion(o.tareaId, 'reasignar', arq, {
        contratistaId: nuevo.usuarioId,
        motivo: 'Cambio de contratista',
      });
      expect(re.status, JSON.stringify(re.body)).toBe(200);
      esProblema(
        await api.get(`/obras/${o.obra.id}`, o.contratista),
        404,
        'NO_ENCONTRADO',
      );
      const d = await api.detalle(i.id, o.contratista);
      expect(d.status, JSON.stringify(d.body)).toBe(200);
      expect((d.body as Incidencia).puedo?.resolver).toBe(false);
      const b = await api.bandeja(`?obraId=${o.obra.id}`, o.contratista);
      expect(
        (b.body as { incidencias: Incidencia[] }).incidencias.map((x) => x.id),
      ).toEqual([i.id]);
      esProblema(await api.detalle(i.id, nuevo), 404, 'NO_ENCONTRADO');
      // El autor sin asignadas no sube fotos a esa obra.
      expect((await api.subirFoto(o.obra.id, o.contratista)).res.status).toBe(
        404,
      );
    });
  });

  describe('perfiles sin acceso (regla 3, matriz)', () => {
    it('el Diseñador y Sis: 403 en los dos recursos; el cliente no entra a la ruta interna; el estudio no usa la de reclamos', async () => {
      const o = await api.obraEnCurso();
      const i = await api.incidencia(o.obra.id);
      const r = await api.reclamo(o.obra.id, o.cliente);
      const dis = await sesionComo(ctx, 'DISENADOR');
      const sis = await sesionComo(ctx, 'SISTEMA');
      const completo = (await api.contacto(o.ficha.id, 'COMPLETO')).sesion;
      for (const s of [dis, sis, o.cliente, completo]) {
        esProblema(await api.lista(o.obra.id, s), 403, 'SIN_PERMISO');
        esProblema(await api.detalle(i.id, s), 403, 'SIN_PERMISO');
        esProblema(
          await api.bandeja('?pendientes=true', s),
          403,
          'SIN_PERMISO',
        );
      }
      for (const s of [dis, sis, arq, adm, o.contratista]) {
        esProblema(await api.reclamos(o.obra.id, s), 403, 'SIN_PERMISO');
        esProblema(await api.verReclamo(r.id, s), 403, 'SIN_PERMISO');
      }
    });

    it('una obra o incidencia inexistente: 404', async () => {
      esProblema(await api.lista(randomUUID()), 404, 'NO_ENCONTRADO');
      esProblema(await api.detalle(randomUUID()), 404, 'NO_ENCONTRADO');
    });
  });
});
