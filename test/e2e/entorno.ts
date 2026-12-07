// Corre en cada worker antes de los tests: la app lee estas URLs al importar AppModule.
import { inject } from 'vitest';

process.env.DATABASE_URL = inject('DATABASE_URL');
process.env.REDIS_URL = inject('REDIS_URL');
