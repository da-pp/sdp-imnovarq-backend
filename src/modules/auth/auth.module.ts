import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { tipar } from '../../config/configuracion.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AutenticacionGuard } from './autenticacion.guard.js';
import { DosfaService } from './dosfa.service.js';
import { IntentosService } from './intentos.service.js';
import { JwtStrategy } from './jwt.strategy.js';
import { RecuperacionService } from './recuperacion.service.js';
import { TokensService } from './tokens.service.js';

@Module({
  imports: [
    PassportModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: tipar(config).get('JWT_ACCESS_SECRET', { infer: true }),
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    TokensService,
    IntentosService,
    DosfaService,
    RecuperacionService,
    JwtStrategy,
    AutenticacionGuard,
  ],
  exports: [
    AuthService,
    TokensService,
    DosfaService,
    RecuperacionService,
    AutenticacionGuard,
  ],
})
export class AuthModule {}
