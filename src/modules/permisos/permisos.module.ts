import { Global, Module } from '@nestjs/common';
import { PermisosController } from './permisos.controller.js';
import { PermisosGuard } from './permisos.guard.js';
import { PermisosService } from './permisos.service.js';

@Global()
@Module({
  controllers: [PermisosController],
  providers: [PermisosService, PermisosGuard],
  exports: [PermisosService, PermisosGuard],
})
export class PermisosModule {}
