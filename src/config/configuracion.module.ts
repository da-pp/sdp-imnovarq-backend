import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { type Entorno, validarEntorno } from './entorno.js';

/** ConfigService con las claves y tipos de `Entorno`, siempre definidas. */
export type ConfigTipada = ConfigService<Entorno, true>;

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validarEntorno,
    }),
  ],
})
export class ConfiguracionModule {}

/** Vista tipada del ConfigService inyectado por clase. */
export const tipar = (config: ConfigService): ConfigTipada =>
  config as unknown as ConfigTipada;
