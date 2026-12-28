import { plantilla } from './plantillas.js';

const WEB = 'https://app.innovarq.test';

describe('plantilla PERMISO_CAMBIADO (CA-9.3)', () => {
  const email = plantilla(
    {
      tipo: 'PERMISO_CAMBIADO',
      para: 'arq@innovarq.test',
      datos: {
        por: 'u-1',
        porNombre: 'Sofía Pérez',
        fecha: '2026-12-07T15:30:00.000Z',
        cambios: [
          {
            perfil: 'DISENADOR',
            recurso: 'obras',
            accion: 'LEER',
            antes: true,
            despues: false,
          },
        ],
      },
    },
    WEB,
  );

  it('dice quién hizo el cambio', () => {
    expect(email.texto).toContain('Sofía Pérez');
    expect(email.html).toContain('Sofía Pérez');
  });

  it('muestra la fecha recibida, no la del momento del envío', () => {
    expect(email.texto).toContain('07/12/2026');
  });

  it('detalla cada cambio antes → después', () => {
    expect(email.texto).toContain(
      'DISENADOR · obras · LEER: permitido → denegado',
    );
  });

  it('lleva a la auditoría de la web filtrada por permisos', () => {
    expect(email.texto).toContain(
      `${WEB}/sistema/auditoria?accion=PERMISO_CAMBIADO`,
    );
  });

  it('escapa el nombre en el HTML', () => {
    const e = plantilla(
      {
        tipo: 'PERMISO_CAMBIADO',
        para: 'x@x.test',
        datos: { porNombre: '<b>x</b>', fecha: '2026-12-07T00:00:00Z' },
      },
      WEB,
    );
    expect(e.html).not.toContain('<b>x</b>');
    expect(e.html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
});

describe('plantilla: todos los tipos producen asunto y texto', () => {
  it.each([
    ['INVITACION', { nombre: 'Ana', token: 't' }],
    ['RECUPERACION', { token: 't' }],
    ['CODIGO_DOSFA', { codigo: '123456' }],
    ['DOSFA_RESETEADO', {}],
    ['SOLICITUD_SOPORTE', { motivo: 'm', solicitudId: 's' }],
    [
      'CITA_CONFIRMACION',
      { nombre: 'Ana', inicio: '2031-03-10T13:00:00.000Z', lugar: 'Estudio' },
    ],
    [
      'CITA_RECORDATORIO',
      { nombre: 'Ana', inicio: '2031-03-10T13:00:00.000Z', link: 'https://x' },
    ],
    ['GOOGLE_CALENDAR_RECONECTAR', {}],
  ] as const)('%s', (tipo, datos) => {
    const e = plantilla({ tipo, para: 'a@a.test', datos }, WEB);
    expect(e.asunto).not.toBe('');
    expect(e.texto).toContain('Innovarq');
  });
});

describe('plantilla DEVOLUCION_REGISTRADA (005, T036)', () => {
  it('lleva monto, número de constancia y el enlace a Mis pagos', () => {
    const e = plantilla(
      {
        tipo: 'DEVOLUCION_REGISTRADA',
        para: 'ana@a.test',
        datos: {
          devolucionId: 'd-1',
          numero: 'DEV-2026-0001',
          monto: '1500.00',
          moneda: 'ARS',
          nombre: 'Casa Belgrano',
        },
      },
      WEB,
    );
    expect(e.texto).toContain('DEV-2026-0001');
    expect(e.texto).toContain('1.500,00');
    expect(e.texto).toContain(`${WEB}/mi-obra/pagos`);
  });
});

describe('plantilla LIQUIDACION_CANCELACION (005, CA-7.2)', () => {
  it('lleva a la carpeta de la obra, donde se confirma el saldo', () => {
    const e = plantilla(
      {
        tipo: 'LIQUIDACION_CANCELACION',
        para: 'adm@a.test',
        datos: { obraId: 'o-1', nombre: 'Casa Belgrano' },
      },
      WEB,
    );
    expect(e.texto).toContain(`${WEB}/obras/o-1`);
    expect(e.texto).not.toContain('/administracion/obras');
  });
});

describe('plantillas del cronograma (006, RF-11)', () => {
  const de = (
    tipo: Parameters<typeof plantilla>[0]['tipo'],
    datos: Record<string, unknown>,
  ) => plantilla({ tipo, para: 'x@a.test', datos }, WEB).texto;

  it('el aviso al contratista lleva tarea, obra, fecha y su agenda', () => {
    const t = de('TAREA_POR_INICIAR', {
      destinatario: 'Juan',
      tarea: 'Demolición – Cocina',
      obra: 'Casa Belgrano',
      fecha: '2026-12-14',
      turno: 'turno mañana',
    });
    expect(t).toContain('14/12/2026');
    expect(t).toContain('Demolición – Cocina');
    expect(t).toContain(`${WEB}/mi-agenda`);
  });

  it('la reprogramación lista cada tarea con sus fechas', () => {
    const t = de('TAREAS_REPROGRAMADAS', {
      obra: 'Casa Belgrano',
      tareas: [{ titulo: 'Pintura', inicio: '2026-12-15', fin: '2026-12-18' }],
    });
    expect(t).toContain('«Pintura»: del 15/12/2026 al 18/12/2026');
  });

  it('el cliente ve la fecha anterior, la nueva y el motivo', () => {
    const t = de('FIN_ESTIMADO_CAMBIADO', {
      obra: 'Casa Belgrano',
      finAnterior: '2027-02-01',
      finNuevo: '2027-02-15',
      motivo: 'Reprogramación por suspensión de la obra.',
    });
    expect(t).toContain('del 01/02/2027 al 15/02/2027');
    expect(t).toContain('Reprogramación por suspensión');
    expect(t).toContain(`${WEB}/mi-obra`);
  });

  it('atrasos, vencimientos y conflictos llevan a la obra', () => {
    for (const tipo of ['TAREA_ATRASADA', 'TAREA_POR_VENCER'] as const)
      expect(
        de(tipo, { tarea: 'T', obra: 'O', obraId: 'o-1', fecha: '2026-12-10' }),
      ).toContain(`${WEB}/obras/o-1`);
    const c = de('CONFLICTO_CRONOGRAMA', {
      obra: 'O',
      obraId: 'o-1',
      conflictos: [
        { fecha: '2026-12-10', turno: 'mañana', tarea: 'T', obra: 'Otra' },
      ],
    });
    expect(c).toContain('10/12/2026, mañana: «T» choca con la obra «Otra».');
  });
});

describe('plantillas del diseño (008)', () => {
  const datos = {
    destinatario: 'Ana',
    obra: 'Casa Belgrano',
    obraId: 'o-1',
    ambiente: 'Cocina',
    numero: 2,
    marcador: 3,
    comentario: 'Más luz',
  };
  const de = (tipo: Parameters<typeof plantilla>[0]['tipo'], extra = {}) =>
    plantilla(
      { tipo, para: 'x@innovarq.test', datos: { ...datos, ...extra } },
      WEB,
    );

  it.each([
    ['DISENO_PUBLICADO', '/mi-obra/diseno'],
    ['DISENO_LISTO_PARA_APROBAR', '/mi-obra/diseno'],
    ['DISENO_RECORDATORIO', '/mi-obra/diseno'],
    ['DISENO_POR_LIBERAR', '/obras/o-1?pestana=DISENO'],
    ['DISENO_DEVUELTO', '/obras/o-1?pestana=DISENO'],
    ['DISENO_OBSERVACION', '/obras/o-1?pestana=DISENO'],
    ['DISENO_OBSERVACION_DEVUELTA', '/obras/o-1?pestana=DISENO'],
    ['DISENO_AMBIENTE_APROBADO', '/obras/o-1?pestana=DISENO'],
    ['DISENO_CERRADO', '/obras/o-1?pestana=DISENO'],
    ['DISENO_SIN_RESPUESTA', '/obras/o-1?pestana=DISENO'],
  ] as const)(
    '%s lleva al lugar correcto y nombra el ambiente',
    (tipo, url) => {
      const e = de(tipo);
      expect(e.texto).toContain(`${WEB}${url}`);
      expect(e.asunto + e.texto).toMatch(/Cocina|Casa Belgrano/);
    },
  );

  it('la reapertura lleva al cliente a Mi obra y al Diseñador a la carpeta', () => {
    expect(de('DISENO_REABIERTO', { paraCliente: true }).texto).toContain(
      `${WEB}/mi-obra/diseno`,
    );
    expect(de('DISENO_REABIERTO').texto).toContain('?pestana=DISENO');
  });
});

describe('plantillas de materiales (009)', () => {
  const comun = { destinatario: 'Ana', obra: 'Casa Belgrano', obraId: 'o-1' };
  it.each([
    [
      'PEDIDOS_MATERIAL_NUEVOS',
      { ...comun, tarea: 'Pintura', cantidad: 2 },
      '/obras/o-1',
    ],
    [
      'PEDIDO_MATERIAL_RECHAZADO',
      { ...comun, material: 'Látex', motivo: 'Ya hay', tareaId: 't-1' },
      '/mis-tareas/t-1',
    ],
    [
      'ENTREGA_PROGRAMADA',
      {
        ...comun,
        fecha: '2031-03-10',
        desde: '09:00',
        hasta: '12:00',
        descripcion: 'Látex',
        url: '/mis-tareas',
      },
      '/mis-tareas',
    ],
    [
      'ENTREGA_REPROGRAMADA',
      {
        ...comun,
        fecha: '2031-03-11',
        desde: '09:00',
        hasta: '12:00',
        descripcion: 'Látex',
        url: '/mi-obra/entregas',
      },
      '/mi-obra/entregas',
    ],
    [
      'ENTREGA_CON_FALTANTES',
      { ...comun, faltantes: 'Látex: faltan 2' },
      '/obras/o-1',
    ],
    [
      'ENTREGA_CANCELADA',
      { ...comun, fecha: '2031-03-10', motivo: 'No llega', url: '/mis-tareas' },
      '/mis-tareas',
    ],
    [
      'COMPRA_DIRECTA_REGISTRADA',
      {
        ...comun,
        proveedor: 'Corralón',
        fecha: '2031-03-10',
        desde: '09:00',
        hasta: '12:00',
      },
      '/obras/o-1',
    ],
  ] as const)('%s', (tipo, datos, ruta) => {
    const e = plantilla({ tipo, para: 'a@a.test', datos }, WEB);
    expect(e.asunto).not.toBe('');
    expect(e.texto).toContain('Innovarq');
    expect(e.texto).toContain(`${WEB}${ruta}`);
    expect(e.texto).not.toMatch(/undefined/);
  });
  it('la entrega muestra el día en formato argentino y la franja', () => {
    const e = plantilla(
      {
        tipo: 'ENTREGA_PROGRAMADA',
        para: 'a@a.test',
        datos: {
          ...comun,
          fecha: '2031-03-10',
          desde: '09:00',
          hasta: '12:00',
          descripcion: 'Látex',
          url: '/mis-tareas',
        },
      },
      WEB,
    );
    expect(e.texto).toContain('10/03/2031');
    expect(e.texto).toContain('09:00 a 12:00');
  });
});

describe('plantillas de legajos y pagos a contratistas (010)', () => {
  const comun = { destinatario: 'Ana', legajoId: 'l-1' };
  it.each([
    [
      'DOCUMENTO_POR_VENCER',
      {
        ...comun,
        persona: 'Juan Pérez',
        documento: 'ART',
        vencimiento: '2031-03-10',
        dias: 15,
      },
      '/legajos/l-1',
    ],
    [
      'DOCUMENTO_VENCE_HOY',
      { ...comun, persona: 'Juan Pérez', documento: 'Seguro de RC' },
      '/legajos/l-1',
    ],
    [
      'CONTRATISTA_NO_HABILITADO',
      {
        ...comun,
        contratista: 'Juan Pérez',
        documento: 'ART',
        tareas: [
          { obra: 'Casa Belgrano', tarea: 'Pintura', inicio: '2031-03-12' },
        ],
      },
      '/legajos/l-1',
    ],
    [
      'CAMBIO_CBU_PENDIENTE',
      { ...comun, titular: 'Juan Pérez', cuentaNueva: '****5201' },
      '/legajos/l-1',
    ],
    ['CAMBIO_CBU_CONFIRMADO', { destinatario: 'Juan' }, '/mi-legajo'],
    [
      'CAMBIO_CBU_RECHAZADO',
      { destinatario: 'Juan', motivo: 'No coincide el titular' },
      '/mi-legajo',
    ],
    [
      'PAGO_CONTRATISTA_REGISTRADO',
      {
        destinatario: 'Juan',
        monto: '150000.5',
        fecha: '2031-03-10',
        medio: 'TRANSFERENCIA',
        tareas: ['Pintura', 'Durlock'],
      },
      '/mis-cobros',
    ],
  ] as const)('%s', (tipo, datos, ruta) => {
    const e = plantilla({ tipo, para: 'a@a.test', datos }, WEB);
    expect(e.asunto).not.toBe('');
    expect(e.texto).toContain('Innovarq');
    expect(e.texto).toContain(`${WEB}${ruta}`);
    expect(e.texto).not.toMatch(/undefined/);
  });

  it('el pago lleva monto en pesos, fecha argentina, medio y tareas', () => {
    const e = plantilla(
      {
        tipo: 'PAGO_CONTRATISTA_REGISTRADO',
        para: 'a@a.test',
        datos: {
          destinatario: 'Juan',
          monto: '150000.5',
          fecha: '2031-03-10',
          medio: 'EFECTIVO',
          tareas: ['Pintura', 'Durlock'],
        },
      },
      WEB,
    );
    expect(e.texto).toContain('$ 150.000,50');
    expect(e.texto).toContain('10/03/2031');
    expect(e.texto).toContain('efectivo');
    expect(e.texto).toContain('Pintura');
    expect(e.texto).toContain('Durlock');
  });

  it('el vencido con tareas futuras lista obra, tarea e inicio sin reasignar', () => {
    const e = plantilla(
      {
        tipo: 'CONTRATISTA_NO_HABILITADO',
        para: 'a@a.test',
        datos: {
          ...comun,
          contratista: 'Juan Pérez',
          documento: 'ART',
          tareas: [
            { obra: 'Casa Belgrano', tarea: 'Pintura', inicio: '2031-03-12' },
          ],
        },
      },
      WEB,
    );
    expect(e.texto).toContain('Casa Belgrano');
    expect(e.texto).toContain('Pintura');
    expect(e.texto).toContain('12/03/2031');
  });
});

describe('plantillas de caja chica (011, H8)', () => {
  it('el gasto rechazado lleva obra, concepto, monto, motivo y la rendición', () => {
    const e = plantilla(
      {
        tipo: 'GASTO_CAJA_CHICA_RECHAZADO',
        para: 'a@a.test',
        datos: {
          destinatario: 'Dana',
          obra: 'Casa Belgrano',
          obraId: 'o-1',
          concepto: 'Tornillos',
          monto: '1500.5',
          motivo: 'El ticket no se lee',
        },
      },
      WEB,
    );
    expect(e.asunto).not.toBe('');
    expect(e.texto).toContain('Casa Belgrano');
    expect(e.texto).toContain('Tornillos');
    expect(e.texto).toContain('$ 1.500,50');
    expect(e.texto).toContain('El ticket no se lee');
    expect(e.texto).toContain(`${WEB}/caja-chica/o-1`);
    expect(e.texto).not.toMatch(/undefined/);
  });

  it('el reintegro lleva obra, monto, medio, fecha y cantidad de gastos', () => {
    const e = plantilla(
      {
        tipo: 'REINTEGRO_CAJA_CHICA_REGISTRADO',
        para: 'a@a.test',
        datos: {
          destinatario: 'Dana',
          obra: 'Casa Belgrano',
          obraId: 'o-1',
          monto: '23000',
          medio: 'EFECTIVO',
          fecha: '2031-03-10',
          gastos: 3,
        },
      },
      WEB,
    );
    expect(e.asunto).toContain('$ 23.000,00');
    expect(e.texto).toContain('Casa Belgrano');
    expect(e.texto).toContain('efectivo');
    expect(e.texto).toContain('10/03/2031');
    expect(e.texto).toContain('3 gastos');
    expect(e.texto).toContain(`${WEB}/caja-chica/o-1`);
    expect(e.texto).not.toMatch(/undefined/);
  });
});
