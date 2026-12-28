import { Module } from '@nestjs/common';
import { CobrosPuertosModule } from '../cobros/puertos/cobros-puertos.module.js';
import { ObrasModule } from '../obras/obras.module.js';
import { ProveedoresPuertosModule } from '../proveedores/puertos/proveedores-puertos.module.js';
import { AccesoEncargos } from './acceso.js';
import { ActivacionEncargos } from './activacion/activacion.service.js';
import { AvisosEncargos } from './avisos/avisos.service.js';
import { EncargosObraController } from './encargos/encargos-obra.controller.js';
import { EncargosTercerosController } from './encargos/encargos.controller.js';
import { EncargosService } from './encargos/encargos.service.js';
import { EncargosPuertosModule } from './puertos/encargos-puertos.module.js';

/**
 * Spec 014 (plan §4): el encargo nace al validarse el anticipo (H1) y gestiona
 * la entrega, la instalación, los documentos, los pagos al proveedor y el
 * margen por moneda. Usa los proveedores por el puerto PROVEEDORES, las cuotas
 * por CUOTAS_PRESUPUESTO (cobros) y el alcance de la obra de la 005. Nombres
 * de controladores únicos (N-056). La entrega, la instalación, los documentos
 * y los pagos al proveedor llegan con T010 y T011.
 */
@Module({
  imports: [
    ProveedoresPuertosModule,
    CobrosPuertosModule,
    EncargosPuertosModule,
    ObrasModule,
  ],
  controllers: [EncargosObraController, EncargosTercerosController],
  providers: [
    AccesoEncargos,
    EncargosService,
    ActivacionEncargos,
    AvisosEncargos,
  ],
})
export class EncargosModule {}
