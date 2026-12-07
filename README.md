# sdp-imnovarq-backend

API de Innovarq (NestJS 12, ESM). Las specs, planes y tareas viven en `sdp-imnovarq-sdd`.

## Requisitos
- Node 24 (`.nvmrc`) y Docker.
- Copiar `.env.example` a `.env` y poner un `JWT_ACCESS_SECRET` propio (32 caracteres o más).

## Arranque
```bash
npm install            # también genera el cliente de Prisma
npm run db:levantar    # PostgreSQL 17 y Redis 8 (docker-compose.yml)
npx prisma migrate deploy
npx prisma db seed     # matriz de permisos y cuenta de Sis (SEED_SIS_* en .env)
npm run start:dev      # http://localhost:3001/api/v1
```

## Comandos
| Comando | Qué hace |
|---|---|
| `npm test` | Tests unitarios (Vitest, `src/**/*.spec.ts`) |
| `npm run test:e2e` | Tests e2e con Supertest contra PostgreSQL y Redis reales (Testcontainers, requiere Docker) |
| `npm run lint` · `npm run typecheck` | oxlint y TypeScript |
| `npm run build` | Compila a `dist/` |
| `npm run db:migrar` | `prisma migrate dev` y regenera el cliente |
| `npx prisma db seed` | Carga la matriz de permisos de base y la cuenta inicial de Sis; se puede repetir |
| `npm run openapi:exportar` | Escribe `openapi.json` (lo usa la web: `npm run api:generar`) |

## Convenciones
- Prefijo `/api/v1`. Contrato en `/api/openapi.json` y documentación en `/api/docs`. Las rutas del contrato son relativas al servidor `/api/v1`.
- Errores RFC 9457 (`application/problem+json`) con `codigo` estable. Los códigos están en `src/common/errores/codigos.ts`; para un error de negocio se lanza `new ErrorNegocio('CODIGO', 'detalle')`.
- Validación con Zod: `@Body({ schema })`. Si falla, responde 400 `VALIDACION` con `errores: [{ campo, mensaje }]`.
- Configuración validada al arrancar (`src/config/entorno.ts`): si falta una variable, la API no levanta.

## CI
`.github/workflows/ci.yml`: formato, lint, tipos, unitarios y build. También falla si `openapi.json` no coincide con el código (hay que correr `npm run openapi:exportar` y commitear). Los e2e corren en un job aparte con Testcontainers.
