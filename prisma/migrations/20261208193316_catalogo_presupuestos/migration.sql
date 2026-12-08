-- CreateEnum
CREATE TYPE "estado_item_catalogo" AS ENUM ('ACTIVO', 'INACTIVO');

-- CreateEnum
CREATE TYPE "tipo_presupuesto" AS ENUM ('OBRA', 'ENCARGO');

-- CreateEnum
CREATE TYPE "moneda" AS ENUM ('ARS', 'USD');

-- CreateEnum
CREATE TYPE "estado_presupuesto" AS ENUM ('BORRADOR', 'ENVIADO', 'VISTO', 'ACEPTADO', 'CAMBIOS_SOLICITADOS', 'VENCIDO', 'ANULADO');

-- CreateEnum
CREATE TYPE "estado_partida" AS ENUM ('PENDIENTE', 'ACEPTADA');

-- CreateEnum
CREATE TYPE "disparador_cuota" AS ENUM ('AL_ACEPTAR', 'FECHA', 'HITO_CRONOGRAMA', 'HITO_EVENTO', 'RELATIVO');

-- CreateTable
CREATE TABLE "rubros" (
    "id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "etapa_defecto" TEXT NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rubros_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "items_catalogo" (
    "id" UUID NOT NULL,
    "rubro_id" UUID NOT NULL,
    "descripcion" VARCHAR(300) NOT NULL,
    "unidad" TEXT NOT NULL,
    "costo_mo" DECIMAL(14,2) NOT NULL,
    "precio_mo" DECIMAL(14,2) NOT NULL,
    "costo_mat" DECIMAL(14,2) NOT NULL,
    "precio_mat" DECIMAL(14,2) NOT NULL,
    "rendimiento" DECIMAL(12,3),
    "estado" "estado_item_catalogo" NOT NULL DEFAULT 'ACTIVO',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "items_catalogo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "aumentos_masivos" (
    "id" UUID NOT NULL,
    "rubro_ids" UUID[],
    "porcentaje" DECIMAL(7,3) NOT NULL,
    "campos" TEXT[],
    "usuario_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aumentos_masivos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plantillas" (
    "id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "tipo" "tipo_presupuesto" NOT NULL,
    "estructura" JSONB NOT NULL,
    "clausula_ids" UUID[],
    "plan_tipo" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "plantillas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clausulas" (
    "id" UUID NOT NULL,
    "titulo" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "clausulas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "numeracion_presupuestos" (
    "anio" INTEGER NOT NULL,
    "ultimo" INTEGER NOT NULL,

    CONSTRAINT "numeracion_presupuestos_pkey" PRIMARY KEY ("anio")
);

-- CreateTable
CREATE TABLE "presupuestos" (
    "id" UUID NOT NULL,
    "numero" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "version_anterior_id" UUID,
    "cliente_id" UUID NOT NULL,
    "obra_id" UUID,
    "tipo" "tipo_presupuesto" NOT NULL,
    "objeto" TEXT NOT NULL,
    "direccion" TEXT NOT NULL,
    "moneda" "moneda" NOT NULL DEFAULT 'ARS',
    "estado" "estado_presupuesto" NOT NULL DEFAULT 'BORRADOR',
    "vigencia_dias" INTEGER NOT NULL,
    "vence_en" TIMESTAMPTZ(3),
    "pct_imprevistos" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "discrimina_iva" BOOLEAN NOT NULL DEFAULT false,
    "token_hash" TEXT,
    "pdf_key" TEXT,
    "motivo_anulacion" TEXT,
    "enviado_en" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "presupuestos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ambientes_presupuesto" (
    "id" UUID NOT NULL,
    "presupuesto_id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "orden" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ambientes_presupuesto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "items_presupuesto" (
    "id" UUID NOT NULL,
    "ambiente_id" UUID NOT NULL,
    "item_catalogo_id" UUID,
    "rubro_id" UUID NOT NULL,
    "descripcion" VARCHAR(300) NOT NULL,
    "unidad" TEXT NOT NULL,
    "cantidad" DECIMAL(12,3) NOT NULL,
    "costo_mo" DECIMAL(14,2) NOT NULL,
    "precio_mo" DECIMAL(14,2) NOT NULL,
    "costo_mat" DECIMAL(14,2) NOT NULL,
    "precio_mat" DECIMAL(14,2) NOT NULL,
    "rendimiento" DECIMAL(12,3),
    "mat_a_cargo_cliente" BOOLEAN NOT NULL DEFAULT false,
    "orden" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "items_presupuesto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partidas" (
    "id" UUID NOT NULL,
    "presupuesto_id" UUID NOT NULL,
    "numero" INTEGER NOT NULL,
    "titulo" TEXT NOT NULL,
    "vinietas" TEXT[],
    "incluye" TEXT[],
    "no_incluye" TEXT[],
    "plano_key" TEXT,
    "costo" DECIMAL(14,2) NOT NULL,
    "precio" DECIMAL(14,2) NOT NULL,
    "estado" "estado_partida" NOT NULL DEFAULT 'PENDIENTE',
    "vence_en" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "partidas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cuotas_plan" (
    "id" UUID NOT NULL,
    "presupuesto_id" UUID NOT NULL,
    "numero" INTEGER NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "porcentaje" DECIMAL(7,4),
    "disparador_tipo" "disparador_cuota" NOT NULL,
    "disparador_valor" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cuotas_plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clausulas_presupuesto" (
    "presupuesto_id" UUID NOT NULL,
    "orden" INTEGER NOT NULL,
    "titulo" TEXT NOT NULL,
    "texto_final" TEXT NOT NULL,

    CONSTRAINT "clausulas_presupuesto_pkey" PRIMARY KEY ("presupuesto_id","orden")
);

-- CreateTable
CREATE TABLE "aperturas" (
    "id" UUID NOT NULL,
    "presupuesto_id" UUID NOT NULL,
    "ip" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aperturas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "aceptaciones" (
    "id" UUID NOT NULL,
    "presupuesto_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "partida_ids" UUID[],
    "usuario_id" UUID,
    "ip" TEXT NOT NULL,
    "user_agent" TEXT NOT NULL,
    "terminos_texto" TEXT NOT NULL,
    "pdf_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aceptaciones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "solicitudes_cambios" (
    "id" UUID NOT NULL,
    "presupuesto_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "comentario" TEXT NOT NULL,
    "usuario_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "solicitudes_cambios_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rubros_nombre_key" ON "rubros"("nombre");

-- CreateIndex
CREATE INDEX "items_catalogo_rubro_id_estado_idx" ON "items_catalogo"("rubro_id", "estado");

-- CreateIndex
CREATE UNIQUE INDEX "presupuestos_version_anterior_id_key" ON "presupuestos"("version_anterior_id");

-- CreateIndex
CREATE UNIQUE INDEX "presupuestos_token_hash_key" ON "presupuestos"("token_hash");

-- CreateIndex
CREATE INDEX "presupuestos_cliente_id_idx" ON "presupuestos"("cliente_id");

-- CreateIndex
CREATE INDEX "presupuestos_estado_vence_en_idx" ON "presupuestos"("estado", "vence_en");

-- CreateIndex
CREATE UNIQUE INDEX "presupuestos_numero_version_key" ON "presupuestos"("numero", "version");

-- CreateIndex
CREATE INDEX "ambientes_presupuesto_presupuesto_id_idx" ON "ambientes_presupuesto"("presupuesto_id");

-- CreateIndex
CREATE INDEX "items_presupuesto_ambiente_id_idx" ON "items_presupuesto"("ambiente_id");

-- CreateIndex
CREATE INDEX "items_presupuesto_item_catalogo_id_idx" ON "items_presupuesto"("item_catalogo_id");

-- CreateIndex
CREATE UNIQUE INDEX "partidas_presupuesto_id_numero_key" ON "partidas"("presupuesto_id", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "cuotas_plan_presupuesto_id_numero_key" ON "cuotas_plan"("presupuesto_id", "numero");

-- CreateIndex
CREATE INDEX "aperturas_presupuesto_id_idx" ON "aperturas"("presupuesto_id");

-- CreateIndex
CREATE UNIQUE INDEX "aceptaciones_presupuesto_id_version_key" ON "aceptaciones"("presupuesto_id", "version");

-- CreateIndex
CREATE INDEX "solicitudes_cambios_presupuesto_id_idx" ON "solicitudes_cambios"("presupuesto_id");

-- AddForeignKey
ALTER TABLE "items_catalogo" ADD CONSTRAINT "items_catalogo_rubro_id_fkey" FOREIGN KEY ("rubro_id") REFERENCES "rubros"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "presupuestos" ADD CONSTRAINT "presupuestos_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "presupuestos" ADD CONSTRAINT "presupuestos_version_anterior_id_fkey" FOREIGN KEY ("version_anterior_id") REFERENCES "presupuestos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ambientes_presupuesto" ADD CONSTRAINT "ambientes_presupuesto_presupuesto_id_fkey" FOREIGN KEY ("presupuesto_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items_presupuesto" ADD CONSTRAINT "items_presupuesto_ambiente_id_fkey" FOREIGN KEY ("ambiente_id") REFERENCES "ambientes_presupuesto"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items_presupuesto" ADD CONSTRAINT "items_presupuesto_item_catalogo_id_fkey" FOREIGN KEY ("item_catalogo_id") REFERENCES "items_catalogo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items_presupuesto" ADD CONSTRAINT "items_presupuesto_rubro_id_fkey" FOREIGN KEY ("rubro_id") REFERENCES "rubros"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partidas" ADD CONSTRAINT "partidas_presupuesto_id_fkey" FOREIGN KEY ("presupuesto_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cuotas_plan" ADD CONSTRAINT "cuotas_plan_presupuesto_id_fkey" FOREIGN KEY ("presupuesto_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clausulas_presupuesto" ADD CONSTRAINT "clausulas_presupuesto_presupuesto_id_fkey" FOREIGN KEY ("presupuesto_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aperturas" ADD CONSTRAINT "aperturas_presupuesto_id_fkey" FOREIGN KEY ("presupuesto_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aceptaciones" ADD CONSTRAINT "aceptaciones_presupuesto_id_fkey" FOREIGN KEY ("presupuesto_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_cambios" ADD CONSTRAINT "solicitudes_cambios_presupuesto_id_fkey" FOREIGN KEY ("presupuesto_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Restricciones que Prisma no expresa (plan 003 §5).
-- Montos y cantidades nunca negativos.
ALTER TABLE "items_catalogo" ADD CONSTRAINT "items_catalogo_montos_check"
  CHECK ("costo_mo" >= 0 AND "precio_mo" >= 0 AND "costo_mat" >= 0 AND "precio_mat" >= 0
         AND ("rendimiento" IS NULL OR "rendimiento" > 0));
ALTER TABLE "items_presupuesto" ADD CONSTRAINT "items_presupuesto_montos_check"
  CHECK ("cantidad" >= 0 AND "costo_mo" >= 0 AND "precio_mo" >= 0 AND "costo_mat" >= 0 AND "precio_mat" >= 0
         AND ("rendimiento" IS NULL OR "rendimiento" > 0));
ALTER TABLE "partidas" ADD CONSTRAINT "partidas_montos_check"
  CHECK ("costo" >= 0 AND "precio" >= 0 AND "numero" > 0);
ALTER TABLE "cuotas_plan" ADD CONSTRAINT "cuotas_plan_montos_check"
  CHECK ("monto" >= 0 AND "numero" > 0 AND ("porcentaje" IS NULL OR ("porcentaje" >= 0 AND "porcentaje" <= 100)));
-- Una obra se presupuesta en ARS a precio fijo; un encargo admite USD (CA-7.1, Constitución VII).
ALTER TABLE "presupuestos" ADD CONSTRAINT "presupuestos_moneda_check"
  CHECK ("tipo" = 'ENCARGO' OR "moneda" = 'ARS');
ALTER TABLE "presupuestos" ADD CONSTRAINT "presupuestos_valores_check"
  CHECK ("version" > 0 AND "vigencia_dias" > 0
         AND "pct_imprevistos" >= 0 AND "pct_imprevistos" <= 100);
-- Anular exige motivo (estados.md).
ALTER TABLE "presupuestos" ADD CONSTRAINT "presupuestos_anulado_check"
  CHECK ("estado" <> 'ANULADO' OR "motivo_anulacion" IS NOT NULL);
ALTER TABLE "numeracion_presupuestos" ADD CONSTRAINT "numeracion_presupuestos_check"
  CHECK ("ultimo" > 0);
