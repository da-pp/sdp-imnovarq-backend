// Escribe openapi.json en la raíz del repo: `npm run openapi:exportar`.
// La web genera su cliente desde ese archivo (sdp-imnovarq-web: npm run api:generar).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { crearDocumentoOpenApi } from '../common/openapi.js';
import { PREFIJO_API } from '../configurar-app.js';

// preview: arma el grafo de módulos sin instanciar proveedores (no conecta a la base).
const app = await NestFactory.create(AppModule, {
  preview: true,
  logger: false,
});
app.setGlobalPrefix(PREFIJO_API);
const documento = crearDocumentoOpenApi(app, PREFIJO_API);
const destino = join(import.meta.dirname, '..', '..', 'openapi.json');
writeFileSync(destino, `${JSON.stringify(documento, null, 2)}\n`);
console.log(
  `OpenAPI escrito en ${destino} (${Object.keys(documento.paths).length} rutas)`,
);
await app.close();
