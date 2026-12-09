// N-009: vuelve a encolar eventos descartados del outbox.
//   npm run outbox:reprocesar -- --topico cobros.sena-validada
//   npm run outbox:reprocesar -- --id <id> [--id <id> …]
// Los consumidores no repiten trabajo (inbox por consumidor), así que es seguro.
import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { ReprocesoDescartes } from '../infraestructura/descartes.js';

const { values } = parseArgs({
  options: {
    topico: { type: 'string' },
    id: { type: 'string', multiple: true },
  },
});
const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
try {
  const n = await app
    .get(ReprocesoDescartes)
    .reprocesar({ topico: values.topico, ids: values.id });
  console.log(`Reencolados: ${n}`);
} finally {
  await app.close();
}
