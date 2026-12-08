-- T043 (H21, Constitución IV): revocar un contacto adicional no borra el
-- vínculo; pasa a REVOCADO con la fecha y quién lo revocó. Solo los ACTIVO
-- dan acceso (alcance, permisos y la ficha los ignoran).

-- CreateEnum
CREATE TYPE "estado_contacto_adicional" AS ENUM ('ACTIVO', 'REVOCADO');

-- AlterTable
ALTER TABLE "contactos_adicionales" ADD COLUMN     "estado" "estado_contacto_adicional" NOT NULL DEFAULT 'ACTIVO',
ADD COLUMN     "revocado_en" TIMESTAMPTZ(3),
ADD COLUMN     "revocado_por_id" UUID;

-- AddForeignKey
ALTER TABLE "contactos_adicionales" ADD CONSTRAINT "contactos_adicionales_revocado_por_id_fkey" FOREIGN KEY ("revocado_por_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Manual: REVOCADO si y solo si tiene fecha y autor de la revocación.
ALTER TABLE "contactos_adicionales" ADD CONSTRAINT "contactos_adicionales_revocacion_check"
  CHECK (
    ("estado" = 'ACTIVO' AND "revocado_en" IS NULL AND "revocado_por_id" IS NULL)
    OR ("estado" = 'REVOCADO' AND "revocado_en" IS NOT NULL AND "revocado_por_id" IS NOT NULL)
  );

-- Manual: el único pasa a parcial. Un solo vínculo ACTIVO por contacto y
-- cliente (también con dos altas simultáneas); los revocados quedan como
-- historial y volver a invitar crea un vínculo nuevo.
DROP INDEX "contactos_adicionales_usuario_id_cliente_id_key";

CREATE UNIQUE INDEX "contactos_adicionales_activo_key"
  ON "contactos_adicionales" ("usuario_id", "cliente_id")
  WHERE "estado" = 'ACTIVO';

-- CreateIndex
CREATE INDEX "contactos_adicionales_usuario_id_idx" ON "contactos_adicionales"("usuario_id");
