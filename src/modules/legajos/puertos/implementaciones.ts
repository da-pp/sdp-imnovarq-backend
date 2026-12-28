// Spec 010, T019 (plan §6.4): implementaciones reales de los puertos que la 010
// cumple para otras specs. Solo dependen de Prisma y del reloj (globales):
// LegajosPuertosModule e InfraestructuraModule las proveen sin ciclos.
import { Inject, Injectable } from '@nestjs/common';
import {
  type LegajosPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { aDia, aDiaONull } from '../../cronograma/dias.js';
import type { HabilitacionContratistaPort } from '../../tareas/puertos/puertos.js';
import { revocarCredenciales } from '../credenciales/revocacion.js';
import { type Habilitacion, habilitacion } from '../dominio/habilitacion.js';
import { hoyDe } from '../vistas.js';

/** Sin legajo (cuenta que todavía no lo tiene): no habilitado. */
const SIN_LEGAJO: Habilitacion = {
  ok: false,
  verificado: true,
  motivo: 'LEGAJO_INCOMPLETO',
  motivos: ['LEGAJO_INCOMPLETO'],
};

const INCLUDE = {
  usuario: { select: { telefono: true } },
  _count: { select: { gremios: true } },
  documentos: {
    where: { actual: true, ayudanteId: null },
    select: { tipo: true, vencimiento: true },
  },
} satisfies Prisma.LegajoInclude;

/**
 * HABILITACION_CONTRATISTA (007 asignación, 006 Gantt): legajo completo y los
 * tres documentos vigentes hoy y en `fecha` (CA-1.3, H5–H7). `verificado`
 * siempre es true.
 */
@Injectable()
export class HabilitacionContratistaReal implements HabilitacionContratistaPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  async habilitado(usuarioId: string, fecha: string): Promise<Habilitacion> {
    return (await this.habilitados([usuarioId], fecha)).get(usuarioId)!;
  }

  async habilitados(
    usuarioIds: readonly string[],
    fecha: string,
  ): Promise<Map<string, Habilitacion>> {
    const ids = [...new Set(usuarioIds)];
    const res = new Map<string, Habilitacion>(
      ids.map((id) => [id, SIN_LEGAJO]),
    );
    if (!ids.length) return res;
    const hoy = hoyDe(this.reloj);
    const legajos = await this.prisma.legajo.findMany({
      where: { usuarioId: { in: ids } },
      include: INCLUDE,
    });
    for (const l of legajos)
      res.set(
        l.usuarioId,
        habilitacion(
          {
            dni: l.dni,
            fechaNacimiento: aDiaONull(l.fechaNacimiento),
            fotoArchivoId: l.fotoArchivoId,
            telefono: l.usuario.telefono,
            cuit: l.cuit,
            condicionIva: l.condicionIva,
            banco: l.banco,
            cbu: l.cbu,
            aliasCbu: l.aliasCbu,
            cantidadGremios: l._count.gremios,
            zona: l.zona,
            cantidadAyudantes: l.cantidadAyudantes,
          },
          l.documentos.map((d) => ({
            tipo: d.tipo,
            vencimiento: aDia(d.vencimiento),
          })),
          fecha,
          hoy,
        ),
      );
    return res;
  }

  /**
   * CA-1.3, H4: los contratistas con el rubro entre sus gremios, más los que
   * todavía no cargaron gremios (o no tienen legajo), que la habilitación
   * marca como no habilitados. Sin rubro: null (todos los activos).
   */
  async delGremio(rubroId: string | null): Promise<Set<string> | null> {
    if (!rubroId) return null;
    const us = await this.prisma.usuario.findMany({
      where: {
        perfil: 'CONTRATISTA',
        OR: [
          { legajo: null },
          { legajo: { gremios: { none: {} } } },
          { legajo: { gremios: { some: { rubroId } } } },
        ],
      },
      select: { id: true },
    });
    return new Set(us.map((u) => u.id));
  }
}

/** LEGAJOS (001): legajo vacío en el alta y revocación de credenciales en la baja. */
@Injectable()
export class LegajosReal implements LegajosPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Regla 4, CA-1.4: contratistas y diseñadores; idempotente. */
  async crearVacio(usuarioId: string): Promise<void> {
    await this.prisma.legajo.upsert({
      where: { usuarioId },
      update: {},
      create: { usuarioId },
    });
  }

  /**
   * CA-7.2: en la transacción de la baja se revocan la credencial activa del
   * contratista y las de sus ayudantes, cada una auditada.
   */
  async alDarDeBaja(
    usuarioId: string,
    tx: Prisma.TransactionClient,
    autorId?: string,
  ): Promise<void> {
    await revocarCredenciales(
      tx,
      this.auditoria,
      {
        OR: [{ usuarioId }, { ayudante: { contratistaLegajo: { usuarioId } } }],
      },
      {
        motivo: 'Baja del contratista',
        autorId: autorId ?? null,
        ahora: this.reloj.ahora(),
      },
    );
  }
}
