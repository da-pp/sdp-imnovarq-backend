import { calendar } from '@googleapis/calendar';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { tipar } from '../../config/configuracion.module.js';

export const CALENDARIO_GOOGLE = 'CalendarioGooglePort';

export type EventoNuevo = { titulo: string; inicio: Date; fin: Date };

/** Calendar API v3 del calendario principal de una persona (CA-4.6, CA-4.7). */
export interface CalendarioGooglePort {
  /** Canjea el código de autorización de la web por un refresh token. */
  conectar(codigo: string): Promise<{ refreshToken: string }>;
  /** Revoca el acceso en Google: la próxima conexión vuelve a pedir el consentimiento. */
  revocar(refreshToken: string): Promise<void>;
  crearEvento(
    refreshToken: string,
    evento: EventoNuevo,
  ): Promise<{ id: string }>;
  moverEvento(
    refreshToken: string,
    id: string,
    cambio: { inicio: Date; fin: Date },
  ): Promise<void>;
  cancelarEvento(refreshToken: string, id: string): Promise<void>;
  ocupados(
    refreshToken: string,
    desde: Date,
    hasta: Date,
  ): Promise<{ inicio: Date; fin: Date }[]>;
}

const MARCA = 'innovarq';

/** Adaptador real con googleapis. Scope: calendar.events (crear, mover, cancelar y leer ocupados). */
@Injectable()
export class CalendarioGoogle implements CalendarioGooglePort {
  private readonly clientId?: string;
  private readonly secreto?: string;

  constructor(config: ConfigService) {
    const c = tipar(config);
    this.clientId = c.get('GOOGLE_CLIENT_ID', { infer: true });
    this.secreto = c.get('GOOGLE_CLIENT_SECRET', { infer: true });
  }

  private oauth(): OAuth2Client {
    if (!this.clientId || !this.secreto)
      throw new Error(
        'Google Calendar sin GOOGLE_CLIENT_ID o GOOGLE_CLIENT_SECRET',
      );
    // 'postmessage': el código viene del popup de Google Identity Services en la web.
    return new OAuth2Client(this.clientId, this.secreto, 'postmessage');
  }

  private api(refreshToken: string) {
    const auth = this.oauth();
    auth.setCredentials({ refresh_token: refreshToken });
    return calendar({ version: 'v3', auth });
  }

  async conectar(codigo: string): Promise<{ refreshToken: string }> {
    const { tokens } = await this.oauth().getToken(codigo);
    if (!tokens.refresh_token)
      throw new Error('Google no devolvió un refresh token');
    return { refreshToken: tokens.refresh_token };
  }

  async revocar(refreshToken: string): Promise<void> {
    await this.oauth().revokeToken(refreshToken);
  }

  async crearEvento(
    refreshToken: string,
    e: EventoNuevo,
  ): Promise<{ id: string }> {
    const res = await this.api(refreshToken).events.insert({
      calendarId: 'primary',
      requestBody: {
        summary: e.titulo,
        // Marca los eventos propios: no cuentan como ocupados (serían la misma cita).
        extendedProperties: { private: { [MARCA]: '1' } },
        start: { dateTime: e.inicio.toISOString() },
        end: { dateTime: e.fin.toISOString() },
      },
    });
    if (!res.data.id) throw new Error('Google no devolvió el id del evento');
    return { id: res.data.id };
  }

  async moverEvento(
    refreshToken: string,
    id: string,
    cambio: { inicio: Date; fin: Date },
  ): Promise<void> {
    await this.api(refreshToken).events.patch({
      calendarId: 'primary',
      eventId: id,
      requestBody: {
        start: { dateTime: cambio.inicio.toISOString() },
        end: { dateTime: cambio.fin.toISOString() },
      },
    });
  }

  async cancelarEvento(refreshToken: string, id: string): Promise<void> {
    await this.api(refreshToken).events.delete({
      calendarId: 'primary',
      eventId: id,
    });
  }

  async ocupados(
    refreshToken: string,
    desde: Date,
    hasta: Date,
  ): Promise<{ inicio: Date; fin: Date }[]> {
    // No free/busy: incluiría las citas que publica Innovarq. Se leen los
    // eventos y se descartan los propios y los marcados como disponibles.
    const res = await this.api(refreshToken).events.list({
      calendarId: 'primary',
      timeMin: desde.toISOString(),
      timeMax: hasta.toISOString(),
      singleEvents: true,
      maxResults: 2500,
      fields: 'items(start,end,transparency,status,extendedProperties/private)',
    });
    return (res.data.items ?? []).flatMap((e) => {
      if (e.status === 'cancelled' || e.transparency === 'transparent')
        return [];
      if (e.extendedProperties?.private?.[MARCA]) return [];
      const inicio = e.start?.dateTime ?? e.start?.date;
      const fin = e.end?.dateTime ?? e.end?.date;
      return inicio && fin
        ? [{ inicio: new Date(inicio), fin: new Date(fin) }]
        : [];
    });
  }
}
