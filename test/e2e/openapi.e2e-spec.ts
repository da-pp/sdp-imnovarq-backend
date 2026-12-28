import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { configurarApp } from '../../src/configurar-app.js';

describe('OpenAPI (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configurarApp(modulo.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('publica el contrato en /api/openapi.json con las rutas de la API', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/openapi.json')
      .expect(200);
    expect(res.body.openapi).toMatch(/^3\./);
    expect(res.body.info.title).toBe('API Innovarq');
    // Rutas relativas al servidor /api/v1, como en docs/plan-tecnico/api.md;
    // el cliente de la web usa /api/v1 como base.
    expect(res.body.servers).toEqual([{ url: '/api/v1' }]);
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining([
        '/salud',
        '/auth/login',
        '/usuarios',
        '/yo',
        '/permisos',
        '/auditoria',
        '/soporte/solicitudes',
      ]),
    );
    expect(res.body.components.securitySchemes.bearer).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
  });

  it('documenta el formato de error Problema con el catálogo de códigos', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/openapi.json')
      .expect(200);
    const problema = res.body.components.schemas.Problema;
    expect(problema.required).toEqual(
      expect.arrayContaining(['type', 'title', 'status', 'codigo']),
    );
    // Enum con nombre: la web lo recibe como tipo CodigoError.
    expect(JSON.stringify(problema.properties.codigo)).toContain(
      '#/components/schemas/CodigoError',
    );
    expect(res.body.components.schemas.CodigoError.enum).toEqual(
      expect.arrayContaining(['VALIDACION', 'NO_AUTENTICADO', 'ERROR_INTERNO']),
    );
  });

  describe('respuestas y errores de cada ruta (T038)', () => {
    type Respuesta = {
      description: string;
      content?: Record<string, { schema: { $ref?: string; format?: string } }>;
    };
    type Op = {
      security?: unknown[];
      requestBody?: {
        content: Record<string, { schema: Record<string, unknown> }>;
      };
      description?: string;
      responses: Record<string, Respuesta>;
      'x-codigos-error': string[];
    };
    let doc: {
      paths: Record<string, Record<string, Op>>;
      components: { schemas: Record<string, unknown> };
    };
    const op = (ruta: string, metodo: string) => doc.paths[ruta][metodo];
    const codigos = (ruta: string, metodo: string, status: number) =>
      op(ruta, metodo).responses[status]?.description ?? '';

    beforeAll(async () => {
      doc = (await request(app.getHttpServer()).get('/api/openapi.json')).body;
    });

    it('cada respuesta exitosa con cuerpo apunta a un esquema publicado', () => {
      const faltantes: string[] = [];
      for (const [ruta, metodos] of Object.entries(doc.paths)) {
        for (const [metodo, o] of Object.entries(metodos)) {
          const exitos = Object.entries(o.responses).filter(
            ([c]) => Number(c) >= 200 && Number(c) < 300,
          );
          if (exitos.length === 0) faltantes.push(`${metodo} ${ruta}: sin 2xx`);
          for (const [c, r] of exitos) {
            if (c === '204' || c === '202') continue;
            // Descargas (spec 002, PDF de la 003): el cuerpo es el archivo, con su propio tipo.
            if (
              Object.values(r.content ?? {}).some(
                (x) => x.schema?.format === 'binary',
              )
            )
              continue;
            const ref = r.content?.['application/json']?.schema.$ref;
            const nombre = ref?.split('/').pop();
            if (!nombre || !doc.components.schemas[nombre])
              faltantes.push(`${metodo} ${ruta} ${c}`);
          }
        }
      }
      expect(faltantes).toEqual([]);
    });

    it('cada ruta documenta sus errores como Problema, con la lista de códigos', () => {
      for (const metodos of Object.values(doc.paths)) {
        for (const o of Object.values(metodos)) {
          expect(o['x-codigos-error']).toContain('ERROR_INTERNO');
          const errores = Object.entries(o.responses).filter(
            ([c]) => Number(c) >= 400,
          );
          for (const [, r] of errores) {
            expect(r.content?.['application/problem+json']?.schema.$ref).toBe(
              '#/components/schemas/Problema',
            );
          }
        }
      }
    });

    it('marca las rutas que piden sesión y el permiso que exigen', () => {
      expect(op('/yo', 'get').security).toEqual([{ bearer: [] }]);
      expect(codigos('/yo', 'get', 401)).toContain('NO_AUTENTICADO');
      expect(op('/auth/login', 'post').security).toBeUndefined();

      expect(codigos('/usuarios', 'get', 403)).toContain('SIN_PERMISO');
      expect(op('/usuarios', 'get').description).toContain('cuentas-usuario');
      // Con un token de soporte no se escribe (CA-11.3).
      expect(codigos('/yo', 'patch', 403)).toContain('SOPORTE_SOLO_LECTURA');
      expect(codigos('/salud', 'get', 429)).toBe('');
      expect(codigos('/yo', 'get', 429)).toContain('DEMASIADOS_INTENTOS');
    });

    it('lista los errores de negocio de cada ruta', () => {
      const login = codigos('/auth/login', 'post', 401);
      expect(login).toContain('CREDENCIALES_INVALIDAS');
      expect(login).toContain('DOSFA_REQUERIDO');
      expect(codigos('/auth/login', 'post', 423)).toContain('CUENTA_BLOQUEADA');
      expect(codigos('/auth/login', 'post', 400)).toContain('VALIDACION');
      expect(codigos('/usuarios/{id}/baja', 'post', 409)).toContain(
        'CONTRATISTA_CON_TAREAS',
      );
      expect(codigos('/permisos', 'put', 409)).toContain('PERMISO_NO_EDITABLE');
    });

    it('publica con nombre los esquemas de respuesta de la spec 001', () => {
      expect(Object.keys(doc.components.schemas)).toEqual(
        expect.arrayContaining([
          'Sesion',
          'Usuario',
          'PaginaUsuarios',
          'FilaPermiso',
          'PaginaAuditoria',
          'SolicitudSoporte',
        ]),
      );
      // El login con Google responde 201 cuando crea la cuenta del cliente.
      expect(op('/auth/google', 'post').responses['201']).toBeDefined();
    });

    it('documenta las rutas del cronograma de la spec 006 (T029)', () => {
      const rutas = Object.entries(doc.paths).filter(
        ([p]) =>
          p.includes('/cronograma') ||
          p.startsWith('/feriados') ||
          p === '/mi-agenda',
      );
      expect(rutas.length).toBeGreaterThanOrEqual(11);
      for (const [p, ops] of rutas)
        for (const [m, o] of Object.entries(
          ops as Record<
            string,
            { summary?: string; tags?: string[]; responses?: object }
          >,
        )) {
          expect(o.summary, `${m} ${p}`).toBeTruthy();
          expect(o.tags, `${m} ${p}`).toContain('cronograma');
          expect(Object.keys(o.responses ?? {}), `${m} ${p}`).toContain('403');
        }
      expect(Object.keys(doc.components.schemas)).toEqual(
        expect.arrayContaining([
          'Cronograma',
          'LineasBase',
          'Feriados',
          'HitosDeCobro',
          'LineaDeTiempo',
          'SemanaObras',
          'AgendaContratista',
        ]),
      );
      const ruta = '/obras/{id}/cronograma/cambios';
      for (const c of ['CRONOGRAMA_MODIFICADO', 'CONFLICTO_CONTRATISTA'])
        expect(codigos(ruta, 'post', 409)).toContain(c);
      for (const c of [
        'DEPENDENCIA_CIRCULAR',
        'TAREA_SIN_TURNOS',
        'CUOTA_NO_VINCULABLE',
      ])
        expect(codigos(ruta, 'post', 422)).toContain(c);
    });

    it('documenta las rutas del diseño de la spec 008 (T018)', () => {
      const diseno = Object.entries(doc.paths).filter(([p]) =>
        p.includes('/diseno'),
      );
      expect(diseno.length).toBeGreaterThanOrEqual(14);
      for (const [p, ops] of diseno)
        for (const [m, o] of Object.entries(
          ops as Record<string, { summary?: string; tags?: string[] }>,
        )) {
          expect(o.summary, `${m} ${p}`).toBeTruthy();
          expect(o.tags, `${m} ${p}`).toContain('diseno');
        }
      expect(Object.keys(doc.components.schemas)).toEqual(
        expect.arrayContaining([
          'ResumenDiseno',
          'VersionDiseno',
          'DetalleVersionDiseno',
          'MarcadorDiseno',
          'AmbienteDiseno',
        ]),
      );
      const liberar = codigos('/diseno/versiones/{vid}/liberar', 'post', 409);
      expect(liberar).toContain('CHECKLIST_INCOMPLETO');
      expect(liberar).toContain('DISENO_MODIFICADO');
      expect(
        codigos('/diseno/versiones/{vid}/publicar', 'post', 422),
      ).toContain('VERSION_SIN_ARCHIVOS');
    });

    it('documenta las rutas de obras de la spec 005 (T028)', () => {
      const obras = Object.entries(doc.paths).filter(
        // Las del cronograma son de la 006; tareas y galería, de la 007; el
        // diseño, de la 008; materiales, compras y entregas, de la 009; la
        // caja chica, de la 011; la cuenta del cliente, de la 012;
        // selecciones, visitas de compras y lista de compras, de la 013;
        // los encargos, de la 014; incidencias y reclamos, de la 015
        // (etiquetas propias).
        ([p]) =>
          (p.startsWith('/obras') &&
            !p.includes('/cronograma') &&
            !p.includes('/tareas') &&
            !p.includes('/galeria') &&
            !p.includes('/diseno') &&
            !p.includes('/materiales') &&
            !p.includes('/compras') &&
            !p.includes('/contactos-entrega') &&
            !p.includes('/caja-chica') &&
            !p.includes('/cuenta-cliente') &&
            !p.includes('/terminaciones') &&
            !p.includes('/selecciones') &&
            !p.includes('/visitas-compras') &&
            !p.includes('/lista-compras') &&
            !p.includes('/encargos') &&
            !p.includes('/incidencias') &&
            !p.includes('/reclamos')) ||
          p === '/dashboard',
      );
      expect(obras.length).toBeGreaterThanOrEqual(15);
      for (const [p, ops] of obras)
        for (const [m, o] of Object.entries(
          ops as Record<string, { summary?: string; tags?: string[] }>,
        )) {
          expect(o.summary, `${m} ${p}`).toBeTruthy();
          expect(o.tags, `${m} ${p}`).toContain('obras');
        }
      expect(Object.keys(doc.components.schemas)).toEqual(
        expect.arrayContaining([
          'Obra',
          'CarpetaObra',
          'ListaObras',
          'FichaTecnica',
          'ItemChecklist',
          'CondicionesInicio',
          'LiquidacionCancelacion',
          'DashboardObras',
        ]),
      );
      const inicio = codigos('/obras/{id}/iniciar', 'post', 409);
      expect(inicio).toContain('CONDICIONES_INICIO_INCUMPLIDAS');
      expect(inicio).toContain('OBRA_MODIFICADA');
      const completar = op('/obras/{id}/checklist/{item}/completar', 'patch')
        .requestBody?.content['multipart/form-data'];
      expect(JSON.stringify(completar?.schema)).toContain('binary');
    });

    it('documenta las rutas de caja chica de la spec 011 (T012)', () => {
      const rutas = Object.entries(doc.paths).filter(([p]) =>
        p.includes('/caja-chica'),
      );
      expect(rutas.length).toBeGreaterThanOrEqual(14);
      for (const [p, ops] of rutas)
        for (const [m, o] of Object.entries(
          ops as Record<
            string,
            { summary?: string; tags?: string[]; responses?: object }
          >,
        )) {
          expect(o.summary, `${m} ${p}`).toBeTruthy();
          expect(o.tags, `${m} ${p}`).toContain('caja-chica');
          expect(Object.keys(o.responses ?? {}), `${m} ${p}`).toContain('403');
        }
      expect(Object.keys(doc.components.schemas)).toEqual(
        expect.arrayContaining([
          'ResumenFondoCajaChica',
          'RendicionCajaChica',
          'FondosCajaChica',
          'GastoCajaChica',
          'GastoCajaChicaCargado',
          'PendientesCajaChica',
          'ReintegroCajaChicaRegistrado',
        ]),
      );
      expect(codigos('/caja-chica/fondos', 'post', 409)).toContain(
        'FONDO_EXISTENTE',
      );
      expect(codigos('/caja-chica/gastos/{id}/aprobar', 'post', 409)).toContain(
        'GASTO_MODIFICADO',
      );
      expect(
        codigos('/caja-chica/fondos/{id}/reintegros', 'post', 422),
      ).toContain('GASTOS_DE_OTRO_FONDO');
      expect(codigos('/caja-chica/fondos/{id}/gastos', 'post', 422)).toContain(
        'COMPROBANTE_INVALIDO',
      );
      expect(
        Object.keys(
          op('/obras/{obraId}/caja-chica/rendicion.csv', 'get').responses['200']
            .content ?? {},
        ),
      ).toEqual(['text/csv']);
    });

    it('documenta las rutas de gastos del cliente de la spec 012 (T013)', () => {
      const rutas = Object.entries(doc.paths).filter(
        ([p]) =>
          p.includes('/cuenta-cliente') ||
          p.startsWith('/cuentas-cliente') ||
          p.startsWith('/gastos-cliente') ||
          p.startsWith('/solicitudes-gasto') ||
          p.startsWith('/movimientos-cuenta'),
      );
      expect(rutas.length).toBeGreaterThanOrEqual(17);
      for (const [p, ops] of rutas)
        for (const [m, o] of Object.entries(
          ops as Record<
            string,
            { summary?: string; tags?: string[]; responses?: object }
          >,
        )) {
          expect(o.summary, `${m} ${p}`).toBeTruthy();
          expect(o.tags, `${m} ${p}`).toContain('gastos-cliente');
          expect(Object.keys(o.responses ?? {}), `${m} ${p}`).toContain('403');
        }
      expect(Object.keys(doc.components.schemas)).toEqual(
        expect.arrayContaining([
          'ResumenCuentaCliente',
          'CuentaCliente',
          'VistaCuentaCliente',
          'CuentasClienteEstudio',
          'SolicitudGastoClienteConResumen',
          'GastoClienteConResumen',
          'MovimientoCuentaClienteConResumen',
          'ComprobantesCuentaCliente',
        ]),
      );
      expect(
        codigos('/cuentas-cliente/{cuentaId}/gastos', 'post', 409),
      ).toContain('APROBACION_PREVIA_REQUERIDA');
      expect(
        codigos('/movimientos-cuenta/{id}/validar', 'post', 409),
      ).toContain('COMPROBANTE_YA_REVISADO');
      expect(
        codigos('/cuentas-cliente/{cuentaId}/devoluciones', 'post', 422),
      ).toContain('DEVOLUCION_SUPERA_SALDO');
      expect(
        Object.keys(
          op('/movimientos-cuenta/{id}/recibo', 'get').responses['200']
            .content ?? {},
        ),
      ).toEqual(['application/pdf']);
    });

    it('documenta las rutas de terminaciones y del catálogo del estudio de la spec 013 (T012)', () => {
      const etiqueta = (p: string) =>
        p.startsWith('/catalogo-estudio')
          ? 'catalogo-estudio'
          : 'terminaciones';
      const rutas = Object.entries(doc.paths).filter(
        ([p]) =>
          p.startsWith('/catalogo-estudio') ||
          p.includes('/terminaciones') ||
          p.includes('/selecciones') ||
          p.startsWith('/opciones-seleccion') ||
          p.includes('/visitas-compras') ||
          p.includes('/lista-compras'),
      );
      expect(rutas.length).toBeGreaterThanOrEqual(22);
      for (const [p, ops] of rutas)
        for (const [m, o] of Object.entries(
          ops as Record<
            string,
            { summary?: string; tags?: string[]; responses?: object }
          >,
        )) {
          expect(o.summary, `${m} ${p}`).toBeTruthy();
          expect(o.tags, `${m} ${p}`).toContain(etiqueta(p));
          expect(Object.keys(o.responses ?? {}), `${m} ${p}`).toContain('403');
        }
      expect(Object.keys(doc.components.schemas)).toEqual(
        expect.arrayContaining([
          'ProductoCatalogoEstudio',
          'VentasCatalogoEstudio',
          'VentaCatalogo',
          'PagoVentaCatalogo',
          'SeleccionArquitecta',
          'SeleccionCliente',
          'SeleccionDisenador',
          'TerminacionesObra',
          'ComentarioSeleccion',
          'VisitaCompras',
          'VisitasComprasAgenda',
          'ListaComprasObra',
        ]),
      );
      expect(codigos('/selecciones/{id}/elegir', 'post', 422)).toContain(
        'OPCION_INVALIDA',
      );
      expect(codigos('/selecciones/{id}/reabrir', 'post', 409)).toContain(
        'VENTA_CON_COBRO',
      );
      expect(codigos('/obras/{obraId}/selecciones', 'post', 422)).toContain(
        'PRODUCTO_INACTIVO',
      );
      expect(codigos('/visitas-compras/{id}', 'patch', 409)).toContain(
        'VISITA_MODIFICADA',
      );
      expect(
        codigos('/catalogo-estudio/ventas/{id}/pagos', 'post', 409),
      ).toContain('PAGO_VENTA_EN_CURSO');
    });

    it('documenta las rutas de proveedores y encargos de la spec 014 (T012)', () => {
      const etiqueta = (p: string) =>
        p.startsWith('/proveedores') ? 'proveedores' : 'encargos';
      const rutas = Object.entries(doc.paths).filter(
        ([p]) =>
          p.startsWith('/proveedores') ||
          p.includes('/encargos') ||
          p.startsWith('/pagos-proveedor') ||
          p.includes('/planos-encargo'),
      );
      expect(rutas.length).toBeGreaterThanOrEqual(13);
      for (const [p, ops] of rutas)
        for (const [m, o] of Object.entries(
          ops as Record<
            string,
            { summary?: string; tags?: string[]; responses?: object }
          >,
        )) {
          expect(o.summary, `${m} ${p}`).toBeTruthy();
          expect(o.tags, `${m} ${p}`).toContain(etiqueta(p));
          expect(Object.keys(o.responses ?? {}), `${m} ${p}`).toContain('403');
        }
      expect(Object.keys(doc.components.schemas)).toEqual(
        expect.arrayContaining([
          'EncargoEstudio',
          'EncargoCliente',
          'EncargoDisenador',
          'EncargosDeObra',
          'DocumentoEncargo',
          'PagoProveedorEncargo',
          'PagoProveedorConResumen',
          'PlanosEncargoTarea',
          'EncargoAdministracion',
        ]),
      );
      // T019 (R7): Administración sin costo ni margen; la Arquitecta con ellos.
      type Objeto = {
        properties: Record<string, Objeto>;
        required?: string[];
        items?: Objeto;
      };
      const esq = doc.components.schemas as Record<string, Objeto>;
      const adm = esq.EncargoAdministracion;
      expect(Object.keys(adm.properties)).not.toContain('margen');
      expect(
        Object.keys(adm.properties.partidas.items!.properties),
      ).not.toContain('costo');
      expect(esq.EncargoEstudio.required).toContain('margen');
      expect(esq.EncargoEstudio.properties.partidas.items!.required).toContain(
        'costo',
      );
      expect(JSON.stringify(esq.EncargoSegunRol)).toContain(
        '#/components/schemas/EncargoAdministracion',
      );
      for (const c of ['ENCARGO_MODIFICADO', 'TRANSICION_INVALIDA'])
        expect(codigos('/encargos/{id}/entrega', 'patch', 409)).toContain(c);
      expect(codigos('/encargos/{id}/instalaciones', 'put', 422)).toContain(
        'INSTALACION_INVALIDA',
      );
      expect(codigos('/encargos/{id}/instalaciones', 'put', 409)).toContain(
        'INSTALACION_EN_OTRO_ENCARGO',
      );
      expect(codigos('/encargos/{id}/pagos-proveedor', 'post', 409)).toContain(
        'ENCARGO_SIN_PROVEEDOR',
      );
      expect(codigos('/pagos-proveedor/{id}/anular', 'post', 409)).toContain(
        'PAGO_PROVEEDOR_MODIFICADO',
      );
      expect(codigos('/proveedores/{id}', 'delete', 409)).toContain(
        'PROVEEDOR_EN_USO',
      );
    });

    it('documenta las rutas de incidencias y reclamos de la spec 015 (T010)', () => {
      const etiqueta = (p: string) =>
        p.includes('/reclamos') ? 'reclamos' : 'incidencias';
      const rutas = Object.entries(doc.paths).filter(
        ([p]) => p.includes('/incidencias') || p.includes('/reclamos'),
      );
      expect(rutas.length).toBeGreaterThanOrEqual(13);
      for (const [p, ops] of rutas)
        for (const [m, o] of Object.entries(
          ops as Record<
            string,
            { summary?: string; tags?: string[]; responses?: object }
          >,
        )) {
          expect(o.summary, `${m} ${p}`).toBeTruthy();
          expect(o.tags, `${m} ${p}`).toContain(etiqueta(p));
          expect(Object.keys(o.responses ?? {}), `${m} ${p}`).toContain('403');
        }
      expect(Object.keys(doc.components.schemas)).toEqual(
        expect.arrayContaining([
          'IncidenciaResumen',
          'IncidenciaArquitecta',
          'IncidenciaInterna',
          'IncidenciaSegunRol',
          'IncidenciasDeObra',
          'BandejaIncidencias',
          'ResponsablesIncidencia',
          'ReclamoCliente',
          'ReclamosDeObra',
          'AdicionalIncidencia',
        ]),
      );
      // T008 (regla 4): el bloqueo manual de la 007 ya no existe.
      expect(Object.keys(doc.paths)).not.toContain('/tareas/{id}/bloquear');
      expect(Object.keys(doc.paths)).not.toContain('/tareas/{id}/desbloquear');
      expect(Object.keys(doc.components.schemas)).not.toContain('Desbloqueo');
      // Alta e idempotencia del adicional: 201 la primera vez, 200 después.
      for (const [ruta, s] of [
        ['/obras/{obraId}/incidencias', 'post'],
        ['/obras/{obraId}/reclamos', 'post'],
        ['/incidencias/{id}/adicional', 'post'],
      ] as const)
        expect(Object.keys(op(ruta, s).responses)).toEqual(
          expect.arrayContaining(['200', '201']),
        );
      for (const c of ['INCIDENCIA_MODIFICADA', 'TRANSICION_INVALIDA'])
        expect(codigos('/incidencias/{id}/asignar', 'post', 409)).toContain(c);
      expect(codigos('/incidencias/{id}/asignar', 'post', 422)).toContain(
        'RESPONSABLE_INVALIDO',
      );
      expect(codigos('/obras/{obraId}/incidencias', 'post', 422)).toContain(
        'TIPO_INCIDENCIA_NO_PERMITIDO',
      );
      expect(codigos('/obras/{obraId}/incidencias', 'post', 422)).toContain(
        'TAREA_INVALIDA',
      );
      expect(codigos('/incidencias/{id}/resolver', 'post', 422)).toContain(
        'FOTO_REQUERIDA',
      );
      expect(codigos('/incidencias/{id}/adicional', 'post', 409)).toContain(
        'TRANSICION_INVALIDA',
      );
    });

    it('documenta los cuerpos que no se validan con @Body({ schema })', () => {
      const editar = op('/yo', 'patch').requestBody?.content[
        'application/json'
      ];
      expect(editar?.schema.$ref).toBe('#/components/schemas/EdicionPerfil');
      const firma = op('/yo/firma', 'put').requestBody?.content[
        'multipart/form-data'
      ];
      expect(JSON.stringify(firma?.schema)).toContain('binary');
    });
  });
});
