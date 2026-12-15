-- CreateEnum
CREATE TYPE "estado_tarea" AS ENUM ('PLANIFICADA', 'ASIGNADA', 'ACEPTADA', 'RECHAZADA', 'EN_CURSO', 'BLOQUEADA', 'EN_REVISION', 'CON_CORRECCIONES', 'APROBADA', 'PAGADA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "respuesta_asignacion" AS ENUM ('ACEPTADA', 'RECHAZADA', 'REASIGNADA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "resultado_revision" AS ENUM ('APROBADA', 'CON_CORRECCIONES');

-- CreateEnum
CREATE TYPE "origen_metadato_foto" AS ENUM ('EXIF', 'DISPOSITIVO', 'SERVIDOR');

-- CreateEnum
CREATE TYPE "tipo_evidencia" AS ENUM ('ENTREGA', 'CORRECCION');

-- DropIndex
DROP INDEX "tareas_items_item_presupuesto_id_key";

-- AlterTable
ALTER TABLE "tareas" ADD COLUMN     "aprobada_en" TIMESTAMPTZ(3),
ADD COLUMN     "asignacion_vigente_id" UUID,
ADD COLUMN     "estado" "estado_tarea" NOT NULL DEFAULT 'PLANIFICADA',
ADD COLUMN     "inicio_real" TIMESTAMPTZ(3),
ADD COLUMN     "monto_contratista" DECIMAL(14,2),
ADD COLUMN     "monto_editado" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "pagada_en" TIMESTAMPTZ(3),
ADD COLUMN     "partida_id" UUID;

-- AlterTable
-- Spec 007 (CA-1.1): un ítem puede repartirse entre tareas. Se rellena con la cantidad del ítem.
ALTER TABLE "tareas_items" ADD COLUMN     "cantidad" DECIMAL(12,3);
UPDATE "tareas_items" ti SET "cantidad" = ip."cantidad"
  FROM "items_presupuesto" ip WHERE ip."id" = ti."item_presupuesto_id";
ALTER TABLE "tareas_items" ALTER COLUMN "cantidad" SET NOT NULL;
ALTER TABLE "tareas_items" ADD CONSTRAINT "tareas_items_cantidad_check" CHECK ("cantidad" > 0);

-- CreateTable
CREATE TABLE "asignaciones_tarea" (
    "id" UUID NOT NULL,
    "tarea_id" UUID NOT NULL,
    "contratista_id" UUID NOT NULL,
    "enviada_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enviada_por" UUID NOT NULL,
    "respuesta" "respuesta_asignacion",
    "respondida_en" TIMESTAMPTZ(3),
    "motivo_rechazo" TEXT,
    "sin_materiales" BOOLEAN,
    "recordatorio_enviado_en" TIMESTAMPTZ(3),
    "cerrada_en" TIMESTAMPTZ(3),
    "motivo_cierre" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "asignaciones_tarea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pedidos_material_tarea" (
    "id" UUID NOT NULL,
    "asignacion_id" UUID NOT NULL,
    "tarea_id" UUID NOT NULL,
    "material" VARCHAR(200) NOT NULL,
    "cantidad" DECIMAL(12,3) NOT NULL,
    "unidad" VARCHAR(30),
    "fecha_necesaria" DATE NOT NULL,
    "migrado_a_009" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pedidos_material_tarea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidencias_tarea" (
    "id" UUID NOT NULL,
    "tarea_id" UUID NOT NULL,
    "asignacion_id" UUID NOT NULL,
    "contratista_id" UUID NOT NULL,
    "ronda" INTEGER NOT NULL,
    "tipo" "tipo_evidencia" NOT NULL,
    "comentario" TEXT NOT NULL,
    "entregada_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "evidencias_tarea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fotos_tarea" (
    "id" UUID NOT NULL,
    "tarea_id" UUID NOT NULL,
    "evidencia_id" UUID,
    "archivo_id" UUID NOT NULL,
    "subida_por" UUID NOT NULL,
    "tomada_en" TIMESTAMPTZ(3),
    "origen_fecha" "origen_metadato_foto" NOT NULL DEFAULT 'SERVIDOR',
    "latitud" DECIMAL(9,6),
    "longitud" DECIMAL(9,6),
    "precision_m" INTEGER,
    "origen_ubicacion" "origen_metadato_foto",
    "recibida_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publicada" BOOLEAN NOT NULL DEFAULT false,
    "publicada_en" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fotos_tarea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "revisiones_tarea" (
    "id" UUID NOT NULL,
    "tarea_id" UUID NOT NULL,
    "evidencia_id" UUID NOT NULL,
    "resultado" "resultado_revision" NOT NULL,
    "comentario" TEXT,
    "usuario_id" UUID NOT NULL,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "revisiones_tarea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calificaciones_contratista" (
    "tarea_id" UUID NOT NULL,
    "contratista_id" UUID NOT NULL,
    "calidad" SMALLINT NOT NULL,
    "puntualidad" SMALLINT NOT NULL,
    "limpieza" SMALLINT NOT NULL,
    "atraso_dias" INTEGER NOT NULL,
    "usuario_id" UUID NOT NULL,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "calificaciones_contratista_pkey" PRIMARY KEY ("tarea_id")
);

-- CreateTable
CREATE TABLE "bloqueos_tarea" (
    "id" UUID NOT NULL,
    "tarea_id" UUID NOT NULL,
    "motivo" TEXT NOT NULL,
    "bloqueada_por" UUID NOT NULL,
    "bloqueada_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "desbloqueada_por" UUID,
    "desbloqueada_en" TIMESTAMPTZ(3),
    "comentario_desbloqueo" TEXT,
    "incidencia_id" UUID,
    "horas_perdidas" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "computado_hasta" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bloqueos_tarea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cambios_estado_tarea" (
    "id" UUID NOT NULL,
    "tarea_id" UUID NOT NULL,
    "de" "estado_tarea",
    "a" "estado_tarea" NOT NULL,
    "motivo" TEXT,
    "contratista_id" UUID,
    "usuario_id" UUID,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cambios_estado_tarea_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "asignaciones_tarea_tarea_id_enviada_en_idx" ON "asignaciones_tarea"("tarea_id", "enviada_en");

-- CreateIndex
CREATE INDEX "asignaciones_tarea_respuesta_enviada_en_idx" ON "asignaciones_tarea"("respuesta", "enviada_en");

-- CreateIndex
CREATE INDEX "asignaciones_tarea_contratista_id_idx" ON "asignaciones_tarea"("contratista_id");

-- CreateIndex
CREATE INDEX "pedidos_material_tarea_tarea_id_idx" ON "pedidos_material_tarea"("tarea_id");

-- CreateIndex
CREATE UNIQUE INDEX "evidencias_tarea_tarea_id_ronda_key" ON "evidencias_tarea"("tarea_id", "ronda");

-- CreateIndex
CREATE UNIQUE INDEX "fotos_tarea_archivo_id_key" ON "fotos_tarea"("archivo_id");

-- CreateIndex
CREATE INDEX "fotos_tarea_tarea_id_evidencia_id_idx" ON "fotos_tarea"("tarea_id", "evidencia_id");

-- CreateIndex
CREATE UNIQUE INDEX "revisiones_tarea_evidencia_id_key" ON "revisiones_tarea"("evidencia_id");

-- CreateIndex
CREATE INDEX "revisiones_tarea_tarea_id_idx" ON "revisiones_tarea"("tarea_id");

-- CreateIndex
CREATE INDEX "calificaciones_contratista_contratista_id_idx" ON "calificaciones_contratista"("contratista_id");

-- CreateIndex
CREATE INDEX "bloqueos_tarea_tarea_id_idx" ON "bloqueos_tarea"("tarea_id");

-- CreateIndex
CREATE INDEX "cambios_estado_tarea_tarea_id_fecha_idx" ON "cambios_estado_tarea"("tarea_id", "fecha");

-- CreateIndex
CREATE UNIQUE INDEX "tareas_asignacion_vigente_id_key" ON "tareas"("asignacion_vigente_id");

-- CreateIndex
CREATE INDEX "tareas_estado_idx" ON "tareas"("estado");

-- CreateIndex
CREATE INDEX "tareas_contratista_previsto_id_estado_idx" ON "tareas"("contratista_previsto_id", "estado");

-- CreateIndex
CREATE INDEX "tareas_items_item_presupuesto_id_idx" ON "tareas_items"("item_presupuesto_id");

-- AddForeignKey
ALTER TABLE "tareas" ADD CONSTRAINT "tareas_partida_id_fkey" FOREIGN KEY ("partida_id") REFERENCES "partidas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tareas" ADD CONSTRAINT "tareas_asignacion_vigente_id_fkey" FOREIGN KEY ("asignacion_vigente_id") REFERENCES "asignaciones_tarea"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asignaciones_tarea" ADD CONSTRAINT "asignaciones_tarea_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asignaciones_tarea" ADD CONSTRAINT "asignaciones_tarea_contratista_id_fkey" FOREIGN KEY ("contratista_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedidos_material_tarea" ADD CONSTRAINT "pedidos_material_tarea_asignacion_id_fkey" FOREIGN KEY ("asignacion_id") REFERENCES "asignaciones_tarea"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedidos_material_tarea" ADD CONSTRAINT "pedidos_material_tarea_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidencias_tarea" ADD CONSTRAINT "evidencias_tarea_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidencias_tarea" ADD CONSTRAINT "evidencias_tarea_asignacion_id_fkey" FOREIGN KEY ("asignacion_id") REFERENCES "asignaciones_tarea"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos_tarea" ADD CONSTRAINT "fotos_tarea_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos_tarea" ADD CONSTRAINT "fotos_tarea_evidencia_id_fkey" FOREIGN KEY ("evidencia_id") REFERENCES "evidencias_tarea"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos_tarea" ADD CONSTRAINT "fotos_tarea_archivo_id_fkey" FOREIGN KEY ("archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "revisiones_tarea" ADD CONSTRAINT "revisiones_tarea_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "revisiones_tarea" ADD CONSTRAINT "revisiones_tarea_evidencia_id_fkey" FOREIGN KEY ("evidencia_id") REFERENCES "evidencias_tarea"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calificaciones_contratista" ADD CONSTRAINT "calificaciones_contratista_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bloqueos_tarea" ADD CONSTRAINT "bloqueos_tarea_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_estado_tarea" ADD CONSTRAINT "cambios_estado_tarea_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Calificación de 1 a 5 (CA-6.3).
ALTER TABLE "calificaciones_contratista" ADD CONSTRAINT "calificaciones_contratista_rango_check"
  CHECK ("calidad" BETWEEN 1 AND 5 AND "puntualidad" BETWEEN 1 AND 5 AND "limpieza" BETWEEN 1 AND 5 AND "atraso_dias" >= 0);

-- Encargos (CA-11.3): la 006 crea una tarea por partida aceptada, sin ítems y con su título.
UPDATE "tareas" t SET "partida_id" = p."id"
  FROM "obras" o, "partidas" p
  WHERE o."id" = t."obra_id" AND p."presupuesto_id" = o."presupuesto_id"
    AND p."estado" = 'ACEPTADA' AND p."titulo" = t."titulo" AND t."rubro_id" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "tareas_items" ti WHERE ti."tarea_id" = t."id");

-- Monto por defecto (CA-1.2): costo de mano de obra de sus ítems.
UPDATE "tareas" t SET "monto_contratista" = s.monto
  FROM (SELECT ti."tarea_id", SUM(ROUND(ti."cantidad" * ip."costo_mo", 2)) AS monto
        FROM "tareas_items" ti JOIN "items_presupuesto" ip ON ip."id" = ti."item_presupuesto_id"
        GROUP BY ti."tarea_id") s
  WHERE s."tarea_id" = t."id";

-- Spec 007: el contratista edita en parte sus tareas (aceptar, iniciar, bloquear).
UPDATE "permisos" SET "permitido" = true, "updated_at" = now()
  WHERE "perfil" = 'CONTRATISTA' AND "recurso" = 'tareas' AND "accion" = 'EDITAR';
