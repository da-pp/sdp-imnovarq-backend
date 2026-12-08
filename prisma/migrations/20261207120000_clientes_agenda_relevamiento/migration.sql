-- CreateEnum
CREATE TYPE "tipo_cliente" AS ENUM ('PERSONA', 'EMPRESA');

-- CreateEnum
CREATE TYPE "estado_cliente" AS ENUM ('POTENCIAL', 'ACTIVO', 'INACTIVO');

-- CreateEnum
CREATE TYPE "tipo_documento" AS ENUM ('DNI', 'CUIT');

-- CreateEnum
CREATE TYPE "condicion_iva" AS ENUM ('CONSUMIDOR_FINAL', 'MONOTRIBUTO', 'RESPONSABLE_INSCRIPTO', 'EXENTO');

-- CreateEnum
CREATE TYPE "motivo_cita" AS ENUM ('PRIMERA_REUNION', 'RELEVAMIENTO', 'PRESENTACION_PRESUPUESTO', 'OTRO');

-- CreateEnum
CREATE TYPE "estado_cita" AS ENUM ('AGENDADA', 'REALIZADA', 'CANCELADA', 'REPROGRAMADA');

-- CreateEnum
CREATE TYPE "tipo_inmueble" AS ENUM ('DEPARTAMENTO', 'CASA', 'OFICINA', 'LOCAL');

-- CreateEnum
CREATE TYPE "tipo_ambiente" AS ENUM ('COCINA', 'BANO', 'DORMITORIO', 'LIVING', 'OFICINA', 'OTRO');

-- CreateEnum
CREATE TYPE "estado_conexion_google" AS ENUM ('CONECTADA', 'CON_ERROR');

-- CreateTable
CREATE TABLE "clientes" (
    "id" UUID NOT NULL,
    "tipo" "tipo_cliente" NOT NULL DEFAULT 'PERSONA',
    "nombre" TEXT NOT NULL,
    "apellido" TEXT NOT NULL,
    "razon_social" TEXT,
    "tipo_documento" "tipo_documento",
    "documento" TEXT,
    "condicion_iva" "condicion_iva",
    "email" CITEXT,
    "telefono_e164" TEXT,
    "foto_key" TEXT,
    "como_conocio" TEXT,
    "canal_preferido" TEXT,
    "horario_contacto" TEXT,
    "estado" "estado_cliente" NOT NULL DEFAULT 'POTENCIAL',
    "motivo_inactivacion" TEXT,
    "usuario_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "clientes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contactos_externos" (
    "id" UUID NOT NULL,
    "cliente_id" UUID,
    "obra_id" UUID,
    "nombre" TEXT NOT NULL,
    "rol" TEXT,
    "telefono" TEXT,
    "email" CITEXT,
    "notas" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "contactos_externos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "citas" (
    "id" UUID NOT NULL,
    "cliente_id" UUID NOT NULL,
    "inicio" TIMESTAMPTZ(3) NOT NULL,
    "duracion_min" INTEGER NOT NULL,
    "lugar" TEXT,
    "link" TEXT,
    "motivo" "motivo_cita" NOT NULL,
    "estado" "estado_cita" NOT NULL DEFAULT 'AGENDADA',
    "motivo_cancelacion" TEXT,
    "cita_anterior_id" UUID,
    "google_event_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "citas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "relevamientos" (
    "id" UUID NOT NULL,
    "cliente_id" UUID NOT NULL,
    "cita_id" UUID,
    "direccion" TEXT NOT NULL,
    "tipo_inmueble" "tipo_inmueble",
    "piso" TEXT,
    "ascensor" BOOLEAN,
    "superficie_total" DECIMAL(10,2),
    "superficie_intervenir" DECIMAL(10,2),
    "estructura" TEXT,
    "estado_previo" TEXT,
    "servicios" JSONB,
    "acopio" TEXT,
    "reglamento" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "relevamientos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ambientes_relevados" (
    "id" UUID NOT NULL,
    "relevamiento_id" UUID NOT NULL,
    "tipo" "tipo_ambiente" NOT NULL,
    "nombre" TEXT,
    "largo" DECIMAL(8,2),
    "ancho" DECIMAL(8,2),
    "alto" DECIMAL(8,2),
    "observaciones" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ambientes_relevados_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "archivos" (
    "id" UUID NOT NULL,
    "entidad" TEXT NOT NULL,
    "entidad_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "miniatura_key" TEXT,
    "subido_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "archivos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conexiones_google" (
    "usuario_id" UUID NOT NULL,
    "refresh_token" TEXT NOT NULL,
    "estado" "estado_conexion_google" NOT NULL DEFAULT 'CONECTADA',
    "ultimo_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "conexiones_google_pkey" PRIMARY KEY ("usuario_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "clientes_usuario_id_key" ON "clientes"("usuario_id");

-- CreateIndex
CREATE INDEX "clientes_estado_idx" ON "clientes"("estado");

-- CreateIndex
CREATE INDEX "contactos_externos_cliente_id_idx" ON "contactos_externos"("cliente_id");

-- CreateIndex
CREATE INDEX "contactos_externos_obra_id_idx" ON "contactos_externos"("obra_id");

-- CreateIndex
CREATE UNIQUE INDEX "citas_cita_anterior_id_key" ON "citas"("cita_anterior_id");

-- CreateIndex
CREATE INDEX "citas_cliente_id_inicio_idx" ON "citas"("cliente_id", "inicio");

-- CreateIndex
CREATE INDEX "citas_estado_inicio_idx" ON "citas"("estado", "inicio");

-- CreateIndex
CREATE INDEX "relevamientos_cliente_id_idx" ON "relevamientos"("cliente_id");

-- CreateIndex
CREATE INDEX "ambientes_relevados_relevamiento_id_idx" ON "ambientes_relevados"("relevamiento_id");

-- CreateIndex
CREATE UNIQUE INDEX "archivos_storage_key_key" ON "archivos"("storage_key");

-- CreateIndex
CREATE INDEX "archivos_entidad_entidad_id_idx" ON "archivos"("entidad", "entidad_id");

-- AddForeignKey
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contactos_externos" ADD CONSTRAINT "contactos_externos_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "citas" ADD CONSTRAINT "citas_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "citas" ADD CONSTRAINT "citas_cita_anterior_id_fkey" FOREIGN KEY ("cita_anterior_id") REFERENCES "citas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "relevamientos" ADD CONSTRAINT "relevamientos_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "relevamientos" ADD CONSTRAINT "relevamientos_cita_id_fkey" FOREIGN KEY ("cita_id") REFERENCES "citas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ambientes_relevados" ADD CONSTRAINT "ambientes_relevados_relevamiento_id_fkey" FOREIGN KEY ("relevamiento_id") REFERENCES "relevamientos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conexiones_google" ADD CONSTRAINT "conexiones_google_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Manual: largo máximo del email (citext no admite longitud), como en usuarios.
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_email_largo" CHECK (char_length("email") <= 254);

-- Manual: sin duplicados entre los clientes no inactivos (CA-1.2). Garantiza
-- la regla también con dos altas simultáneas; el aviso previo es aparte.
CREATE UNIQUE INDEX "clientes_email_vigente"
  ON "clientes" ("email")
  WHERE "estado" <> 'INACTIVO' AND "email" IS NOT NULL;

CREATE UNIQUE INDEX "clientes_telefono_vigente"
  ON "clientes" ("telefono_e164")
  WHERE "estado" <> 'INACTIVO' AND "telefono_e164" IS NOT NULL;

-- Manual: E.164 (+ y de 8 a 15 dígitos).
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_telefono_e164_formato"
  CHECK ("telefono_e164" ~ '^\+[1-9][0-9]{7,14}$');

-- ─── Migración de datos (CA-1.6). Idempotente: se puede volver a correr. ───
-- BEGIN migracion-fichas-001
-- 1. Ficha ACTIVO para cada cuenta de cliente de la 001 y para cada usuario
--    que la 001 usó como cliente de un contacto adicional (ClientesNulos
--    devolvía el id del usuario como cliente_id). El teléfono se copia solo si
--    ya está en E.164 y no lo comparte otro cliente (ni otra cuenta migrada ni
--    una ficha vigente): el índice único parcial no admite repetirlo (H16).
WITH candidatos AS (
  SELECT u."id", u."nombre", u."apellido", u."email",
         CASE WHEN u."telefono" ~ '^\+[1-9][0-9]{7,14}$' THEN u."telefono" END AS "telefono"
  FROM "usuarios" u
  WHERE (u."perfil" = 'CLIENTE'
         OR u."id" IN (SELECT "cliente_id" FROM "contactos_adicionales"))
    AND NOT EXISTS (SELECT 1 FROM "clientes" c WHERE c."usuario_id" = u."id")
)
INSERT INTO "clientes" ("id", "nombre", "apellido", "email", "telefono_e164", "estado", "usuario_id", "updated_at")
SELECT gen_random_uuid(), k."nombre", k."apellido", k."email",
       CASE WHEN k."telefono" IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM candidatos o
                             WHERE o."telefono" = k."telefono" AND o."id" <> k."id")
             AND NOT EXISTS (SELECT 1 FROM "clientes" c
                             WHERE c."telefono_e164" = k."telefono" AND c."estado" <> 'INACTIVO')
            THEN k."telefono" END,
       'ACTIVO', k."id", CURRENT_TIMESTAMP
FROM candidatos k;

-- 2. Los contactos adicionales apuntan a la ficha y no al usuario cliente.
UPDATE "contactos_adicionales" ca
SET "cliente_id" = c."id"
FROM "clientes" c
WHERE c."usuario_id" = ca."cliente_id";
-- END migracion-fichas-001

-- AddForeignKey (después de remapear: hasta la 002, cliente_id era un id de usuario)
ALTER TABLE "contactos_adicionales" ADD CONSTRAINT "contactos_adicionales_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
