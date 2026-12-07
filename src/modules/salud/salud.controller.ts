import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Publico } from '../auth/sesion-actual.js';

@ApiTags('salud')
@Publico()
@Controller('salud')
export class SaludController {
  @Get()
  @ApiOperation({ summary: 'Chequeo de vida para Docker y el proxy inverso' })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: { estado: { type: 'string', enum: ['ok'] } },
      required: ['estado'],
    },
  })
  verificar(): { estado: 'ok' } {
    return { estado: 'ok' };
  }
}
