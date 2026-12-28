-- Spec 012: gastos del cliente (plan §5). Migración aditiva: siete enums y cinco tablas nuevas; no toca tablas existentes.
-- CreateEnum
CREATE TYPE "modalidad_cuenta_cliente" AS ENUM ('CUENTA_CORRIENTE', 'FONDO_ANTICIPADO');

-- CreateEnum
CREATE TYPE "estado_solicitud_gasto" AS ENUM ('POR_APROBAR', 'APROBADA', 'RECHAZADA');

-- CreateEnum
CREATE TYPE "estado_gasto_cliente" AS ENUM ('CARGADO', 'PENDIENTE_ACEPTACION', 'ACEPTADO', 'RECHAZADO', 'PAGADO');

-- CreateEnum
CREATE TYPE "origen_gasto_cliente" AS ENUM ('MANUAL', 'COMPRA_MATERIAL');

-- CreateEnum
CREATE TYPE "a_nombre_de" AS ENUM ('CLIENTE', 'ESTUDIO');

-- CreateEnum
CREATE TYPE "tipo_movimiento_cuenta" AS ENUM ('PAGO_SALDO', 'DEPOSITO', 'DEVOLUCION');

-- CreateEnum
CREATE TYPE "estado_movimiento_cuenta" AS ENUM ('SUBIDO', 'VALIDADO', 'RECHAZADO');

-- CreateTable
CREATE TABLE "cuentas_cliente" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "moneda" "moneda" NOT NULL,
    "modalidad" "modalidad_cuenta_cliente" NOT NULL,
    "umbral" DECIMAL(14,2),
    "minimo_reposicion" DECIMAL(14,2),
    "creada_por" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cuentas_cliente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cambios_cuenta_cliente" (
    "id" UUID NOT NULL,
    "cuenta_id" UUID NOT NULL,
    "detalle" JSONB NOT NULL,
    "usuario_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cambios_cuenta_cliente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "solicitudes_gasto_cliente" (
    "id" UUID NOT NULL,
    "cuenta_id" UUID NOT NULL,
    "concepto" VARCHAR(200) NOT NULL,
    "proveedor" VARCHAR(200),
    "monto_estimado" DECIMAL(14,2) NOT NULL,
    "nota" VARCHAR(500),
    "estado" "estado_solicitud_gasto" NOT NULL DEFAULT 'POR_APROBAR',
    "solicitada_por" UUID NOT NULL,
    "respondida_por" UUID,
    "respondida_en" TIMESTAMPTZ(3),
    "motivo" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "solicitudes_gasto_cliente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gastos_cliente" (
    "id" UUID NOT NULL,
    "cuenta_id" UUID NOT NULL,
    "origen" "origen_gasto_cliente" NOT NULL,
    "solicitud_id" UUID,
    "compra_id" UUID,
    "concepto" VARCHAR(200) NOT NULL,
    "proveedor" VARCHAR(200) NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "fecha" DATE NOT NULL,
    "a_nombre_de" "a_nombre_de",
    "ticket_archivo_id" UUID,
    "estado" "estado_gasto_cliente" NOT NULL,
    "computable_en" TIMESTAMPTZ(3),
    "cargado_por" UUID NOT NULL,
    "aceptado_por" UUID,
    "aceptado_en" TIMESTAMPTZ(3),
    "rechazado_por" UUID,
    "rechazado_en" TIMESTAMPTZ(3),
    "motivo_rechazo" TEXT,
    "pagado_en" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gastos_cliente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "movimientos_cuenta_cliente" (
    "id" UUID NOT NULL,
    "cuenta_id" UUID NOT NULL,
    "tipo" "tipo_movimiento_cuenta" NOT NULL,
    "estado" "estado_movimiento_cuenta" NOT NULL,
    "monto_declarado" DECIMAL(14,2) NOT NULL,
    "monto" DECIMAL(14,2),
    "fecha" DATE NOT NULL,
    "fecha_acreditacion" DATE,
    "medio" "medio_pago" NOT NULL,
    "comprobante_archivo_id" UUID NOT NULL,
    "subido_por" UUID NOT NULL,
    "revisado_por" UUID,
    "revisado_en" TIMESTAMPTZ(3),
    "motivo_rechazo" TEXT,
    "recibo_numero" TEXT,
    "recibo_pdf_key" TEXT,
    "recibo_emitido_en" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "movimientos_cuenta_cliente_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cuentas_cliente_obra_id_moneda_key" ON "cuentas_cliente"("obra_id", "moneda");

-- CreateIndex
CREATE INDEX "cambios_cuenta_cliente_cuenta_id_created_at_idx" ON "cambios_cuenta_cliente"("cuenta_id", "created_at");

-- CreateIndex
CREATE INDEX "solicitudes_gasto_cliente_cuenta_id_estado_idx" ON "solicitudes_gasto_cliente"("cuenta_id", "estado");

-- CreateIndex
CREATE UNIQUE INDEX "gastos_cliente_solicitud_id_key" ON "gastos_cliente"("solicitud_id");

-- CreateIndex
CREATE UNIQUE INDEX "gastos_cliente_compra_id_key" ON "gastos_cliente"("compra_id");

-- CreateIndex
CREATE UNIQUE INDEX "gastos_cliente_ticket_archivo_id_key" ON "gastos_cliente"("ticket_archivo_id");

-- CreateIndex
CREATE INDEX "gastos_cliente_cuenta_id_estado_idx" ON "gastos_cliente"("cuenta_id", "estado");

-- CreateIndex
CREATE INDEX "gastos_cliente_cuenta_id_computable_en_id_idx" ON "gastos_cliente"("cuenta_id", "computable_en", "id");

-- CreateIndex
CREATE UNIQUE INDEX "movimientos_cuenta_cliente_comprobante_archivo_id_key" ON "movimientos_cuenta_cliente"("comprobante_archivo_id");

-- CreateIndex
CREATE UNIQUE INDEX "movimientos_cuenta_cliente_recibo_numero_key" ON "movimientos_cuenta_cliente"("recibo_numero");

-- CreateIndex
CREATE INDEX "movimientos_cuenta_cliente_cuenta_id_estado_idx" ON "movimientos_cuenta_cliente"("cuenta_id", "estado");

-- CreateIndex
CREATE INDEX "movimientos_cuenta_cliente_estado_idx" ON "movimientos_cuenta_cliente"("estado");

-- AddForeignKey
ALTER TABLE "cuentas_cliente" ADD CONSTRAINT "cuentas_cliente_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cuentas_cliente" ADD CONSTRAINT "cuentas_cliente_creada_por_fkey" FOREIGN KEY ("creada_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_cuenta_cliente" ADD CONSTRAINT "cambios_cuenta_cliente_cuenta_id_fkey" FOREIGN KEY ("cuenta_id") REFERENCES "cuentas_cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_cuenta_cliente" ADD CONSTRAINT "cambios_cuenta_cliente_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_gasto_cliente" ADD CONSTRAINT "solicitudes_gasto_cliente_cuenta_id_fkey" FOREIGN KEY ("cuenta_id") REFERENCES "cuentas_cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_gasto_cliente" ADD CONSTRAINT "solicitudes_gasto_cliente_solicitada_por_fkey" FOREIGN KEY ("solicitada_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_gasto_cliente" ADD CONSTRAINT "solicitudes_gasto_cliente_respondida_por_fkey" FOREIGN KEY ("respondida_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_cuenta_id_fkey" FOREIGN KEY ("cuenta_id") REFERENCES "cuentas_cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_solicitud_id_fkey" FOREIGN KEY ("solicitud_id") REFERENCES "solicitudes_gasto_cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_compra_id_fkey" FOREIGN KEY ("compra_id") REFERENCES "compras_material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_ticket_archivo_id_fkey" FOREIGN KEY ("ticket_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_cargado_por_fkey" FOREIGN KEY ("cargado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_aceptado_por_fkey" FOREIGN KEY ("aceptado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_rechazado_por_fkey" FOREIGN KEY ("rechazado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimientos_cuenta_cliente" ADD CONSTRAINT "movimientos_cuenta_cliente_cuenta_id_fkey" FOREIGN KEY ("cuenta_id") REFERENCES "cuentas_cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimientos_cuenta_cliente" ADD CONSTRAINT "movimientos_cuenta_cliente_comprobante_archivo_id_fkey" FOREIGN KEY ("comprobante_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimientos_cuenta_cliente" ADD CONSTRAINT "movimientos_cuenta_cliente_subido_por_fkey" FOREIGN KEY ("subido_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimientos_cuenta_cliente" ADD CONSTRAINT "movimientos_cuenta_cliente_revisado_por_fkey" FOREIGN KEY ("revisado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- Reglas que Prisma no expresa (plan 012 §5). Las validaciones del servicio llegan antes: estos CHECK son la red.
-- Cuenta: umbral y mínimo por obra opcionales (regla 6, H7); el saldo no se guarda (H5).
ALTER TABLE "cuentas_cliente" ADD CONSTRAINT "cuentas_cliente_umbral_ck" CHECK ("umbral" IS NULL OR "umbral" > 0);
ALTER TABLE "cuentas_cliente" ADD CONSTRAINT "cuentas_cliente_minimo_ck" CHECK ("minimo_reposicion" IS NULL OR "minimo_reposicion" >= 0);
-- Solicitud: POR_APROBAR ⇔ sin respuesta; RECHAZADA ⇒ motivo (H3).
ALTER TABLE "solicitudes_gasto_cliente" ADD CONSTRAINT "solicitudes_gasto_cliente_monto_ck" CHECK ("monto_estimado" > 0);
ALTER TABLE "solicitudes_gasto_cliente" ADD CONSTRAINT "solicitudes_gasto_cliente_respuesta_ck"
  CHECK (("estado" = 'POR_APROBAR') = ("respondida_por" IS NULL) AND ("respondida_por" IS NULL) = ("respondida_en" IS NULL));
ALTER TABLE "solicitudes_gasto_cliente" ADD CONSTRAINT "solicitudes_gasto_cliente_motivo_ck"
  CHECK ("estado" <> 'RECHAZADA' OR "motivo" IS NOT NULL);
-- Gasto: MANUAL ⇔ sin compra; MANUAL ⇒ a nombre de; pendiente solo manual y sin ticket (regla 1);
-- computable ⇔ CARGADO, ACEPTADO o PAGADO; PAGADO ⇔ pagado_en; RECHAZADO ⇒ motivo (CA-2.5).
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_monto_ck" CHECK ("monto" > 0);
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_origen_ck"
  CHECK (("origen" = 'MANUAL') = ("compra_id" IS NULL));
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_a_nombre_de_ck"
  CHECK ("origen" <> 'MANUAL' OR "a_nombre_de" IS NOT NULL);
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_pendiente_ck"
  CHECK ("estado" <> 'PENDIENTE_ACEPTACION' OR ("origen" = 'MANUAL' AND "ticket_archivo_id" IS NULL));
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_computable_ck"
  CHECK (("estado" IN ('CARGADO', 'ACEPTADO', 'PAGADO')) = ("computable_en" IS NOT NULL));
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_pagado_ck"
  CHECK (("estado" = 'PAGADO') = ("pagado_en" IS NOT NULL));
ALTER TABLE "gastos_cliente" ADD CONSTRAINT "gastos_cliente_motivo_ck"
  CHECK ("estado" <> 'RECHAZADO' OR "motivo_rechazo" IS NOT NULL);
-- Movimiento: VALIDADO ⇔ monto y fecha de acreditación; recibo REC solo en cobros validados (regla 5);
-- la devolución nace VALIDADA y sin recibo (H8); RECHAZADO ⇒ motivo.
ALTER TABLE "movimientos_cuenta_cliente" ADD CONSTRAINT "movimientos_cuenta_cliente_monto_ck"
  CHECK ("monto_declarado" > 0 AND ("monto" IS NULL OR "monto" > 0));
ALTER TABLE "movimientos_cuenta_cliente" ADD CONSTRAINT "movimientos_cuenta_cliente_validado_ck"
  CHECK (("estado" = 'VALIDADO') = ("monto" IS NOT NULL AND "fecha_acreditacion" IS NOT NULL));
ALTER TABLE "movimientos_cuenta_cliente" ADD CONSTRAINT "movimientos_cuenta_cliente_recibo_ck"
  CHECK (("tipo" <> 'DEVOLUCION' AND "estado" = 'VALIDADO') = ("recibo_numero" IS NOT NULL));
ALTER TABLE "movimientos_cuenta_cliente" ADD CONSTRAINT "movimientos_cuenta_cliente_devolucion_ck"
  CHECK ("tipo" <> 'DEVOLUCION' OR ("estado" = 'VALIDADO' AND "recibo_numero" IS NULL));
ALTER TABLE "movimientos_cuenta_cliente" ADD CONSTRAINT "movimientos_cuenta_cliente_motivo_ck"
  CHECK ("estado" <> 'RECHAZADO' OR "motivo_rechazo" IS NOT NULL);
