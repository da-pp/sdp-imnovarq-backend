import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { CobrosPuertosModule } from '../cobros/puertos/cobros-puertos.module.js';
import { ObrasModule } from '../obras/obras.module.js';
import { ProveedoresPuertosModule } from '../proveedores/puertos/proveedores-puertos.module.js';
import { AccesoEncargos } from './acceso.js';
import { ActivacionEncargos } from './activacion/activacion.service.js';
import {
  COLA_ENCARGOS,
  ReconciliacionEncargos,
  TrabajosEncargos,
} from './activacion/reconciliacion.service.js';
import { RegistroArchivosEncargos } from './archivos/registro.js';
import { AvisosEncargos } from './avisos/avisos.service.js';
import { DocumentosEncargoController } from './documentos/documentos-encargo.controller.js';
import { DocumentosEncargos } from './documentos/documentos.service.js';
import { PlanosEncargoTareaController } from './documentos/planos-tarea.controller.js';
import { EncargosObraController } from './encargos/encargos-obra.controller.js';
import { EncargosTercerosController } from './encargos/encargos.controller.js';
import { EncargosService } from './encargos/encargos.service.js';
import { PagosProveedorEncargoController } from './pagos/pagos-proveedor.controller.js';
import { PagosProveedorEncargos } from './pagos/pagos.service.js';
import { EncargosPuertosModule } from './puertos/encargos-puertos.module.js';

/**
 * Spec 014 (plan §4): el encargo nace al validarse el anticipo (H1) y gestiona
 * la entrega, la instalación, los documentos, los pagos al proveedor y el
 * margen por moneda. Usa los proveedores por el puerto PROVEEDORES, las cuotas
 * por CUOTAS_PRESUPUESTO (cobros), el alcance de la obra de la 005 y los
 * archivos por tus. Nombres de controladores únicos (N-056).
 */
@Module({
  imports: [
    ProveedoresPuertosModule,
    CobrosPuertosModule,
    EncargosPuertosModule,
    ObrasModule,
    ArchivosModule,
    BullModule.registerQueue({ name: COLA_ENCARGOS }),
  ],
  controllers: [
    EncargosObraController,
    EncargosTercerosController,
    DocumentosEncargoController,
    PlanosEncargoTareaController,
    PagosProveedorEncargoController,
  ],
  providers: [
    AccesoEncargos,
    EncargosService,
    ActivacionEncargos,
    ReconciliacionEncargos,
    TrabajosEncargos,
    AvisosEncargos,
    RegistroArchivosEncargos,
    DocumentosEncargos,
    PagosProveedorEncargos,
  ],
})
export class EncargosModule {}
