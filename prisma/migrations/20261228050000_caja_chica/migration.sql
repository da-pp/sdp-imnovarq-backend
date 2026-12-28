-- Spec 011: caja chica (plan §5). Migración aditiva: un enum y cuatro tablas nuevas.
-- CreateEnum
CREATE TYPE "estado_gasto_caja_chica" AS ENUM ('CARGADO', 'APROBADO', 'RECHAZADO', 'REINTEGRADO');

-- CreateTable
CREATE TABLE "fondos_caja_chica" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "responsable_id" UUID NOT NULL,
    "monto_inicial" DECIMAL(14,2) NOT NULL,
    "fecha" DATE NOT NULL,
    "comprobante_archivo_id" UUID NOT NULL,
    "asignado_por" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fondos_caja_chica_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ampliaciones_caja_chica" (
    "id" UUID NOT NULL,
    "fondo_id" UUID NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "fecha" DATE NOT NULL,
    "comprobante_archivo_id" UUID NOT NULL,
    "nota" VARCHAR(300),
    "registrada_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ampliaciones_caja_chica_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gastos_caja_chica" (
    "id" UUID NOT NULL,
    "fondo_id" UUID NOT NULL,
    "concepto" VARCHAR(200) NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "fecha" DATE NOT NULL,
    "proveedor" VARCHAR(200) NOT NULL,
    "recibo_archivo_id" UUID NOT NULL,
    "estado" "estado_gasto_caja_chica" NOT NULL DEFAULT 'CARGADO',
    "saldo_tras_carga" DECIMAL(14,2) NOT NULL,
    "cargado_por" UUID NOT NULL,
    "revisado_por" UUID,
    "revisado_en" TIMESTAMPTZ(3),
    "motivo" TEXT,
    "reintegro_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gastos_caja_chica_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reintegros_caja_chica" (
    "id" UUID NOT NULL,
    "fondo_id" UUID NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "medio" "medio_pago" NOT NULL,
    "fecha" DATE NOT NULL,
    "comprobante_archivo_id" UUID NOT NULL,
    "registrado_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reintegros_caja_chica_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fondos_caja_chica_obra_id_key" ON "fondos_caja_chica"("obra_id");

-- CreateIndex
CREATE UNIQUE INDEX "fondos_caja_chica_comprobante_archivo_id_key" ON "fondos_caja_chica"("comprobante_archivo_id");

-- CreateIndex
CREATE INDEX "fondos_caja_chica_responsable_id_idx" ON "fondos_caja_chica"("responsable_id");

-- CreateIndex
CREATE UNIQUE INDEX "ampliaciones_caja_chica_comprobante_archivo_id_key" ON "ampliaciones_caja_chica"("comprobante_archivo_id");

-- CreateIndex
CREATE INDEX "ampliaciones_caja_chica_fondo_id_fecha_idx" ON "ampliaciones_caja_chica"("fondo_id", "fecha");

-- CreateIndex
CREATE UNIQUE INDEX "gastos_caja_chica_recibo_archivo_id_key" ON "gastos_caja_chica"("recibo_archivo_id");

-- CreateIndex
CREATE INDEX "gastos_caja_chica_fondo_id_estado_idx" ON "gastos_caja_chica"("fondo_id", "estado");

-- CreateIndex
CREATE INDEX "gastos_caja_chica_estado_idx" ON "gastos_caja_chica"("estado");

-- CreateIndex
CREATE INDEX "gastos_caja_chica_reintegro_id_idx" ON "gastos_caja_chica"("reintegro_id");

-- CreateIndex
CREATE UNIQUE INDEX "reintegros_caja_chica_comprobante_archivo_id_key" ON "reintegros_caja_chica"("comprobante_archivo_id");

-- CreateIndex
CREATE INDEX "reintegros_caja_chica_fondo_id_fecha_idx" ON "reintegros_caja_chica"("fondo_id", "fecha");

-- AddForeignKey
ALTER TABLE "fondos_caja_chica" ADD CONSTRAINT "fondos_caja_chica_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fondos_caja_chica" ADD CONSTRAINT "fondos_caja_chica_responsable_id_fkey" FOREIGN KEY ("responsable_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fondos_caja_chica" ADD CONSTRAINT "fondos_caja_chica_asignado_por_fkey" FOREIGN KEY ("asignado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fondos_caja_chica" ADD CONSTRAINT "fondos_caja_chica_comprobante_archivo_id_fkey" FOREIGN KEY ("comprobante_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ampliaciones_caja_chica" ADD CONSTRAINT "ampliaciones_caja_chica_fondo_id_fkey" FOREIGN KEY ("fondo_id") REFERENCES "fondos_caja_chica"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ampliaciones_caja_chica" ADD CONSTRAINT "ampliaciones_caja_chica_registrada_por_fkey" FOREIGN KEY ("registrada_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ampliaciones_caja_chica" ADD CONSTRAINT "ampliaciones_caja_chica_comprobante_archivo_id_fkey" FOREIGN KEY ("comprobante_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos_caja_chica" ADD CONSTRAINT "gastos_caja_chica_fondo_id_fkey" FOREIGN KEY ("fondo_id") REFERENCES "fondos_caja_chica"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos_caja_chica" ADD CONSTRAINT "gastos_caja_chica_recibo_archivo_id_fkey" FOREIGN KEY ("recibo_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos_caja_chica" ADD CONSTRAINT "gastos_caja_chica_cargado_por_fkey" FOREIGN KEY ("cargado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos_caja_chica" ADD CONSTRAINT "gastos_caja_chica_revisado_por_fkey" FOREIGN KEY ("revisado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos_caja_chica" ADD CONSTRAINT "gastos_caja_chica_reintegro_id_fkey" FOREIGN KEY ("reintegro_id") REFERENCES "reintegros_caja_chica"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reintegros_caja_chica" ADD CONSTRAINT "reintegros_caja_chica_fondo_id_fkey" FOREIGN KEY ("fondo_id") REFERENCES "fondos_caja_chica"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reintegros_caja_chica" ADD CONSTRAINT "reintegros_caja_chica_registrado_por_fkey" FOREIGN KEY ("registrado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reintegros_caja_chica" ADD CONSTRAINT "reintegros_caja_chica_comprobante_archivo_id_fkey" FOREIGN KEY ("comprobante_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas que Prisma no expresa (plan 011 §5). Las validaciones del servicio llegan antes: estos CHECK son la red.
-- Montos positivos en pesos (regla 5); el saldo no se guarda (regla 4, H5).
ALTER TABLE "fondos_caja_chica" ADD CONSTRAINT "fondos_caja_chica_monto_ck" CHECK ("monto_inicial" > 0);
ALTER TABLE "ampliaciones_caja_chica" ADD CONSTRAINT "ampliaciones_caja_chica_monto_ck" CHECK ("monto" > 0);
ALTER TABLE "reintegros_caja_chica" ADD CONSTRAINT "reintegros_caja_chica_monto_ck" CHECK ("monto" > 0);
ALTER TABLE "gastos_caja_chica" ADD CONSTRAINT "gastos_caja_chica_monto_ck" CHECK ("monto" > 0);
-- Gasto: CARGADO ⇔ sin revisión; RECHAZADO ⇒ motivo; REINTEGRADO ⇔ vinculado a su reintegro (CA-3.2, CA-4.1).
ALTER TABLE "gastos_caja_chica" ADD CONSTRAINT "gastos_caja_chica_revision_ck"
  CHECK (("estado" = 'CARGADO') = ("revisado_por" IS NULL) AND ("revisado_por" IS NULL) = ("revisado_en" IS NULL));
ALTER TABLE "gastos_caja_chica" ADD CONSTRAINT "gastos_caja_chica_motivo_ck"
  CHECK ("estado" <> 'RECHAZADO' OR "motivo" IS NOT NULL);
ALTER TABLE "gastos_caja_chica" ADD CONSTRAINT "gastos_caja_chica_reintegro_ck"
  CHECK (("estado" = 'REINTEGRADO') = ("reintegro_id" IS NOT NULL));
