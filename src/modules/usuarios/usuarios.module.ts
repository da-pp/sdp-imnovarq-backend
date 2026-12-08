import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CuentaClienteController } from './cuenta-cliente.controller.js';
import { UsuariosController } from './usuarios.controller.js';
import { UsuariosService } from './usuarios.service.js';
import { YoController } from './yo.controller.js';
import { YoService } from './yo.service.js';

@Module({
  imports: [AuthModule],
  controllers: [UsuariosController, YoController, CuentaClienteController],
  providers: [UsuariosService, YoService],
})
export class UsuariosModule {}
