-- CreateEnum
CREATE TYPE "estado_obra" AS ENUM ('PENDIENTE_DE_INICIO', 'EN_CURSO', 'SUSPENDIDA', 'FINALIZADA', 'EN_GARANTIA', 'CERRADA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "estado_item_checklist" AS ENUM ('PENDIENTE', 'COMPLETO');

-- CreateEnum
CREATE TYPE "estado_liquidacion" AS ENUM ('PROPUESTA', 'CONFIRMADA');

-- CreateTable
CREATE TABLE "obras" (
    "id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "cliente_id" UUID NOT NULL,
    "presupuesto_id" UUID NOT NULL,
    "estado" "estado_obra" NOT NULL DEFAULT 'PENDIENTE_DE_INICIO',
    "tiene_diseno" BOOLEAN NOT NULL DEFAULT false,
    "disenador_id" UUID,
    "meses_garantia" INTEGER NOT NULL,
    "fecha_inicio" TIMESTAMPTZ(3),
    "fecha_fin_estimada" DATE,
    "fecha_fin_real" DATE,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "obras_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fichas_tecnicas" (
    "obra_id" UUID NOT NULL,
    "direccion" TEXT NOT NULL,
    "superficie_total" DECIMAL(10,2),
    "superficie_intervenir" DECIMAL(10,2),
    "tipo_inmueble" "tipo_inmueble",
    "piso" TEXT,
    "ascensor" BOOLEAN,
    "estructura" TEXT,
    "estado_previo" TEXT,
    "servicios" JSONB,
    "acopio" TEXT,
    "horarios_permitidos" JSONB,
    "reglamento" JSONB,
    "gremios" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "permisos" JSONB,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fichas_tecnicas_pkey" PRIMARY KEY ("obra_id")
);

-- CreateTable
CREATE TABLE "historial_ficha" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "campo" TEXT NOT NULL,
    "antes" JSONB,
    "despues" JSONB,
    "usuario_id" UUID NOT NULL,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "historial_ficha_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "items_checklist" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "ambiente" TEXT NOT NULL,
    "concepto" TEXT NOT NULL,
    "medidas" TEXT,
    "modelo" TEXT,
    "foto_archivo_id" UUID,
    "fecha_limite" DATE,
    "estado" "estado_item_checklist" NOT NULL DEFAULT 'PENDIENTE',
    "completado_por" UUID,
    "completado_en" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "items_checklist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cambios_estado_obra" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "de" "estado_obra",
    "a" "estado_obra" NOT NULL,
    "motivo" TEXT,
    "visible_cliente" BOOLEAN NOT NULL DEFAULT false,
    "usuario_id" UUID,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cambios_estado_obra_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "liquidaciones_cancelacion" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "moneda" "moneda" NOT NULL,
    "cobrado" DECIMAL(14,2) NOT NULL,
    "ejecutado" DECIMAL(14,2) NOT NULL,
    "comprometido" DECIMAL(14,2) NOT NULL,
    "gastos" DECIMAL(14,2) NOT NULL,
    "saldo" DECIMAL(14,2) NOT NULL,
    "estado" "estado_liquidacion" NOT NULL DEFAULT 'PROPUESTA',
    "confirmado_por" UUID,
    "confirmado_en" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "liquidaciones_cancelacion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "obras_presupuesto_id_key" ON "obras"("presupuesto_id");

-- CreateIndex
CREATE INDEX "obras_cliente_id_idx" ON "obras"("cliente_id");

-- CreateIndex
CREATE INDEX "obras_estado_fecha_fin_estimada_idx" ON "obras"("estado", "fecha_fin_estimada");

-- CreateIndex
CREATE INDEX "obras_disenador_id_idx" ON "obras"("disenador_id");

-- CreateIndex
CREATE INDEX "historial_ficha_obra_id_fecha_idx" ON "historial_ficha"("obra_id", "fecha");

-- CreateIndex
CREATE INDEX "items_checklist_obra_id_ambiente_idx" ON "items_checklist"("obra_id", "ambiente");

-- CreateIndex
CREATE INDEX "items_checklist_estado_fecha_limite_idx" ON "items_checklist"("estado", "fecha_limite");

-- CreateIndex
CREATE INDEX "cambios_estado_obra_obra_id_fecha_idx" ON "cambios_estado_obra"("obra_id", "fecha");

-- CreateIndex
CREATE UNIQUE INDEX "liquidaciones_cancelacion_obra_id_moneda_key" ON "liquidaciones_cancelacion"("obra_id", "moneda");

-- AddForeignKey
ALTER TABLE "obras" ADD CONSTRAINT "obras_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obras" ADD CONSTRAINT "obras_presupuesto_id_fkey" FOREIGN KEY ("presupuesto_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obras" ADD CONSTRAINT "obras_disenador_id_fkey" FOREIGN KEY ("disenador_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fichas_tecnicas" ADD CONSTRAINT "fichas_tecnicas_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "historial_ficha" ADD CONSTRAINT "historial_ficha_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items_checklist" ADD CONSTRAINT "items_checklist_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_estado_obra" ADD CONSTRAINT "cambios_estado_obra_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "liquidaciones_cancelacion" ADD CONSTRAINT "liquidaciones_cancelacion_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A mano: la garantía no es negativa y una liquidación confirmada dice quién y cuándo.
ALTER TABLE "obras" ADD CONSTRAINT "obras_meses_garantia_check" CHECK ("meses_garantia" >= 0);
ALTER TABLE "liquidaciones_cancelacion" ADD CONSTRAINT "liquidaciones_confirmada_check"
  CHECK (("estado" = 'CONFIRMADA') = ("confirmado_por" IS NOT NULL AND "confirmado_en" IS NOT NULL));
