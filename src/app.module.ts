import { Module } from '@nestjs/common';
import { ConfiguracionModule } from './config/configuracion.module.js';
import { SaludModule } from './modules/salud/salud.module.js';

@Module({
  imports: [ConfiguracionModule, SaludModule],
})
export class AppModule {}
