// T032 · CA-4.6, CA-4.8: adaptador real de Google Calendar con googleapis simulado.
import type { ConfigService } from '@nestjs/config';
import { CalendarioGoogle } from './calendario-google.js';

const google = vi.hoisted(() => ({
  getToken: vi.fn(),
  revokeToken: vi.fn(),
  setCredentials: vi.fn(),
  list: vi.fn(),
}));

vi.mock('google-auth-library', () => ({
  OAuth2Client: class {
    getToken = google.getToken;
    revokeToken = google.revokeToken;
    setCredentials = google.setCredentials;
  },
}));
vi.mock('@googleapis/calendar', () => ({
  calendar: () => ({ events: { list: google.list } }),
}));

const config = {
  get: (clave: string) =>
    ({ GOOGLE_CLIENT_ID: 'cliente', GOOGLE_CLIENT_SECRET: 'secreto' })[clave],
} as unknown as ConfigService;

describe('CalendarioGoogle', () => {
  let adaptador: CalendarioGoogle;

  beforeEach(() => {
    vi.clearAllMocks();
    adaptador = new CalendarioGoogle(config);
  });

  describe('conexión', () => {
    it('canjea el código por el refresh token', async () => {
      google.getToken.mockResolvedValue({ tokens: { refresh_token: 'r-1' } });
      await expect(adaptador.conectar('codigo')).resolves.toEqual({
        refreshToken: 'r-1',
      });
      expect(google.getToken).toHaveBeenCalledWith('codigo');
    });

    it('sin refresh token falla (Google no pidió el consentimiento)', async () => {
      google.getToken.mockResolvedValue({ tokens: { access_token: 'a' } });
      await expect(adaptador.conectar('codigo')).rejects.toThrow(
        'refresh token',
      );
    });

    it('revocar invalida el refresh token en Google', async () => {
      google.revokeToken.mockResolvedValue({ data: {} });
      await adaptador.revocar('r-1');
      expect(google.revokeToken).toHaveBeenCalledWith('r-1');
    });

    it('revocar propaga la falla de Google', async () => {
      google.revokeToken.mockRejectedValue(new Error('invalid_token'));
      await expect(adaptador.revocar('r-1')).rejects.toThrow('invalid_token');
    });
  });

  // T039 · CA-4.7: solo cuenta lo que ocupa a la persona y no publicó Innovarq.
  describe('ocupados', () => {
    const desde = new Date('2032-01-01T00:00:00Z');
    const hasta = new Date('2032-01-02T00:00:00Z');
    const evento = (extra: object = {}) => ({
      start: { dateTime: '2032-01-01T13:00:00Z' },
      end: { dateTime: '2032-01-01T14:00:00Z' },
      ...extra,
    });

    it('pide los eventos del calendario principal con el token de la persona', async () => {
      google.list.mockResolvedValue({ data: {} });
      expect(await adaptador.ocupados('r-1', desde, hasta)).toEqual([]);
      expect(google.setCredentials).toHaveBeenCalledWith({
        refresh_token: 'r-1',
      });
      expect(google.list).toHaveBeenCalledWith(
        expect.objectContaining({
          calendarId: 'primary',
          timeMin: desde.toISOString(),
          timeMax: hasta.toISOString(),
          singleEvents: true,
        }),
      );
    });

    it('descarta los eventos propios, los disponibles y los cancelados', async () => {
      google.list.mockResolvedValue({
        data: {
          items: [
            evento(),
            evento({ extendedProperties: { private: { innovarq: '1' } } }),
            evento({ transparency: 'transparent' }),
            evento({ status: 'cancelled' }),
            evento({
              transparency: 'opaque',
              extendedProperties: { private: { otro: 'x' } },
              start: { dateTime: '2032-01-01T16:00:00Z' },
              end: { dateTime: '2032-01-01T17:30:00Z' },
            }),
          ],
        },
      });
      expect(await adaptador.ocupados('r-1', desde, hasta)).toEqual([
        {
          inicio: new Date('2032-01-01T13:00:00Z'),
          fin: new Date('2032-01-01T14:00:00Z'),
        },
        {
          inicio: new Date('2032-01-01T16:00:00Z'),
          fin: new Date('2032-01-01T17:30:00Z'),
        },
      ]);
    });

    it('los eventos de día completo ocupan el día y los incompletos se ignoran', async () => {
      google.list.mockResolvedValue({
        data: {
          items: [
            { start: { date: '2032-01-01' }, end: { date: '2032-01-02' } },
            { start: { dateTime: '2032-01-01T10:00:00Z' } },
          ],
        },
      });
      expect(await adaptador.ocupados('r-1', desde, hasta)).toEqual([
        { inicio: new Date('2032-01-01'), fin: new Date('2032-01-02') },
      ]);
    });
  });
});
