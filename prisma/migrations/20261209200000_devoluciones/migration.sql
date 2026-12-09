-- AlterEnum
ALTER TYPE "estado_liquidacion" ADD VALUE 'SALDADA';

-- AlterTable
ALTER TABLE "liquidaciones_cancelacion" ADD COLUMN     "cuota_id" UUID,
ADD COLUMN     "saldada_en" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "devoluciones" (
    "id" UUID NOT NULL,
    "liquidacion_id" UUID NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "moneda" "moneda" NOT NULL,
    "medio" "medio_pago" NOT NULL,
    "fecha" DATE NOT NULL,
    "adjunto_id" UUID NOT NULL,
    "numero" TEXT NOT NULL,
    "pdf_key" TEXT,
    "registrada_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "devoluciones_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "devoluciones_liquidacion_id_key" ON "devoluciones"("liquidacion_id");

-- CreateIndex
CREATE UNIQUE INDEX "devoluciones_numero_key" ON "devoluciones"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "liquidaciones_cancelacion_cuota_id_key" ON "liquidaciones_cancelacion"("cuota_id");

-- AddForeignKey
ALTER TABLE "devoluciones" ADD CONSTRAINT "devoluciones_liquidacion_id_fkey" FOREIGN KEY ("liquidacion_id") REFERENCES "liquidaciones_cancelacion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- T036: confirmada o saldada llevan quién y cuándo confirmó; solo la saldada
-- lleva saldada_en. Sin nombrar 'SALDADA': un valor nuevo del enum no se
-- puede usar en la misma transacción que lo agrega.
ALTER TABLE "liquidaciones_cancelacion" DROP CONSTRAINT "liquidaciones_confirmada_check";
ALTER TABLE "liquidaciones_cancelacion" ADD CONSTRAINT "liquidaciones_confirmada_check"
  CHECK (("estado" = 'PROPUESTA') = ("confirmado_por" IS NULL AND "confirmado_en" IS NULL));
ALTER TABLE "liquidaciones_cancelacion" ADD CONSTRAINT "liquidaciones_saldada_check"
  CHECK (("estado" NOT IN ('PROPUESTA', 'CONFIRMADA')) = ("saldada_en" IS NOT NULL));
