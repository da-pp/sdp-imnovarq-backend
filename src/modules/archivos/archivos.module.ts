import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import {
  ArchivosController,
  SubidasController,
} from './archivos.controller.js';
import { ArchivosService, COLA_ARCHIVOS } from './archivos.service.js';
import { ArchivosProcesador } from './miniaturas.processor.js';
import { RegistroEntidadesArchivo } from './registro.js';
import { SubidasTus } from './subidas.js';

/** Spec 002 (plan §5): tabla común de archivos, subida reanudable y miniaturas. */
@Module({
  imports: [BullModule.registerQueue({ name: COLA_ARCHIVOS })],
  // Subidas antes: su ruta es más específica que archivos/:id.
  controllers: [SubidasController, ArchivosController],
  providers: [
    ArchivosService,
    RegistroEntidadesArchivo,
    SubidasTus,
    ArchivosProcesador,
  ],
  exports: [ArchivosService, RegistroEntidadesArchivo],
})
export class ArchivosModule implements OnModuleInit {
  constructor(@InjectQueue(COLA_ARCHIVOS) private readonly cola: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.cola.upsertJobScheduler(
      'limpiar-subidas',
      { every: 3_600_000 },
      { name: 'limpiar-subidas', opts: { removeOnComplete: true } },
    );
  }
}
