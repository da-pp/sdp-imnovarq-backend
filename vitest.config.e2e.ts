import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Entorno mínimo válido para levantar la app; los e2e con base real usan Testcontainers.
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://innovarq:innovarq@localhost:5432/innovarq',
      REDIS_URL: 'redis://localhost:6379',
      JWT_ACCESS_SECRET: 'secreto-de-tests-con-al-menos-32-caracteres',
    },
  },
});
