import { Global, Module } from '@nestjs/common';
import { OCUPADOS } from '../agenda/eventos.js';
import { CALENDARIO_GOOGLE, CalendarioGoogle } from './calendario-google.js';
import { GoogleCalendarController } from './google-calendar.controller.js';
import { GoogleCalendarService } from './google-calendar.service.js';

/**
 * Spec 002, CA-4.6 a CA-4.9. Global: la agenda lee los ocupados (OCUPADOS) y
 * la transferencia del rol de Arquitecta desconecta a la saliente.
 */
@Global()
@Module({
  controllers: [GoogleCalendarController],
  providers: [
    GoogleCalendarService,
    { provide: CALENDARIO_GOOGLE, useClass: CalendarioGoogle },
    { provide: OCUPADOS, useExisting: GoogleCalendarService },
  ],
  exports: [GoogleCalendarService, OCUPADOS],
})
export class GoogleCalendarModule {}
