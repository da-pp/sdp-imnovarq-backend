-- CreateEnum
CREATE TYPE "modalidad_tarea" AS ENUM ('TURNO_MANANA', 'TURNO_TARDE', 'DIA_COMPLETO');

-- CreateEnum
CREATE TYPE "turno_obra" AS ENUM ('M', 'T', 'S');

-- CreateEnum
CREATE TYPE "tipo_linea_base" AS ENUM ('INICIO', 'SUSPENSION', 'ADICIONAL');

-- AlterTable
ALTER TABLE "fichas_tecnicas" ADD COLUMN     "franjas_ruido" JSONB;

-- CreateTable
CREATE TABLE "cronogramas" (
    "obra_id" UUID NOT NULL,
    "inicio_previsto" DATE NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "generado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recalculado_en" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cronogramas_pkey" PRIMARY KEY ("obra_id")
);

-- CreateTable
CREATE TABLE "etapas" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "orden" INTEGER NOT NULL,
    "inicio_manual" DATE,
    "fin_manual" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "etapas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tareas" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "titulo" TEXT NOT NULL,
    "rubro_id" UUID,
    "ambiente_presupuesto_id" UUID,
    "ambiente" TEXT,
    "etapa_id" UUID NOT NULL,
    "orden" INTEGER NOT NULL,
    "duracion_horas" DECIMAL(8,2),
    "duracion_calculada" DECIMAL(8,2),
    "duracion_ajustada" BOOLEAN NOT NULL DEFAULT false,
    "modalidad" "modalidad_tarea" NOT NULL DEFAULT 'DIA_COMPLETO',
    "ruidosa" BOOLEAN NOT NULL DEFAULT false,
    "contratista_previsto_id" UUID,
    "no_antes_de" DATE,
    "inicio" DATE,
    "fin" DATE,
    "aviso_inicio_para" DATE,
    "aviso_vence_para" DATE,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tareas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tareas_items" (
    "tarea_id" UUID NOT NULL,
    "item_presupuesto_id" UUID NOT NULL,

    CONSTRAINT "tareas_items_pkey" PRIMARY KEY ("tarea_id","item_presupuesto_id")
);

-- CreateTable
CREATE TABLE "dependencias_tarea" (
    "predecesora_id" UUID NOT NULL,
    "sucesora_id" UUID NOT NULL,

    CONSTRAINT "dependencias_tarea_pkey" PRIMARY KEY ("predecesora_id","sucesora_id")
);

-- CreateTable
CREATE TABLE "ocupaciones_tarea" (
    "tarea_id" UUID NOT NULL,
    "fecha" DATE NOT NULL,
    "turno" "turno_obra" NOT NULL,
    "horas" DECIMAL(4,2) NOT NULL,
    "obra_id" UUID NOT NULL,
    "contratista_id" UUID,

    CONSTRAINT "ocupaciones_tarea_pkey" PRIMARY KEY ("tarea_id","fecha","turno")
);

-- CreateTable
CREATE TABLE "hitos" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "tarea_id" UUID,
    "etapa_id" UUID,
    "nombre" TEXT NOT NULL,
    "cuota_id" UUID,
    "aprobado_en" TIMESTAMPTZ(3),
    "aprobado_por" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hitos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lineas_base" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "numero" INTEGER NOT NULL,
    "tipo" "tipo_linea_base" NOT NULL,
    "motivo" TEXT NOT NULL,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fin_estimado" DATE,
    "usuario_id" UUID,
    "origen" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "lineas_base_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feriados" (
    "fecha" DATE NOT NULL,
    "descripcion" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "feriados_pkey" PRIMARY KEY ("fecha")
);

-- CreateIndex
CREATE INDEX "etapas_obra_id_orden_idx" ON "etapas"("obra_id", "orden");

-- CreateIndex
CREATE INDEX "tareas_obra_id_orden_idx" ON "tareas"("obra_id", "orden");

-- CreateIndex
CREATE INDEX "tareas_contratista_previsto_id_inicio_idx" ON "tareas"("contratista_previsto_id", "inicio");

-- CreateIndex
CREATE UNIQUE INDEX "tareas_items_item_presupuesto_id_key" ON "tareas_items"("item_presupuesto_id");

-- CreateIndex
CREATE INDEX "dependencias_tarea_sucesora_id_idx" ON "dependencias_tarea"("sucesora_id");

-- CreateIndex
CREATE INDEX "ocupaciones_tarea_contratista_id_fecha_idx" ON "ocupaciones_tarea"("contratista_id", "fecha");

-- CreateIndex
CREATE INDEX "ocupaciones_tarea_obra_id_fecha_idx" ON "ocupaciones_tarea"("obra_id", "fecha");

-- CreateIndex
CREATE UNIQUE INDEX "hitos_tarea_id_key" ON "hitos"("tarea_id");

-- CreateIndex
CREATE UNIQUE INDEX "hitos_etapa_id_key" ON "hitos"("etapa_id");

-- CreateIndex
CREATE UNIQUE INDEX "hitos_cuota_id_key" ON "hitos"("cuota_id");

-- CreateIndex
CREATE INDEX "hitos_obra_id_idx" ON "hitos"("obra_id");

-- CreateIndex
CREATE UNIQUE INDEX "lineas_base_origen_key" ON "lineas_base"("origen");

-- CreateIndex
CREATE UNIQUE INDEX "lineas_base_obra_id_numero_key" ON "lineas_base"("obra_id", "numero");

-- AddForeignKey
ALTER TABLE "cronogramas" ADD CONSTRAINT "cronogramas_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "etapas" ADD CONSTRAINT "etapas_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tareas" ADD CONSTRAINT "tareas_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tareas" ADD CONSTRAINT "tareas_etapa_id_fkey" FOREIGN KEY ("etapa_id") REFERENCES "etapas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tareas" ADD CONSTRAINT "tareas_rubro_id_fkey" FOREIGN KEY ("rubro_id") REFERENCES "rubros"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tareas" ADD CONSTRAINT "tareas_contratista_previsto_id_fkey" FOREIGN KEY ("contratista_previsto_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tareas_items" ADD CONSTRAINT "tareas_items_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tareas_items" ADD CONSTRAINT "tareas_items_item_presupuesto_id_fkey" FOREIGN KEY ("item_presupuesto_id") REFERENCES "items_presupuesto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dependencias_tarea" ADD CONSTRAINT "dependencias_tarea_predecesora_id_fkey" FOREIGN KEY ("predecesora_id") REFERENCES "tareas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dependencias_tarea" ADD CONSTRAINT "dependencias_tarea_sucesora_id_fkey" FOREIGN KEY ("sucesora_id") REFERENCES "tareas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ocupaciones_tarea" ADD CONSTRAINT "ocupaciones_tarea_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hitos" ADD CONSTRAINT "hitos_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hitos" ADD CONSTRAINT "hitos_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hitos" ADD CONSTRAINT "hitos_etapa_id_fkey" FOREIGN KEY ("etapa_id") REFERENCES "etapas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hitos" ADD CONSTRAINT "hitos_cuota_id_fkey" FOREIGN KEY ("cuota_id") REFERENCES "cuotas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lineas_base" ADD CONSTRAINT "lineas_base_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Reglas que Prisma no expresa.
ALTER TABLE "dependencias_tarea" ADD CONSTRAINT "dependencias_tarea_distintas_check"
  CHECK ("predecesora_id" <> "sucesora_id");
ALTER TABLE "hitos" ADD CONSTRAINT "hitos_tarea_o_etapa_check"
  CHECK (("tarea_id" IS NULL) <> ("etapa_id" IS NULL));
ALTER TABLE "tareas" ADD CONSTRAINT "tareas_duracion_check"
  CHECK ("duracion_horas" IS NULL OR "duracion_horas" > 0);
ALTER TABLE "ocupaciones_tarea" ADD CONSTRAINT "ocupaciones_horas_check"
  CHECK ("horas" > 0 AND "horas" <= 5);

-- Feriados nacionales 2026 y 2027 (CA-2.1). Los trasladables siguen la ley
-- 27.399; Sistema los revisa contra el decreto anual (N-023).
INSERT INTO "feriados" ("fecha", "descripcion", "updated_at") VALUES
  ('2026-01-01', 'Año Nuevo', now()),
  ('2026-02-16', 'Carnaval', now()),
  ('2026-02-17', 'Carnaval', now()),
  ('2026-03-24', 'Día Nacional de la Memoria por la Verdad y la Justicia', now()),
  ('2026-04-02', 'Día del Veterano y de los Caídos en la Guerra de Malvinas', now()),
  ('2026-04-03', 'Viernes Santo', now()),
  ('2026-05-01', 'Día del Trabajador', now()),
  ('2026-05-25', 'Día de la Revolución de Mayo', now()),
  ('2026-06-15', 'Paso a la Inmortalidad del Gral. Martín Miguel de Güemes (trasladado del 17/6)', now()),
  ('2026-06-20', 'Paso a la Inmortalidad del Gral. Manuel Belgrano', now()),
  ('2026-07-09', 'Día de la Independencia', now()),
  ('2026-08-17', 'Paso a la Inmortalidad del Gral. José de San Martín', now()),
  ('2026-10-12', 'Día del Respeto a la Diversidad Cultural', now()),
  ('2026-11-23', 'Día de la Soberanía Nacional (trasladado del 20/11)', now()),
  ('2026-12-08', 'Inmaculada Concepción de María', now()),
  ('2026-12-25', 'Navidad', now()),
  ('2027-01-01', 'Año Nuevo', now()),
  ('2027-02-08', 'Carnaval', now()),
  ('2027-02-09', 'Carnaval', now()),
  ('2027-03-24', 'Día Nacional de la Memoria por la Verdad y la Justicia', now()),
  ('2027-03-26', 'Viernes Santo', now()),
  ('2027-04-02', 'Día del Veterano y de los Caídos en la Guerra de Malvinas', now()),
  ('2027-05-01', 'Día del Trabajador', now()),
  ('2027-05-25', 'Día de la Revolución de Mayo', now()),
  ('2027-06-20', 'Paso a la Inmortalidad del Gral. Manuel Belgrano', now()),
  ('2027-06-21', 'Paso a la Inmortalidad del Gral. Martín Miguel de Güemes (trasladado del 17/6)', now()),
  ('2027-07-09', 'Día de la Independencia', now()),
  ('2027-08-16', 'Paso a la Inmortalidad del Gral. José de San Martín (trasladado del 17/8)', now()),
  ('2027-10-11', 'Día del Respeto a la Diversidad Cultural (trasladado del 12/10)', now()),
  ('2027-11-20', 'Día de la Soberanía Nacional', now()),
  ('2027-12-08', 'Inmaculada Concepción de María', now()),
  ('2027-12-25', 'Navidad', now())
ON CONFLICT ("fecha") DO NOTHING;

-- Spec 006: el diseñador ve en lectura etapas y fecha estimada de sus obras.
UPDATE "permisos" SET "permitido" = true, "updated_at" = now()
  WHERE "perfil" = 'DISENADOR' AND "recurso" = 'cronograma-etapas-hitos' AND "accion" = 'LEER';
