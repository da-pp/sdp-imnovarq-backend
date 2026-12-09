-- DropIndex
DROP INDEX "aceptaciones_presupuesto_id_version_key";

-- AlterTable
ALTER TABLE "clausulas_presupuesto" ADD COLUMN     "clausula_id" UUID,
ADD COLUMN     "texto" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "presupuestos" ADD COLUMN     "plan_pendiente" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "relevamiento_id" UUID,
ADD COLUMN     "token_cifrado" TEXT,
ADD COLUMN     "variables" JSONB NOT NULL DEFAULT '{}';

-- CreateIndex
CREATE INDEX "aceptaciones_presupuesto_id_version_idx" ON "aceptaciones"("presupuesto_id", "version");

-- AddForeignKey
ALTER TABLE "presupuestos" ADD CONSTRAINT "presupuestos_relevamiento_id_fkey" FOREIGN KEY ("relevamiento_id") REFERENCES "relevamientos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
