import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // PostgreSQL y Redis reales con Testcontainers (requiere Docker).
    globalSetup: ['./test/e2e/contenedores.ts'],
    setupFiles: ['./test/e2e/entorno.ts'],
    hookTimeout: 120_000,
    // Una sola base compartida: los archivos corren de a uno.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      JWT_ACCESS_SECRET: 'secreto-de-tests-con-al-menos-32-caracteres',
    },
  },
});
