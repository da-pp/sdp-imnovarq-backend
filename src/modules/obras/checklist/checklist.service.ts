import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import type { ItemChecklist } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { tipoReal } from '../../archivos/tipos.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { hoyEnArgentina, masDias } from '../../cobros/disparadores/fechas.js';
import { AccesoObras, esCliente } from '../acceso.js';
import { COLA_OBRAS } from '../eventos.js';
import type { AltaItem, Completado, EdicionItem } from './esquemas.js';

export const TAMANO_MAXIMO_FOTO = 10 * 1024 * 1024;
/** CA-4.3: se recuerda 3 días antes y el día de la fecha límite. */
export const DIAS_AVISO_CHECKLIST = 3;
/** Estados de obra en los que el checklist ya no cambia. */
const FINALES = ['CANCELADA', 'CERRADA'];

export const CHECKLIST_COMPLETO = 'ChecklistCompletoPort';

/** CA-4.4: la 008 no libera la v1 del diseño de un ambiente con datos pendientes. */
export interface ChecklistCompletoPort {
  completo(obraId: string, ambiente: string): Promise<boolean>;
  /** 008 CA-2.2: qué falta, para listarlo al bloquear la liberación. */
  pendientes(
    obraId: string,
    ambiente: string,
  ): Promise<{ itemId: string; concepto: string }[]>;
}

export type ArchivoSubido = { originalname: string; buffer: Buffer };

const dia = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const aFecha = (d: string | null | undefined) =>
  d === undefined ? undefined : d === null ? null : new Date(`${d}T00:00:00Z`);

export const vistaItem = (i: ItemChecklist) => ({
  id: i.id,
  ambiente: i.ambiente,
  concepto: i.concepto,
  medidas: i.medidas,
  modelo: i.modelo,
  fechaLimite: dia(i.fechaLimite),
  estado: i.estado,
  foto: Boolean(i.fotoArchivoId),
  completadoEn: i.completadoEn?.toISOString() ?? null,
});

const ORDEN = [
  { ambiente: 'asc' },
  { createdAt: 'asc' },
  { id: 'asc' },
] as const;

/**
 * RF-4: el checklist de datos del cliente. La Arquitecta lo arma; el cliente
 * lo completa (sus contactos lo leen); el diseñador de la obra
 * lo lee. Administración no lo ve (matriz).
 */
@Injectable()
export class ChecklistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoObras,
    private readonly archivos: ArchivosService,
  ) {}

  async listar(u: UsuarioActual, obraId: string) {
    await this.acceso.obra(u, obraId);
    const items = await this.prisma.itemChecklist.findMany({
      where: { obraId },
      orderBy: [...ORDEN],
    });
    return items.map(vistaItem);
  }

  /** Solo la Arquitecta arma el checklist (el cliente tiene E para completarlo). */
  private async paraArmar(u: UsuarioActual, obraId: string) {
    const obra = await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    if (FINALES.includes(obra.estado))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'El checklist de una obra cancelada o cerrada no cambia',
      );
    return obra;
  }

  private async item(obraId: string, itemId: string) {
    const i = await this.prisma.itemChecklist.findFirst({
      where: { id: itemId, obraId },
    });
    if (!i) throw new ErrorNegocio('NO_ENCONTRADO');
    return i;
  }

  async alta(u: UsuarioActual, obraId: string, d: AltaItem) {
    await this.paraArmar(u, obraId);
    const datos = {
      ambiente: d.ambiente,
      concepto: d.concepto,
      medidas: d.medidas ?? null,
      modelo: d.modelo ?? null,
      fechaLimite: d.fechaLimite ?? null,
    };
    return altaIdempotente({
      id: d.id,
      buscar: (id) => this.prisma.itemChecklist.findUnique({ where: { id } }),
      igual: (i) =>
        i.obraId === obraId &&
        mismoCuerpo(datos, {
          ambiente: i.ambiente,
          concepto: i.concepto,
          medidas: i.medidas,
          modelo: i.modelo,
          fechaLimite: dia(i.fechaLimite),
        }),
      publicar: vistaItem,
      crear: async () =>
        vistaItem(
          await this.prisma.itemChecklist.create({
            data: {
              ...(d.id ? { id: d.id } : {}),
              obraId,
              ...datos,
              fechaLimite: aFecha(datos.fechaLimite),
            },
          }),
        ),
    });
  }

  async editar(
    u: UsuarioActual,
    obraId: string,
    itemId: string,
    d: EdicionItem,
  ) {
    await this.paraArmar(u, obraId);
    await this.item(obraId, itemId);
    const i = await this.prisma.itemChecklist.update({
      where: { id: itemId },
      data: {
        ...d,
        fechaLimite: aFecha(d.fechaLimite),
        // Con otra fecha límite se vuelve a avisar.
        ...(d.fechaLimite !== undefined
          ? { recordatorioPrevioEn: null, recordatorioDiaEn: null }
          : {}),
      },
    });
    return vistaItem(i);
  }

  async quitar(u: UsuarioActual, obraId: string, itemId: string) {
    await this.paraArmar(u, obraId);
    const i = await this.item(obraId, itemId);
    // Constitución IV: lo que cargó el cliente no se borra.
    if (i.estado === 'COMPLETO')
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'El cliente ya completó este ítem: no se quita',
      );
    await this.prisma.itemChecklist.delete({ where: { id: i.id } });
  }

  /** CA-4.2: el cliente carga medidas, modelo y una foto opcional. */
  async completar(
    u: UsuarioActual,
    obraId: string,
    itemId: string,
    d: Completado,
    foto: ArchivoSubido | undefined,
  ) {
    const obra = await this.acceso.obra(u, obraId);
    if (!esCliente(u)) throw new ErrorNegocio('SIN_PERMISO');
    // Los contactos no llegan acá: la matriz solo les deja editar comprobantes (001/RF-8, N-016).
    if (FINALES.includes(obra.estado))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'El checklist de una obra cancelada o cerrada no cambia',
      );
    await this.item(obraId, itemId);
    let fotoArchivoId: string | undefined;
    if (foto) {
      const mime = tipoReal(foto.buffer);
      if (
        !mime ||
        !mime.startsWith('image/') ||
        foto.buffer.length > TAMANO_MAXIMO_FOTO
      )
        throw new ErrorNegocio(
          'ARCHIVO_INVALIDO',
          'La foto tiene que ser una imagen de hasta 10 MB',
        );
      fotoArchivoId = (
        await this.archivos.registrar({
          entidad: 'item-checklist',
          entidadId: itemId,
          nombre: foto.originalname || 'foto',
          mime,
          contenido: foto.buffer,
          subidoPorId: u.id,
        })
      ).id;
    }
    const i = await this.prisma.itemChecklist.update({
      where: { id: itemId },
      data: {
        ...(d.medidas !== undefined ? { medidas: d.medidas } : {}),
        ...(d.modelo !== undefined ? { modelo: d.modelo } : {}),
        ...(fotoArchivoId ? { fotoArchivoId } : {}),
        estado: 'COMPLETO',
        completadoPor: u.id,
        completadoEn: new Date(),
      },
    });
    return vistaItem(i);
  }

  async foto(u: UsuarioActual, obraId: string, itemId: string) {
    await this.acceso.obra(u, obraId);
    const i = await this.item(obraId, itemId);
    if (!i.fotoArchivoId)
      throw new ErrorNegocio('NO_ENCONTRADO', 'El ítem no tiene foto');
    return this.archivos.contenido(i.fotoArchivoId);
  }
}

/** CA-4.4: un ambiente está completo si no le queda ningún ítem pendiente. */
@Injectable()
export class ChecklistCompleto implements ChecklistCompletoPort {
  constructor(private readonly prisma: PrismaService) {}

  async completo(obraId: string, ambiente: string): Promise<boolean> {
    return (await this.pendientes(obraId, ambiente)).length === 0;
  }

  async pendientes(obraId: string, ambiente: string) {
    return (
      await this.prisma.itemChecklist.findMany({
        where: { obraId, ambiente, estado: 'PENDIENTE' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, concepto: true },
      })
    ).map((i) => ({ itemId: i.id, concepto: i.concepto }));
  }
}

export type AmbitoObras = { obraIds?: string[] };
type Cuando = 'PREVIO' | 'DIA';

/** Columna que marca el aviso ya enviado de cada momento (T033). */
const MARCA = {
  PREVIO: 'recordatorioPrevioEn',
  DIA: 'recordatorioDiaEn',
} as const;

/**
 * CA-4.3: barrido diario (8 de Argentina) que recuerda al cliente los ítems
 * pendientes que vencen en 3 días o hoy; un aviso por obra y momento.
 */
@Injectable()
export class RecordatoriosChecklist implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(COLA_OBRAS) private readonly cola: Queue,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.cola.upsertJobScheduler(
      'recordatorios-checklist',
      { pattern: '0 8 * * *', tz: 'America/Argentina/Buenos_Aires' },
      {
        name: 'recordatorios-checklist',
        opts: { removeOnComplete: true, removeOnFail: 100 },
      },
    );
  }

  /** El trabajo de la cola: usa el reloj del momento en que corre. */
  correr(): Promise<number> {
    return this.recordar(this.reloj.ahora());
  }

  async recordar(ahora: Date, ambito: AmbitoObras = {}): Promise<number> {
    const hoy = hoyEnArgentina(ahora);
    const fechas: [Cuando, Date][] = [
      ['PREVIO', masDias(hoy, DIAS_AVISO_CHECKLIST)],
      ['DIA', hoy],
    ];
    let enviados = 0;
    for (const [cuando, fechaLimite] of fechas) {
      const items = await this.prisma.itemChecklist.findMany({
        where: {
          estado: 'PENDIENTE',
          fechaLimite,
          [MARCA[cuando]]: null,
          obra: {
            estado: { notIn: ['CANCELADA', 'CERRADA'] },
            ...(ambito.obraIds ? { id: { in: ambito.obraIds } } : {}),
          },
        },
        orderBy: [...ORDEN],
        include: {
          obra: {
            select: {
              id: true,
              nombre: true,
              cliente: {
                select: {
                  nombre: true,
                  email: true,
                  usuario: { select: { email: true } },
                },
              },
            },
          },
        },
      });
      const porObra = new Map<string, typeof items>();
      for (const i of items)
        porObra.set(i.obraId, [...(porObra.get(i.obraId) ?? []), i]);
      for (const candidatos of porObra.values()) {
        const { obra } = candidatos[0];
        const para = obra.cliente.usuario?.email ?? obra.cliente.email;
        if (!para) continue;
        // Se reserva antes de enviar: dos barridos a la vez no avisan dos veces.
        const lista = [];
        for (const i of candidatos) {
          const { count } = await this.prisma.itemChecklist.updateMany({
            where: { id: i.id, [MARCA[cuando]]: null },
            data: { [MARCA[cuando]]: ahora },
          });
          if (count === 1) lista.push(i);
        }
        if (!lista.length) continue;
        await this.notificador.enviar({
          tipo: 'CHECKLIST_RECORDATORIO',
          para,
          datos: {
            obraId: obra.id,
            nombre: obra.nombre,
            destinatario: obra.cliente.nombre,
            cuando,
            fechaLimite: dia(fechaLimite),
            items: lista.map((i) => ({
              ambiente: i.ambiente,
              concepto: i.concepto,
            })),
          },
        });
        enviados++;
      }
    }
    return enviados;
  }
}

@Processor(COLA_OBRAS)
export class TrabajosObras extends WorkerHost {
  private readonly log = new Logger(TrabajosObras.name);

  constructor(private readonly recordatorios: RecordatoriosChecklist) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'recordatorios-checklist') {
      await this.recordatorios.correr();
      return;
    }
    this.log.warn(`Trabajo desconocido: ${job.name}`);
  }
}
