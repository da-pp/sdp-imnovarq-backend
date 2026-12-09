-- CreateEnum
CREATE TYPE "estado_cuota" AS ENUM ('PROGRAMADA', 'HABILITADA', 'EN_VALIDACION', 'PAGADA', 'VENCIDA');

-- CreateEnum
CREATE TYPE "estado_comprobante" AS ENUM ('SUBIDO', 'VALIDADO', 'RECHAZADO');

-- CreateEnum
CREATE TYPE "medio_pago" AS ENUM ('TRANSFERENCIA', 'EFECTIVO');

-- CreateEnum
CREATE TYPE "estado_recibo" AS ENUM ('EMITIDO', 'ANULADO');

-- CreateTable
CREATE TABLE "cuotas" (
    "id" UUID NOT NULL,
    "presupuesto_id" UUID NOT NULL,
    "obra_id" UUID,
    "numero" INTEGER NOT NULL,
    "concepto" TEXT NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "moneda" "moneda" NOT NULL,
    "disparador_tipo" "disparador_cuota" NOT NULL,
    "disparador_valor" JSONB,
    "fecha_prevista" DATE,
    "estado" "estado_cuota" NOT NULL DEFAULT 'PROGRAMADA',
    "es_sena" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "habilitada_en" TIMESTAMPTZ(3),
    "pagada_en" TIMESTAMPTZ(3),
    "recordatorio_previo_en" TIMESTAMPTZ(3),
    "recordatorio_dia_en" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cuotas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comprobantes" (
    "id" UUID NOT NULL,
    "cuota_id" UUID NOT NULL,
    "subido_por" UUID NOT NULL,
    "monto_declarado" DECIMAL(14,2) NOT NULL,
    "fecha" DATE NOT NULL,
    "archivo_id" UUID NOT NULL,
    "estado" "estado_comprobante" NOT NULL DEFAULT 'SUBIDO',
    "motivo_rechazo" TEXT,
    "revisado_por" UUID,
    "revisado_en" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comprobantes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pagos" (
    "id" UUID NOT NULL,
    "cuota_id" UUID NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "moneda" "moneda" NOT NULL,
    "medio" "medio_pago" NOT NULL,
    "fecha_acreditacion" DATE NOT NULL,
    "comprobante_ids" UUID[],
    "adjunto_id" UUID,
    "registrado_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pagos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recibos" (
    "id" UUID NOT NULL,
    "numero" TEXT NOT NULL,
    "pago_id" UUID NOT NULL,
    "plantilla" TEXT NOT NULL DEFAULT 'oscura',
    "pdf_key" TEXT,
    "estado" "estado_recibo" NOT NULL DEFAULT 'EMITIDO',
    "motivo_anulacion" TEXT,
    "anulado_por" UUID,
    "anulado_en" TIMESTAMPTZ(3),
    "reemplazado_por" UUID,
    "emitido_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recibos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cambios_plan" (
    "id" UUID NOT NULL,
    "presupuesto_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "detalle" JSONB NOT NULL,
    "usuario_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cambios_plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cuentas_bancarias_estudio" (
    "id" UUID NOT NULL,
    "moneda" "moneda" NOT NULL,
    "banco" TEXT NOT NULL,
    "titular" TEXT NOT NULL,
    "cuit" TEXT NOT NULL,
    "cbu" TEXT,
    "alias" TEXT,
    "activa" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cuentas_bancarias_estudio_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "secuencias_numeracion" (
    "tipo" TEXT NOT NULL,
    "anio" INTEGER NOT NULL,
    "ultimo" INTEGER NOT NULL,

    CONSTRAINT "secuencias_numeracion_pkey" PRIMARY KEY ("tipo","anio")
);

-- CreateIndex
CREATE INDEX "cuotas_estado_fecha_prevista_idx" ON "cuotas"("estado", "fecha_prevista");

-- CreateIndex
CREATE INDEX "cuotas_obra_id_idx" ON "cuotas"("obra_id");

-- CreateIndex
CREATE UNIQUE INDEX "cuotas_presupuesto_id_numero_key" ON "cuotas"("presupuesto_id", "numero");

-- CreateIndex
CREATE INDEX "comprobantes_cuota_id_idx" ON "comprobantes"("cuota_id");

-- CreateIndex
CREATE INDEX "comprobantes_estado_idx" ON "comprobantes"("estado");

-- CreateIndex
CREATE UNIQUE INDEX "pagos_cuota_id_key" ON "pagos"("cuota_id");

-- CreateIndex
CREATE UNIQUE INDEX "recibos_numero_key" ON "recibos"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "recibos_reemplazado_por_key" ON "recibos"("reemplazado_por");

-- CreateIndex
CREATE INDEX "recibos_pago_id_idx" ON "recibos"("pago_id");

-- CreateIndex
CREATE UNIQUE INDEX "cambios_plan_presupuesto_id_version_key" ON "cambios_plan"("presupuesto_id", "version");

-- CreateIndex
CREATE INDEX "cuentas_bancarias_estudio_moneda_activa_idx" ON "cuentas_bancarias_estudio"("moneda", "activa");

-- AddForeignKey
ALTER TABLE "cuotas" ADD CONSTRAINT "cuotas_presupuesto_id_fkey" FOREIGN KEY ("presupuesto_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_cuota_id_fkey" FOREIGN KEY ("cuota_id") REFERENCES "cuotas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos" ADD CONSTRAINT "pagos_cuota_id_fkey" FOREIGN KEY ("cuota_id") REFERENCES "cuotas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recibos" ADD CONSTRAINT "recibos_pago_id_fkey" FOREIGN KEY ("pago_id") REFERENCES "pagos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_plan" ADD CONSTRAINT "cambios_plan_presupuesto_id_fkey" FOREIGN KEY ("presupuesto_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Reglas que Prisma no expresa (plan 004 §5).
ALTER TABLE "cuotas" ADD CONSTRAINT "cuotas_monto_positivo" CHECK ("monto" > 0);
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_monto_positivo" CHECK ("monto_declarado" > 0);
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_rechazo_con_motivo"
  CHECK (("estado" = 'RECHAZADO') = ("motivo_rechazo" IS NOT NULL));
ALTER TABLE "pagos" ADD CONSTRAINT "pagos_monto_positivo" CHECK ("monto" > 0);
ALTER TABLE "recibos" ADD CONSTRAINT "recibos_anulacion_completa"
  CHECK (("estado" = 'ANULADO') = ("motivo_anulacion" IS NOT NULL AND "anulado_en" IS NOT NULL AND "anulado_por" IS NOT NULL));
ALTER TABLE "cuentas_bancarias_estudio" ADD CONSTRAINT "cuentas_cbu_o_alias"
  CHECK ("cbu" IS NOT NULL OR "alias" IS NOT NULL);
