import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Devuelve, esquema } from '../../common/openapi/documentar.js';
import { SkipThrottle } from '@nestjs/throttler';
import { Publico } from '../auth/sesion-actual.js';

const salud = esquema('Salud', z.strictObject({ estado: z.literal('ok') }));

@ApiTags('salud')
@Publico()
// Lo consultan Docker y el proxy inverso: sin límite de requests.
@SkipThrottle({ general: true, acceso: true })
@Controller('salud')
export class SaludController {
  @Get()
  @ApiOperation({ summary: 'Chequeo de vida para Docker y el proxy inverso' })
  @Devuelve(salud)
  verificar(): { estado: 'ok' } {
    return { estado: 'ok' };
  }
}
