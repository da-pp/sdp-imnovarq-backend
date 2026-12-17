-- CreateEnum
CREATE TYPE "estado_version_diseno" AS ENUM ('BORRADOR', 'POR_LIBERAR', 'PUBLICADA', 'APROBADA', 'REEMPLAZADA');

-- CreateEnum
CREATE TYPE "estado_ambiente_diseno" AS ENUM ('ABIERTO', 'APROBADO', 'EXCLUIDO');

-- CreateEnum
CREATE TYPE "estado_observacion" AS ENUM ('PENDIENTE', 'EN_REVISION', 'CORREGIDO', 'APROBADO');

-- CreateEnum
CREATE TYPE "tipo_archivo_diseno" AS ENUM ('IMAGEN', 'PDF', 'MODELO');

-- AlterTable
ALTER TABLE "obras" ADD COLUMN     "diseno_cerrado_en" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "ambientes_diseno" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "nombre" VARCHAR(100) NOT NULL,
    "estado" "estado_ambiente_diseno" NOT NULL DEFAULT 'ABIERTO',
    "version_aprobada_id" UUID,
    "aprobado_en" TIMESTAMPTZ(3),
    "motivo_exclusion" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ambientes_diseno_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "versiones_diseno" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "ambiente_id" UUID NOT NULL,
    "numero" INTEGER,
    "titulo" VARCHAR(150) NOT NULL,
    "notas" TEXT,
    "estado" "estado_version_diseno" NOT NULL DEFAULT 'BORRADOR',
    "creada_por" UUID NOT NULL,
    "publicada_en" TIMESTAMPTZ(3),
    "liberada_por" UUID,
    "liberada_en" TIMESTAMPTZ(3),
    "lista_para_aprobar_en" TIMESTAMPTZ(3),
    "respuesta_cliente_en" TIMESTAMPTZ(3),
    "recordatorio_enviado_en" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "versiones_diseno_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "archivos_version_diseno" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "archivo_id" UUID NOT NULL,
    "tipo" "tipo_archivo_diseno" NOT NULL,
    "paginas" INTEGER,
    "orden" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "archivos_version_diseno_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marcadores_diseno" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "ambiente_id" UUID NOT NULL,
    "archivo_version_id" UUID NOT NULL,
    "pagina" INTEGER,
    "x" DECIMAL(7,6) NOT NULL,
    "y" DECIMAL(7,6) NOT NULL,
    "numero" INTEGER NOT NULL,
    "interno" BOOLEAN NOT NULL DEFAULT false,
    "autor_id" UUID NOT NULL,
    "estado" "estado_observacion" NOT NULL DEFAULT 'PENDIENTE',
    "resuelto_en_version_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "marcadores_diseno_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mensajes_marcador" (
    "id" UUID NOT NULL,
    "marcador_id" UUID NOT NULL,
    "autor_id" UUID NOT NULL,
    "texto" VARCHAR(2000) NOT NULL,
    "adjunto_archivo_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mensajes_marcador_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cambios_estado_version_diseno" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "de" "estado_version_diseno",
    "a" "estado_version_diseno" NOT NULL,
    "usuario_id" UUID,
    "motivo" TEXT,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cambios_estado_version_diseno_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cambios_estado_observacion" (
    "id" UUID NOT NULL,
    "marcador_id" UUID NOT NULL,
    "de" "estado_observacion" NOT NULL,
    "a" "estado_observacion" NOT NULL,
    "usuario_id" UUID NOT NULL,
    "comentario" TEXT,
    "version_resolvente_id" UUID,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cambios_estado_observacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "aprobaciones_diseno" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "ambiente_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "ip" TEXT NOT NULL,
    "user_agent" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aprobaciones_diseno_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reaperturas_diseno" (
    "id" UUID NOT NULL,
    "ambiente_id" UUID NOT NULL,
    "presupuesto_adicional_id" UUID NOT NULL,
    "motivo" VARCHAR(500) NOT NULL,
    "usuario_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reaperturas_diseno_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ambientes_diseno_obra_id_nombre_key" ON "ambientes_diseno"("obra_id", "nombre");

-- CreateIndex
CREATE INDEX "versiones_diseno_obra_id_idx" ON "versiones_diseno"("obra_id");

-- CreateIndex
CREATE INDEX "versiones_diseno_estado_recordatorio_enviado_en_idx" ON "versiones_diseno"("estado", "recordatorio_enviado_en");

-- CreateIndex
CREATE UNIQUE INDEX "versiones_diseno_ambiente_id_numero_key" ON "versiones_diseno"("ambiente_id", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "archivos_version_diseno_archivo_id_key" ON "archivos_version_diseno"("archivo_id");

-- CreateIndex
CREATE INDEX "archivos_version_diseno_version_id_orden_idx" ON "archivos_version_diseno"("version_id", "orden");

-- CreateIndex
CREATE INDEX "marcadores_diseno_ambiente_id_estado_idx" ON "marcadores_diseno"("ambiente_id", "estado");

-- CreateIndex
CREATE UNIQUE INDEX "marcadores_diseno_version_id_interno_numero_key" ON "marcadores_diseno"("version_id", "interno", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "mensajes_marcador_adjunto_archivo_id_key" ON "mensajes_marcador"("adjunto_archivo_id");

-- CreateIndex
CREATE INDEX "mensajes_marcador_marcador_id_created_at_idx" ON "mensajes_marcador"("marcador_id", "created_at");

-- CreateIndex
CREATE INDEX "cambios_estado_version_diseno_version_id_fecha_idx" ON "cambios_estado_version_diseno"("version_id", "fecha");

-- CreateIndex
CREATE INDEX "cambios_estado_observacion_marcador_id_fecha_idx" ON "cambios_estado_observacion"("marcador_id", "fecha");

-- CreateIndex
CREATE UNIQUE INDEX "aprobaciones_diseno_version_id_key" ON "aprobaciones_diseno"("version_id");

-- CreateIndex
CREATE INDEX "aprobaciones_diseno_obra_id_idx" ON "aprobaciones_diseno"("obra_id");

-- CreateIndex
CREATE INDEX "reaperturas_diseno_ambiente_id_idx" ON "reaperturas_diseno"("ambiente_id");

-- AddForeignKey
ALTER TABLE "ambientes_diseno" ADD CONSTRAINT "ambientes_diseno_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "versiones_diseno" ADD CONSTRAINT "versiones_diseno_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "versiones_diseno" ADD CONSTRAINT "versiones_diseno_ambiente_id_fkey" FOREIGN KEY ("ambiente_id") REFERENCES "ambientes_diseno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "archivos_version_diseno" ADD CONSTRAINT "archivos_version_diseno_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "versiones_diseno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "archivos_version_diseno" ADD CONSTRAINT "archivos_version_diseno_archivo_id_fkey" FOREIGN KEY ("archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marcadores_diseno" ADD CONSTRAINT "marcadores_diseno_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "versiones_diseno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marcadores_diseno" ADD CONSTRAINT "marcadores_diseno_ambiente_id_fkey" FOREIGN KEY ("ambiente_id") REFERENCES "ambientes_diseno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marcadores_diseno" ADD CONSTRAINT "marcadores_diseno_archivo_version_id_fkey" FOREIGN KEY ("archivo_version_id") REFERENCES "archivos_version_diseno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marcadores_diseno" ADD CONSTRAINT "marcadores_diseno_resuelto_en_version_id_fkey" FOREIGN KEY ("resuelto_en_version_id") REFERENCES "versiones_diseno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mensajes_marcador" ADD CONSTRAINT "mensajes_marcador_marcador_id_fkey" FOREIGN KEY ("marcador_id") REFERENCES "marcadores_diseno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mensajes_marcador" ADD CONSTRAINT "mensajes_marcador_adjunto_archivo_id_fkey" FOREIGN KEY ("adjunto_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_estado_version_diseno" ADD CONSTRAINT "cambios_estado_version_diseno_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "versiones_diseno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_estado_observacion" ADD CONSTRAINT "cambios_estado_observacion_marcador_id_fkey" FOREIGN KEY ("marcador_id") REFERENCES "marcadores_diseno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aprobaciones_diseno" ADD CONSTRAINT "aprobaciones_diseno_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aprobaciones_diseno" ADD CONSTRAINT "aprobaciones_diseno_ambiente_id_fkey" FOREIGN KEY ("ambiente_id") REFERENCES "ambientes_diseno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aprobaciones_diseno" ADD CONSTRAINT "aprobaciones_diseno_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "versiones_diseno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reaperturas_diseno" ADD CONSTRAINT "reaperturas_diseno_ambiente_id_fkey" FOREIGN KEY ("ambiente_id") REFERENCES "ambientes_diseno"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reaperturas_diseno" ADD CONSTRAINT "reaperturas_diseno_presupuesto_adicional_id_fkey" FOREIGN KEY ("presupuesto_adicional_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 008: reglas que Prisma no expresa (plan §5).
-- Coordenadas relativas y página válida (CA-3.1).
ALTER TABLE "marcadores_diseno" ADD CONSTRAINT "marcadores_diseno_coordenadas_check"
  CHECK ("x" BETWEEN 0 AND 1 AND "y" BETWEEN 0 AND 1 AND ("pagina" IS NULL OR "pagina" >= 1) AND "numero" >= 1);
ALTER TABLE "archivos_version_diseno" ADD CONSTRAINT "archivos_version_diseno_paginas_check"
  CHECK (("tipo" = 'PDF') = ("paginas" IS NOT NULL) AND ("paginas" IS NULL OR "paginas" >= 1));
ALTER TABLE "versiones_diseno" ADD CONSTRAINT "versiones_diseno_numero_check"
  CHECK ("numero" IS NULL OR "numero" >= 1);
-- Una sola versión en curso (borrador o por liberar) y una sola publicada por ambiente (S3).
CREATE UNIQUE INDEX "versiones_diseno_en_curso_key" ON "versiones_diseno"("ambiente_id")
  WHERE "estado" IN ('BORRADOR', 'POR_LIBERAR');
CREATE UNIQUE INDEX "versiones_diseno_publicada_key" ON "versiones_diseno"("ambiente_id")
  WHERE "estado" = 'PUBLICADA';
