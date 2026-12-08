import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ContactosExternosController } from './contactos-externos/contactos-externos.controller.js';
import { ContactosAdicionalesController } from './contactos-adicionales/contactos-adicionales.controller.js';
import { ContactosAdicionalesService } from './contactos-adicionales/contactos-adicionales.service.js';
import { CLIENTES } from '../../common/puertos.js';
import { AlcanceClientes } from './alcance.js';
import { ClientesController } from './clientes.controller.js';
import { ClientesService } from './clientes.service.js';
import { FichaService } from './linea-de-tiempo/ficha.service.js';

/** Spec 002, RF-1 a RF-3 y RF-6. Provee ClientesPort a la autenticación (CA-1.4). */
@Global()
@Module({
  imports: [AuthModule],
  controllers: [
    ClientesController,
    ContactosAdicionalesController,
    ContactosExternosController,
  ],
  providers: [
    ClientesService,
    AlcanceClientes,
    FichaService,
    ContactosAdicionalesService,
    { provide: CLIENTES, useExisting: ClientesService },
  ],
  exports: [ClientesService, AlcanceClientes, CLIENTES],
})
export class ClientesModule {}
