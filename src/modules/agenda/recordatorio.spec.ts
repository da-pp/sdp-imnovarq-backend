// T010 · CA-4.3: el recordatorio vuelve a comprobar la cita al ejecutarse. Si
// la cola no llegó a quitar el trabajo (reprogramada, cancelada o realizada),
// no se envía nada.
import { RecordatoriosProcesador } from './recordatorio.processor.js';

type CitaLeida = {
  id: string;
  estado: 'AGENDADA' | 'REALIZADA' | 'CANCELADA' | 'REPROGRAMADA';
  inicio: Date;
  lugar: string | null;
  link: string | null;
  cliente: { email: string | null; nombre: string };
};

const INICIO = new Date('2031-03-10T13:00:00.000Z');

function armar(cita: CitaLeida | null) {
  const prisma = { cita: { findUnique: vi.fn().mockResolvedValue(cita) } };
  const notificador = { enviar: vi.fn().mockResolvedValue(undefined) };
  const procesador = new RecordatoriosProcesador(
    prisma as never,
    notificador as never,
  );
  const correr = () =>
    procesador.process({
      data: { citaId: 'cita-1', inicio: INICIO.toISOString() },
    } as never);
  return { notificador, correr };
}

const cita = (cambios: Partial<CitaLeida> = {}): CitaLeida => ({
  id: 'cita-1',
  estado: 'AGENDADA',
  inicio: INICIO,
  lugar: 'Av. Siempreviva 742',
  link: null,
  cliente: { email: 'ana@prueba.com', nombre: 'Ana' },
  ...cambios,
});

describe('Recordatorio de 24 h (CA-4.3)', () => {
  it('se envía para una cita Agendada en la fecha del trabajo', async () => {
    const { notificador, correr } = armar(cita());
    await correr();
    expect(notificador.enviar).toHaveBeenCalledWith({
      tipo: 'CITA_RECORDATORIO',
      para: 'ana@prueba.com',
      datos: {
        citaId: 'cita-1',
        inicio: INICIO.toISOString(),
        lugar: 'Av. Siempreviva 742',
        link: null,
        nombre: 'Ana',
      },
    });
  });

  it.each(['REALIZADA', 'CANCELADA', 'REPROGRAMADA'] as const)(
    'no se envía si la cita quedó %s',
    async (estado) => {
      const { notificador, correr } = armar(cita({ estado }));
      await correr();
      expect(notificador.enviar).not.toHaveBeenCalled();
    },
  );

  it('no se envía si la cita cambió de fecha después de programarlo', async () => {
    const { notificador, correr } = armar(
      cita({ inicio: new Date(INICIO.getTime() + 3_600_000) }),
    );
    await correr();
    expect(notificador.enviar).not.toHaveBeenCalled();
  });

  it('no se envía si la cita ya no existe o el cliente no tiene email', async () => {
    for (const leida of [
      null,
      cita({ cliente: { email: null, nombre: 'Ana' } }),
    ]) {
      const { notificador, correr } = armar(leida);
      await correr();
      expect(notificador.enviar).not.toHaveBeenCalled();
    }
  });
});
