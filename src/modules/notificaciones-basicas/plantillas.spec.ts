import type { Mensaje } from '../../common/puertos.js';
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

describe('plantillas de gastos del cliente (012, plan §6.8)', () => {
  const generar = (tipo: Mensaje['tipo'], datos: Record<string, unknown>) =>
    plantilla({ tipo, para: 'a@a.test', datos }, WEB);
  const sinHuecos = (e: { asunto: string; texto: string; html: string }) => {
    expect(e.asunto).not.toBe('');
    expect(e.texto).not.toMatch(/undefined|null|NaN/);
    expect(e.html).not.toMatch(/undefined|null|NaN/);
  };

  it('la solicitud de aprobación lleva obra, concepto, monto estimado y el portal', () => {
    const e = generar('SOLICITUD_GASTO_CLIENTE', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      concepto: 'Porcelanato',
      proveedor: 'Corralón Sur',
      montoEstimado: '120000',
      moneda: 'ARS',
    });
    sinHuecos(e);
    expect(e.texto).toContain('Casa Belgrano');
    expect(e.texto).toContain('Porcelanato');
    expect(e.texto).toContain('Corralón Sur');
    expect(e.texto).toContain('$ 120.000,00');
    expect(e.texto).toContain(`${WEB}/mi-obra/gastos`);
  });

  it('la solicitud sin proveedor no deja huecos', () => {
    const e = generar('SOLICITUD_GASTO_CLIENTE', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      concepto: 'Grifería',
      montoEstimado: '150',
      moneda: 'USD',
    });
    sinHuecos(e);
    expect(e.texto).toContain('US$ 150,00');
    expect(e.texto).not.toContain('()');
  });

  it('el gasto por aceptar lleva concepto, proveedor y monto', () => {
    const e = generar('GASTO_CLIENTE_POR_ACEPTAR', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      concepto: 'Flete',
      proveedor: 'Fletes Ya',
      monto: '8500.5',
      moneda: 'ARS',
    });
    sinHuecos(e);
    expect(e.texto).toContain('Flete');
    expect(e.texto).toContain('Fletes Ya');
    expect(e.texto).toContain('$ 8.500,50');
    expect(e.texto).toContain(`${WEB}/mi-obra/gastos`);
  });

  it.each([
    ['SOLICITUD', 'APROBADA', 'aprobó'],
    ['SOLICITUD', 'RECHAZADA', 'rechazó'],
    ['GASTO', 'ACEPTADO', 'aceptó'],
    ['GASTO', 'RECHAZADO', 'rechazó'],
  ])(
    'la respuesta del cliente (%s %s) va a la Arquitecta con el enlace a la obra',
    (tipo, resultado, verbo) => {
      const e = generar('RESPUESTA_GASTO_CLIENTE', {
        destinatario: 'Dana',
        cliente: 'Ana Pérez',
        obra: 'Casa Belgrano',
        obraId: 'o-1',
        tipo,
        resultado,
        concepto: 'Porcelanato',
        monto: '120000',
        moneda: 'ARS',
        ...(resultado.startsWith('RECHAZ') ? { motivo: 'Muy caro' } : {}),
      });
      sinHuecos(e);
      expect(e.texto).toContain('Ana Pérez');
      expect(e.texto).toContain(verbo);
      expect(e.texto).toContain('Porcelanato');
      expect(e.texto).toContain(`${WEB}/obras/o-1/gastos`);
      if (resultado.startsWith('RECHAZ'))
        expect(e.texto).toContain('Motivo: Muy caro');
      else expect(e.texto).not.toContain('Motivo');
    },
  );

  it('el comprobante subido va a Administración con cliente, obra, monto y tipo', () => {
    const e = generar('COMPROBANTE_CUENTA_SUBIDO', {
      cliente: 'Ana Pérez',
      obra: 'Casa Belgrano',
      tipo: 'DEPOSITO',
      monto: '100000',
      moneda: 'ARS',
    });
    sinHuecos(e);
    expect(e.texto).toContain('Ana Pérez');
    expect(e.texto).toContain('Casa Belgrano');
    expect(e.texto).toContain('depósito');
    expect(e.texto).toContain('$ 100.000,00');
    expect(e.texto).toContain(`${WEB}/administracion/cobros`);
  });

  it('el comprobante rechazado lleva el motivo', () => {
    const e = generar('COMPROBANTE_CUENTA_RECHAZADO', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      tipo: 'PAGO_SALDO',
      monto: '5000',
      moneda: 'ARS',
      motivo: 'No se lee el CBU',
    });
    sinHuecos(e);
    expect(e.texto).toContain('$ 5.000,00');
    expect(e.texto).toContain('Motivo: No se lee el CBU');
    expect(e.texto).toContain(`${WEB}/mi-obra/gastos`);
  });

  it('el pago validado lleva monto y número de recibo', () => {
    const e = generar('PAGO_CUENTA_VALIDADO', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      tipo: 'PAGO_SALDO',
      monto: '5000',
      moneda: 'USD',
      recibo: 'REC-2026-0042',
    });
    sinHuecos(e);
    expect(e.asunto).toContain('US$ 5.000,00');
    expect(e.texto).toContain('REC-2026-0042');
    expect(e.texto).toContain('Gastos del cliente');
    expect(e.texto).toContain(`${WEB}/mi-obra/gastos`);
  });

  it('la devolución lleva monto, medio y fecha', () => {
    const e = generar('DEVOLUCION_CUENTA_REGISTRADA', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      monto: '12000',
      moneda: 'ARS',
      medio: 'TRANSFERENCIA',
      fecha: '2031-03-10',
    });
    sinHuecos(e);
    expect(e.texto).toContain('$ 12.000,00');
    expect(e.texto).toContain('transferencia');
    expect(e.texto).toContain('10/03/2031');
  });

  it('el aviso de reposición lleva saldo y mínimo; con saldo negativo dice cuánto falta', () => {
    const e = generar('REPOSICION_FONDO_CLIENTE', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      saldo: '15000.00',
      minimo: '20000.00',
      moneda: 'ARS',
    });
    sinHuecos(e);
    expect(e.texto).toContain('$ 15.000,00');
    expect(e.texto).toContain('$ 20.000,00');
    expect(e.texto).toContain(`${WEB}/mi-obra/gastos`);
    const negativo = generar('REPOSICION_FONDO_CLIENTE', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      saldo: '-2500.00',
      minimo: '20000.00',
      moneda: 'ARS',
    });
    sinHuecos(negativo);
    expect(negativo.texto).toContain('$ 2.500,00');
    expect(negativo.texto).not.toContain('-2500');
  });
});

describe('plantillas de terminaciones y catálogo del estudio (013, plan §6.8)', () => {
  const generar = (tipo: Mensaje['tipo'], datos: Record<string, unknown>) =>
    plantilla({ tipo, para: 'a@a.test', datos }, WEB);
  const sinHuecos = (e: { asunto: string; texto: string; html: string }) => {
    expect(e.asunto).not.toBe('');
    expect(e.texto).not.toMatch(/undefined|null|NaN|object Object/);
    expect(e.html).not.toMatch(/undefined|null|NaN|object Object/);
  };
  const PORTAL = `${WEB}/mi-obra/terminaciones`;
  const OBRA = `${WEB}/obras/o-1/terminaciones`;

  it('la selección enviada lleva título, ubicación, fecha límite y el portal (CA-1.2)', () => {
    const e = generar('SELECCION_ENVIADA', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      titulo: 'Grifería baño principal',
      ubicacion: 'Baño principal',
      fechaLimite: '2031-01-15',
    });
    sinHuecos(e);
    expect(e.asunto).toContain('15/01/2031');
    expect(e.texto).toContain('Grifería baño principal');
    expect(e.texto).toContain('Baño principal');
    expect(e.texto).toContain('Casa Belgrano');
    expect(e.texto).toContain(PORTAL);
  });

  it('el recordatorio al cliente y la vencida a la Arquitecta llevan la fecha límite (CA-2.2)', () => {
    const datos = {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      obraId: 'o-1',
      titulo: 'Grifería',
      fechaLimite: '2031-01-15',
    };
    const r = generar('SELECCION_RECORDATORIO', datos);
    sinHuecos(r);
    expect(r.texto).toContain('15/01/2031');
    expect(r.texto).toContain(PORTAL);
    const v = generar('SELECCION_VENCIDA', { ...datos, destinatario: 'Dana' });
    sinHuecos(v);
    expect(v.texto).toContain('15/01/2031');
    expect(v.texto).toContain(OBRA);
  });

  it('la elección va a la Arquitecta con cliente y opción', () => {
    const e = generar('SELECCION_ELEGIDA', {
      destinatario: 'Dana',
      cliente: 'Ana Pérez',
      obra: 'Casa Belgrano',
      obraId: 'o-1',
      titulo: 'Grifería',
      opcion: 'Monocomando FV',
    });
    sinHuecos(e);
    expect(e.texto).toContain('Ana Pérez');
    expect(e.texto).toContain('Monocomando FV');
    expect(e.texto).toContain(OBRA);
  });

  it('la reapertura lleva el motivo', () => {
    const e = generar('SELECCION_REABIERTA', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      titulo: 'Grifería',
      motivo: 'Sin stock',
    });
    sinHuecos(e);
    expect(e.texto).toContain('Motivo: Sin stock');
    expect(e.texto).toContain(PORTAL);
  });

  it.each([
    ['CLIENTE', PORTAL],
    ['ESTUDIO', OBRA],
  ])('el comentario para %s enlaza a su pantalla (H16)', (destino, url) => {
    const e = generar('COMENTARIO_SELECCION', {
      destinatario: 'Ana',
      autor: 'Dana',
      obra: 'Casa Belgrano',
      obraId: 'o-1',
      titulo: 'Grifería',
      texto: '¿Hay en negro?',
      destino,
    });
    sinHuecos(e);
    expect(e.texto).toContain('¿Hay en negro?');
    expect(e.texto).toContain(url);
  });

  it.each([
    ['VISITA_COMPRAS_AGENDADA', 'Visita de compras'],
    ['VISITA_COMPRAS_MODIFICADA', 'Cambió'],
    ['VISITA_COMPRAS_RECORDATORIO', 'Mañana'],
  ] as const)('%s lleva fecha, lugar y lista (CA-5.1b)', (tipo, asunto) => {
    const e = generar(tipo, {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      inicio: '2031-01-15T13:00:00.000Z',
      lugar: 'Sanitarios Norte, Av. Cabildo 100',
      lista: ['Inodoro', 'Bacha'],
    });
    sinHuecos(e);
    expect(e.asunto).toContain(asunto);
    expect(e.texto).toMatch(/15\/01\/2031,? 10:00/);
    expect(e.texto).toContain('Sanitarios Norte');
    expect(e.texto).toContain('Inodoro; Bacha');
    expect(e.texto).toContain(PORTAL);
  });

  it('la visita cancelada lleva el motivo y sin lista no deja huecos', () => {
    const e = generar('VISITA_COMPRAS_CANCELADA', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      inicio: '2031-01-15T13:00:00.000Z',
      lugar: 'Sanitarios Norte',
      motivo: 'Lluvia',
    });
    sinHuecos(e);
    expect(e.texto).toContain('Motivo: Lluvia');
    const sinLista = generar('VISITA_COMPRAS_AGENDADA', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      inicio: '2031-01-15T13:00:00.000Z',
      lugar: 'Sanitarios Norte',
    });
    sinHuecos(sinLista);
    expect(sinLista.texto).not.toContain('Para comprar');
  });

  it('la venta para pagar lleva producto y total en pesos (CA-4.2)', () => {
    const e = generar('VENTA_PARA_PAGAR', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      descripcion: 'Grifería FV',
      total: '250000.5',
    });
    sinHuecos(e);
    expect(e.texto).toContain('Grifería FV');
    expect(e.texto).toContain('$ 250.000,50');
    expect(e.texto).toContain(PORTAL);
  });

  it('el comprobante subido va a Administración con cliente, producto y total', () => {
    const e = generar('COMPROBANTE_VENTA_SUBIDO', {
      cliente: 'Ana Pérez',
      obra: 'Casa Belgrano',
      descripcion: 'Grifería FV',
      total: '250000',
    });
    sinHuecos(e);
    expect(e.texto).toContain('Ana Pérez');
    expect(e.texto).toContain('$ 250.000,00');
    expect(e.texto).toContain(`${WEB}/administracion/cobros`);
  });

  it('el rechazo lleva motivo y el pago validado, el recibo REC', () => {
    const r = generar('COMPROBANTE_VENTA_RECHAZADO', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      descripcion: 'Grifería FV',
      total: '250000',
      motivo: 'No se ve el monto',
    });
    sinHuecos(r);
    expect(r.texto).toContain('Motivo: No se ve el monto');
    const v = generar('PAGO_VENTA_VALIDADO', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      descripcion: 'Grifería FV',
      total: '250000',
      recibo: 'REC-2031-0007',
    });
    sinHuecos(v);
    expect(v.texto).toContain('REC-2031-0007');
    expect(v.texto).toContain('Venta del estudio');
    expect(v.texto).toContain('$ 250.000,00');
  });

  it('no muestra costo, margen ni proveedor (regla 1)', () => {
    const e = generar('VENTA_PARA_PAGAR', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      descripcion: 'Grifería FV',
      total: '250000',
    });
    expect(e.texto).not.toMatch(/costo|margen|proveedor/i);
  });
});

describe('plantillas de encargos a terceros (014, plan §6.9)', () => {
  const generar = (tipo: Mensaje['tipo'], datos: Record<string, unknown>) =>
    plantilla({ tipo, para: 'a@a.test', datos }, WEB);
  const sinHuecos = (e: { asunto: string; texto: string; html: string }) => {
    expect(e.asunto).not.toBe('');
    expect(e.texto).not.toMatch(/undefined|null|NaN|object Object/);
    expect(e.html).not.toMatch(/undefined|null|NaN|object Object/);
  };
  const PORTAL = `${WEB}/mi-obra/encargos`;
  const OBRA = `${WEB}/obras/o-1/encargos`;

  it('el encargo en fabricación lleva título, obra, fecha estimada y el portal (CA-2.2)', () => {
    const e = generar('ENCARGO_EN_FABRICACION', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      titulo: 'Muebles de cocina',
      fechaEstimada: '2031-03-15',
    });
    sinHuecos(e);
    expect(e.asunto).toContain('Muebles de cocina');
    expect(e.texto).toContain('15/03/2031');
    expect(e.texto).toContain('Casa Belgrano');
    expect(e.texto).toContain(PORTAL);
  });

  it('sin fecha estimada dice "a confirmar" (H3)', () => {
    const e = generar('ENCARGO_EN_FABRICACION', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      titulo: 'Mampara',
      fechaEstimada: null,
    });
    sinHuecos(e);
    expect(e.texto).toContain('a confirmar');
  });

  it.each([
    ['CLIENTE', PORTAL],
    ['ESTUDIO', OBRA],
    ['CONTRATISTA', `${WEB}/mis-tareas`],
  ])(
    'la reprogramación para %s lleva fecha anterior, nueva y motivo, y enlaza a su pantalla (CA-3.4)',
    (destino, url) => {
      const e = generar('ENTREGA_ENCARGO_REPROGRAMADA', {
        destinatario: 'Ana',
        obra: 'Casa Belgrano',
        obraId: 'o-1',
        titulo: 'Muebles de cocina',
        fechaAnterior: '2031-03-15',
        fechaNueva: '2031-03-20',
        motivo: 'Demora del proveedor',
        destino,
      });
      sinHuecos(e);
      expect(e.asunto).toContain('20/03/2031');
      expect(e.texto).toContain('15/03/2031');
      expect(e.texto).toContain('20/03/2031');
      expect(e.texto).toContain('Motivo: Demora del proveedor');
      expect(e.texto).toContain(url);
    },
  );

  it('la primera programación (sin fecha anterior) no deja huecos', () => {
    const e = generar('ENTREGA_ENCARGO_REPROGRAMADA', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      obraId: 'o-1',
      titulo: 'Mampara',
      fechaAnterior: null,
      fechaNueva: '2031-03-20',
      motivo: 'Confirmó el proveedor',
      destino: 'CLIENTE',
    });
    sinHuecos(e);
    expect(e.texto).toContain('20/03/2031');
    expect(e.texto).not.toContain('antes era');
  });

  it.each([
    ['ESTUDIO', OBRA, /se recibió/i],
    ['CONTRATISTA', `${WEB}/mis-tareas`, /ya podés instalar/i],
  ] as const)(
    'la entrega recibida para %s lleva título, obra y fecha',
    (destino, url, frase) => {
      const e = generar('ENCARGO_ENTREGADO', {
        destinatario: 'Dana',
        obra: 'Casa Belgrano',
        obraId: 'o-1',
        titulo: 'Muebles de cocina',
        fecha: '2031-03-18',
        destino,
      });
      sinHuecos(e);
      expect(e.texto).toContain('Muebles de cocina');
      expect(e.texto).toContain('18/03/2031');
      expect(e.texto).toMatch(frase);
      expect(e.texto).toContain(url);
    },
  );

  it('no muestra proveedor, costo ni margen (regla 3)', () => {
    const e = generar('ENCARGO_EN_FABRICACION', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      titulo: 'Muebles de cocina',
      fechaEstimada: '2031-03-15',
    });
    expect(e.texto).not.toMatch(/costo|margen|proveedor/i);
  });
});

describe('plantillas de incidencias (015, plan §6.7)', () => {
  const generar = (tipo: Mensaje['tipo'], datos: Record<string, unknown>) =>
    plantilla({ tipo, para: 'a@a.test', datos }, WEB);
  const sinHuecos = (e: { asunto: string; texto: string; html: string }) => {
    expect(e.asunto).not.toBe('');
    expect(e.texto).not.toMatch(/undefined|null|NaN|object Object/);
    expect(e.html).not.toMatch(/undefined|null|NaN|object Object/);
  };
  const DETALLE = `${WEB}/obras/o-1/incidencias/i-1`;
  const base = {
    destinatario: 'Dana',
    incidenciaId: 'i-1',
    obraId: 'o-1',
    obra: 'Casa Belgrano',
    tipo: 'SEGURIDAD_VECINOS',
    descripcion: 'Se cayó un andamio sobre la medianera',
  };

  it('la Crítica con la obra en curso lleva el enlace para suspender en un paso (CA-2.1, H13)', () => {
    const e = generar('INCIDENCIA_CRITICA', { ...base, suspender: true });
    sinHuecos(e);
    expect(e.asunto).toMatch(/crítica/i);
    expect(e.asunto).toContain('Casa Belgrano');
    expect(e.texto).toContain('Seguridad / vecinos');
    expect(e.texto).toContain('Se cayó un andamio');
    expect(e.texto).toContain(DETALLE);
    expect(e.texto).toContain(`${DETALLE}?suspender=1`);
  });

  it('la Crítica sin obra en curso no lleva el enlace para suspender', () => {
    const e = generar('INCIDENCIA_CRITICA', { ...base, suspender: false });
    sinHuecos(e);
    expect(e.texto).toContain(DETALLE);
    expect(e.texto).not.toContain('suspender=1');
  });

  it('la descripción larga se recorta', () => {
    const e = generar('INCIDENCIA_ALTA', {
      ...base,
      descripcion: 'x'.repeat(500),
    });
    sinHuecos(e);
    expect(e.texto).not.toContain('x'.repeat(201));
    expect(e.texto).toContain('…');
  });

  it('la Alta lleva tipo, obra, descripción y el detalle (CA-2.2)', () => {
    const e = generar('INCIDENCIA_ALTA', {
      ...base,
      tipo: 'PROBLEMA_TECNICO',
    });
    sinHuecos(e);
    expect(e.asunto).toContain('Casa Belgrano');
    expect(e.texto).toContain('Problema técnico');
    expect(e.texto).toContain(DETALLE);
    expect(e.texto).not.toContain('suspender=1');
  });

  it('la asignación avisa al responsable con el comentario, si lo hay (CA-3.1)', () => {
    const e = generar('INCIDENCIA_ASIGNADA', {
      ...base,
      tipo: 'BLOQUEO_TAREA',
      comentario: 'Revisá la cañería',
    });
    sinHuecos(e);
    expect(e.texto).toContain('Hola Dana');
    expect(e.texto).toContain('Bloqueo de tarea');
    expect(e.texto).toContain('Revisá la cañería');
    expect(e.texto).toContain(DETALLE);
    const sin = generar('INCIDENCIA_ASIGNADA', { ...base, comentario: null });
    sinHuecos(sin);
  });

  it('la resolución avisa a la Arquitecta para que la revise y la cierre (CA-3.2)', () => {
    const e = generar('INCIDENCIA_RESUELTA', {
      ...base,
      responsable: 'Juan Gómez',
      comentario: 'Se apuntaló',
    });
    sinHuecos(e);
    expect(e.texto).toContain('Juan Gómez');
    expect(e.texto).toContain('Se apuntaló');
    expect(e.texto).toMatch(/cerrala/i);
    expect(e.texto).toContain(DETALLE);
  });

  it('la reapertura avisa al responsable con el motivo (CA-3.3)', () => {
    const e = generar('INCIDENCIA_REABIERTA', {
      ...base,
      motivo: 'Sigue filtrando',
    });
    sinHuecos(e);
    expect(e.texto).toContain('Motivo: Sigue filtrando');
    expect(e.texto).toContain(DETALLE);
  });

  it('el reclamo cerrado va al portal con el comentario visible y sin datos internos (CA-6.5)', () => {
    const e = generar('RECLAMO_CERRADO', {
      destinatario: 'Ana',
      incidenciaId: 'i-1',
      obraId: 'o-1',
      obra: 'Casa Belgrano',
      descripcion: 'Mancha de humedad en el living',
      comentario: 'Se cambió la membrana',
    });
    sinHuecos(e);
    expect(e.texto).toContain('Mancha de humedad');
    expect(e.texto).toContain('Se cambió la membrana');
    expect(e.texto).toContain(`${WEB}/mi-obra/reclamos`);
    expect(e.texto).not.toMatch(/responsable|criticidad|tarea/i);
    const sin = generar('RECLAMO_CERRADO', {
      destinatario: 'Ana',
      obra: 'Casa Belgrano',
      descripcion: 'Mancha',
      comentario: null,
    });
    sinHuecos(sin);
  });
});
