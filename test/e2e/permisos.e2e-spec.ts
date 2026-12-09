// T018 · RF-9: matriz de permisos editable por Sis.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { arquitecta, crearUsuario } from './apoyo/datos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { filasDePermisos } from '../../src/modules/permisos/matriz-base.js';
import { sembrar } from '../../src/semilla/sembrar.js';

const EDITABLE = {
  perfil: 'ADMINISTRACION',
  recurso: 'reportes',
  accion: 'EDITAR',
} as const;
const DURA = {
  perfil: 'CLIENTE',
  recurso: 'presupuesto-costos',
  accion: 'LEER',
} as const;

describe('Permisos editables (RF-9)', () => {
  let ctx: Contexto;
  let sis: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    await sembrar(ctx.prisma, {});
    sis = await sesionComo(ctx, 'SISTEMA');
  });

  afterEach(async () => {
    // Deja la matriz como la de base.
    for (const f of filasDePermisos().filter((x) => x.editable)) {
      await ctx.prisma.permiso.update({
        where: {
          perfil_recurso_accion: {
            perfil: f.perfil,
            recurso: f.recurso,
            accion: f.accion,
          },
        },
        data: { permitido: f.permitido },
      });
    }
  });

  afterAll(async () => {
    await ctx.cerrar();
  });

  const cambiar = (cambios: object[], sesion: Sesion = sis) =>
    ctx.http().put('/api/v1/permisos').set(sesion.auth).send(cambios);

  it('Sis ve la matriz completa, con las restricciones duras marcadas (CA-9.1, CA-9.2)', async () => {
    const res = await ctx
      .http()
      .get('/api/v1/permisos')
      .set(sis.auth)
      .expect(200);

    expect(res.body).toHaveLength(filasDePermisos().length);
    expect(res.body).toContainEqual(
      expect.objectContaining({ ...DURA, permitido: false, editable: false }),
    );
    expect(res.body).toContainEqual(
      expect.objectContaining({ ...EDITABLE, permitido: true, editable: true }),
    );
  });

  it('Sis modifica un permiso editable (CA-9.1)', async () => {
    const res = await cambiar([{ ...EDITABLE, permitido: false }]);
    expect(res.status).toBe(200);

    const fila = await ctx.prisma.permiso.findUniqueOrThrow({
      where: { perfil_recurso_accion: EDITABLE },
    });
    expect(fila.permitido).toBe(false);
  });

  it('una restricción dura no se puede cambiar y no aplica nada del lote (CA-9.2)', async () => {
    const res = await cambiar([
      { ...EDITABLE, permitido: false },
      { ...DURA, permitido: true },
    ]);

    esProblema(res, 409, 'PERMISO_NO_EDITABLE');
    expect(
      (
        await ctx.prisma.permiso.findUniqueOrThrow({
          where: { perfil_recurso_accion: EDITABLE },
        })
      ).permitido,
    ).toBe(true);
    expect(
      (
        await ctx.prisma.permiso.findUniqueOrThrow({
          where: { perfil_recurso_accion: DURA },
        })
      ).permitido,
    ).toBe(false);
  });

  // T040 (spec 003, H1): los costos y el catálogo no se abren a otro perfil.
  it('no se puede dar a Administración los costos ni el catálogo', async () => {
    for (const recurso of [
      'presupuesto-costos',
      'catalogo-trabajos-plantillas',
      // T049 (H17): editar el plan devuelve la vista con costos.
      'plan-cuotas',
    ])
      esProblema(
        await cambiar([
          {
            perfil: 'ADMINISTRACION',
            recurso,
            accion: 'EDITAR',
            permitido: true,
          },
        ]),
        409,
        'PERMISO_NO_EDITABLE',
      );
  });

  // T069 · N26: ningún otro perfil gestiona cuentas ni pide el modo soporte.
  it('no se puede dar a otro perfil la gestión de cuentas ni el modo soporte', async () => {
    esProblema(
      await cambiar([
        {
          perfil: 'ARQUITECTA',
          recurso: 'cuentas-usuario',
          accion: 'EDITAR',
          permitido: true,
        },
      ]),
      409,
      'PERMISO_NO_EDITABLE',
    );
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
    esProblema(
      await ctx
        .http()
        .post('/api/v1/soporte/solicitudes')
        .set(arq.auth)
        .send({ usuarioId: u.id, motivo: 'Ver su obra' }),
      403,
      'SIN_PERMISO',
    );
  });

  it('el cambio aplica de inmediato (CA-9.3)', async () => {
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    await ctx.http().get('/api/v1/usuarios').set(arq.auth).expect(200);

    await cambiar([
      {
        perfil: 'ARQUITECTA',
        recurso: 'cuentas-usuario',
        accion: 'LEER',
        permitido: false,
      },
    ]).expect(200);

    esProblema(
      await ctx.http().get('/api/v1/usuarios').set(arq.auth),
      403,
      'SIN_PERMISO',
    );
  });

  it('notifica de inmediato a la Arquitecta con quién, qué y antes → después (CA-9.3)', async () => {
    const arq = await arquitecta(ctx);
    const desfase = 5 * 60_000; // la fecha sale de RelojPort, no de new Date()
    ctx.dobles.reloj.avanzar(desfase);
    try {
      await cambiar([{ ...EDITABLE, permitido: false }]).expect(200);
    } finally {
      ctx.dobles.reloj.avanzar(-desfase);
    }

    const aviso = ctx.dobles.notificador.ultimo(arq.email, 'PERMISO_CAMBIADO');
    const autor = await ctx.prisma.usuario.findUniqueOrThrow({
      where: { id: sis.usuarioId },
    });
    expect(aviso.datos).toMatchObject({
      por: sis.usuarioId,
      porNombre: `${autor.nombre} ${autor.apellido}`,
      cambios: [{ ...EDITABLE, antes: true, despues: false }],
    });
    const fecha = new Date(String(aviso.datos.fecha)).getTime();
    expect(fecha).toBeGreaterThan(Date.now() + desfase - 60_000);
  });

  it('cada cambio queda en la auditoría', async () => {
    await cambiar([{ ...EDITABLE, permitido: false }]).expect(200);

    const registro = await ctx.prisma.registroAuditoria.findFirst({
      where: { accion: 'PERMISO_CAMBIADO', usuarioId: sis.usuarioId },
      orderBy: { fecha: 'desc' },
    });
    expect(registro?.detalle).toMatchObject({
      ...EDITABLE,
      antes: true,
      despues: false,
    });
  });

  it('un cambio que no modifica nada no notifica', async () => {
    const arq = await arquitecta(ctx);
    const antes = ctx.dobles.notificador.de(
      arq.email,
      'PERMISO_CAMBIADO',
    ).length;
    await cambiar([{ ...EDITABLE, permitido: true }]).expect(200);
    expect(
      ctx.dobles.notificador.de(arq.email, 'PERMISO_CAMBIADO'),
    ).toHaveLength(antes);
  });

  it('rechaza recursos o acciones desconocidos', async () => {
    esProblema(
      await cambiar([
        {
          perfil: 'CLIENTE',
          recurso: 'no-existe',
          accion: 'LEER',
          permitido: true,
        },
      ]),
      400,
      'VALIDACION',
    );
  });

  it('la Arquitecta ve la matriz pero no la edita', async () => {
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    await ctx.http().get('/api/v1/permisos').set(arq.auth).expect(200);
    esProblema(
      await cambiar([{ ...EDITABLE, permitido: false }], arq),
      403,
      'SIN_PERMISO',
    );
  });

  it.each(['ADMINISTRACION', 'DISENADOR', 'CLIENTE', 'CONTRATISTA'] as const)(
    '%s no ve la matriz',
    async (perfil) => {
      const s = await sesionComo(ctx, perfil);
      esProblema(
        await ctx.http().get('/api/v1/permisos').set(s.auth),
        403,
        'SIN_PERMISO',
      );
    },
  );
});
