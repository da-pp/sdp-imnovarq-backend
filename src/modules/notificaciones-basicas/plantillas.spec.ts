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
