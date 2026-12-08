import { Global, Module } from '@nestjs/common';
import { CLIENTES } from '../../common/puertos.js';
import { AlcanceClientes } from './alcance.js';
import { ClientesController } from './clientes.controller.js';
import { ClientesService } from './clientes.service.js';
import { FichaService } from './linea-de-tiempo/ficha.service.js';

/** Spec 002, RF-1 a RF-3 y RF-6. Provee ClientesPort a la autenticación (CA-1.4). */
@Global()
@Module({
  controllers: [ClientesController],
  providers: [
    ClientesService,
    AlcanceClientes,
    FichaService,
    { provide: CLIENTES, useExisting: ClientesService },
  ],
  exports: [ClientesService, AlcanceClientes, CLIENTES],
})
export class ClientesModule {}
