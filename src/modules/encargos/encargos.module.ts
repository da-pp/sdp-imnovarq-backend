import { Module } from '@nestjs/common';
import { ProveedoresPuertosModule } from '../proveedores/puertos/proveedores-puertos.module.js';
import { EncargosPuertosModule } from './puertos/encargos-puertos.module.js';

/**
 * Spec 014 (plan §4): el encargo nace al validarse el anticipo (H1) y gestiona
 * la entrega, la instalación, los documentos, los pagos al proveedor y el
 * margen por moneda. Usa los proveedores por el puerto PROVEEDORES y las cuotas
 * por CUOTAS_PRESUPUESTO (cobros). Los controladores (`EncargosObraController`,
 * `EncargosTercerosController`, `DocumentosEncargoController`,
 * `PlanosEncargoTareaController`, `PagosProveedorEncargoController`, nombres
 * únicos por N-056), servicios y consumidores llegan con T009 a T011.
 */
@Module({
  imports: [ProveedoresPuertosModule, EncargosPuertosModule],
})
export class EncargosModule {}
