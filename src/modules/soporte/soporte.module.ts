import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { SoporteController } from './soporte.controller.js';
import { SoporteService } from './soporte.service.js';

@Module({
  imports: [AuthModule],
  controllers: [SoporteController],
  providers: [SoporteService],
})
export class SoporteModule {}
