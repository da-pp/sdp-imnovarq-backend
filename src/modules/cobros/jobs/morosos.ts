import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Param,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { Devuelve, Errores } from '../../../common/openapi/documentar.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { IdPipe } from '../../../common/validacion/id.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { Actual, type UsuarioActual } from '../../auth/sesion-actual.js';
import { Requiere } from '../../permisos/requiere.js';
import { hoyEnArgentina } from '../disparadores/fechas.js';
import * as respuestas from '../respuestas.js';
import {
  vistaCuota,
  CAMPOS_NOMBRE_CLIENTE,
  vistaClienteEnLista,
} from '../vistas.js';
import { BarridoCobros } from './barrido.service.js';

const DIA = 86_400_000;
const esCliente = (u: UsuarioActual) =>
  u.perfil === 'CLIENTE' || u.perfil === 'CONTACTO';

/** CA-8.2 y CA-8.3: la lista de morosos y el recordatorio manual, para el estudio. */
@Injectable()
export class MorososService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly barrido: BarridoCobros,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  async listar(u: UsuarioActual) {
    if (esCliente(u)) throw new ErrorNegocio('SIN_PERMISO');
    const hoy = hoyEnArgentina(this.reloj.ahora()).getTime();
    const cuotas = await this.prisma.cuota.findMany({
      where: { estado: 'VENCIDA' },
      orderBy: [{ fechaPrevista: 'asc' }, { id: 'asc' }],
      take: 1000,
      include: {
        presupuesto: {
          select: {
            id: true,
            numero: true,
            version: true,
            objeto: true,
            cliente: { select: CAMPOS_NOMBRE_CLIENTE },
          },
        },
      },
    });
    return cuotas.map(({ presupuesto: p, ...c }) => ({
      cuota: vistaCuota(c),
      diasDeAtraso: c.fechaPrevista
        ? Math.round((hoy - c.fechaPrevista.getTime()) / DIA)
        : 0,
      presupuesto: {
        id: p.id,
        codigo: `${p.numero}-v${p.version}`,
        objeto: p.objeto,
      },
      cliente: vistaClienteEnLista(p.cliente),
    }));
  }

  async recordar(cuotaId: string): Promise<void> {
    const c = await this.prisma.cuota.findUnique({
      where: { id: cuotaId },
      select: { estado: true },
    });
    if (!c) throw new ErrorNegocio('NO_ENCONTRADO');
    if (c.estado === 'PROGRAMADA')
      throw new ErrorNegocio('CUOTA_NO_HABILITADA');
    if (c.estado !== 'HABILITADA' && c.estado !== 'VENCIDA')
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'La cuota ya está pagada o en validación',
      );
    await this.barrido.enviarRecordatorio(cuotaId, 'MANUAL');
  }
}

const id = new IdPipe();

@ApiTags('cobros')
@Controller()
export class MorososController {
  constructor(private readonly morosos: MorososService) {}

  @Get('morosos')
  @Requiere('comprobantes-recibos', 'LEER')
  @Devuelve(respuestas.morosos)
  @ApiOperation({
    summary:
      'Cuotas vencidas sin pago con cliente, obra, días de atraso y monto (CA-8.2); solo el estudio',
  })
  listar(@Actual() u: UsuarioActual) {
    return this.morosos.listar(u);
  }

  @Post('cuotas/:id/recordar')
  @HttpCode(204)
  @Requiere('comprobantes-recibos', 'APROBAR')
  @Errores('NO_ENCONTRADO', 'CUOTA_NO_HABILITADA', 'TRANSICION_INVALIDA')
  @ApiOperation({
    summary:
      'Manda al cliente un recordatorio de la cuota habilitada o vencida (CA-8.3)',
  })
  async recordar(@Param('id', id) cuotaId: string): Promise<void> {
    await this.morosos.recordar(cuotaId);
  }
}
