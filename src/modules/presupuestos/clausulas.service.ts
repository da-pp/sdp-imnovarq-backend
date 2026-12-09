import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { exigirVariables } from '../catalogo/plantillas/plantillas.service.js';
import { tomarBorrador } from './carga.js';
import { EnvioService } from './envio/envio.service.js';
import { PresupuestosService } from './presupuestos.service.js';
import { clausulasResueltas } from './vistas/arquitecta.js';

const texto = (max: number) => z.string().trim().min(1).max(max);

/** CA-4.3: de la biblioteca (opcionalmente editada) o propia del presupuesto. */
export const clausulasPresupuesto = z.strictObject({
  clausulas: z
    .array(
      z
        .strictObject({
          clausulaId: z.uuid().optional(),
          titulo: texto(200).optional(),
          texto: texto(5000).optional(),
        })
        .refine((c) => c.clausulaId || (c.titulo && c.texto), {
          message: 'una cláusula propia lleva título y texto',
        }),
    )
    .max(100),
});
export type ClausulasPresupuesto = z.output<typeof clausulasPresupuesto>;

/** Cláusulas de cada presupuesto: copia de la biblioteca, nunca referencia viva. */
@Injectable()
export class ClausulasPresupuestoService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly presupuestos: PresupuestosService,
    private readonly envio: EnvioService,
  ) {}

  /** Al enviar: todas las variables con valor y el texto congelado. */
  onModuleInit() {
    this.envio.antesDeEnviar.push(async (tx, p) => {
      const resueltas = clausulasResueltas(p);
      const faltan = [...new Set(resueltas.flatMap((c) => c.faltan))];
      if (faltan.length)
        throw new ErrorNegocio(
          'VARIABLES_SIN_VALOR',
          `Completá: ${faltan.map((v) => `{${v}}`).join(', ')}`,
          { variables: faltan },
        );
      for (const c of resueltas)
        await tx.clausulaPresupuesto.update({
          where: {
            presupuestoId_orden: { presupuestoId: p.id, orden: c.orden },
          },
          data: { textoFinal: c.textoFinal },
        });
    });
  }

  /** Reemplaza la lista: agregar, quitar, reordenar y editar (CA-4.3). */
  async reemplazar(presupuestoId: string, d: ClausulasPresupuesto) {
    exigirVariables(...d.clausulas.flatMap((c) => [c.titulo, c.texto]));
    return this.prisma.$transaction(async (tx) => {
      await tomarBorrador(tx, presupuestoId);
      const ids = [
        ...new Set(
          d.clausulas.flatMap((c) => (c.clausulaId ? [c.clausulaId] : [])),
        ),
      ];
      const biblioteca = new Map(
        (await tx.clausula.findMany({ where: { id: { in: ids } } })).map(
          (c) => [c.id, c],
        ),
      );
      if (biblioteca.size !== ids.length)
        throw new ErrorNegocio('NO_ENCONTRADO');
      await tx.clausulaPresupuesto.deleteMany({ where: { presupuestoId } });
      if (d.clausulas.length)
        await tx.clausulaPresupuesto.createMany({
          data: d.clausulas.map((c, orden) => {
            const b = c.clausulaId ? biblioteca.get(c.clausulaId) : undefined;
            const t = c.texto ?? b!.texto;
            return {
              presupuestoId,
              orden,
              clausulaId: c.clausulaId ?? null,
              titulo: c.titulo ?? b!.titulo,
              texto: t,
              textoFinal: t,
            };
          }),
        });
      return this.presupuestos.vista(presupuestoId, tx);
    });
  }
}
