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
});
