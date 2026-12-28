-- Spec 009: materiales y entregas. Amplía los pedidos de la 007 (CA-1.4: quedan PEDIDO) y crea compras y entregas.
-- CreateEnum
CREATE TYPE "estado_pedido_material" AS ENUM ('PEDIDO', 'APROBADO', 'RECHAZADO', 'COMPRADO', 'ENTREGADO');

-- CreateEnum
CREATE TYPE "estado_entrega" AS ENUM ('EN_TRANSITO', 'RECIBIDO', 'CON_FALTANTES', 'CANCELADA');

-- CreateEnum
CREATE TYPE "tipo_entrega" AS ENUM ('COMPRA', 'REPOSICION', 'DIRECTA');

-- CreateEnum
CREATE TYPE "paga_compra" AS ENUM ('ESTUDIO', 'CLIENTE');

-- CreateEnum
CREATE TYPE "receptor_entrega" AS ENUM ('CONTRATISTA', 'ENCARGADO', 'CLIENTE', 'ARQUITECTA');

-- DropIndex
DROP INDEX "pedidos_material_tarea_tarea_id_idx";

-- AlterTable
ALTER TABLE "pedidos_material_tarea" DROP COLUMN "migrado_a_009",
ADD COLUMN     "cantidad_original" DECIMAL(12,3),
ADD COLUMN     "cargado_por" UUID,
ADD COLUMN     "compra_id" UUID,
ADD COLUMN     "estado" "estado_pedido_material" NOT NULL DEFAULT 'PEDIDO',
ADD COLUMN     "motivo_rechazo" TEXT,
ADD COLUMN     "nota" VARCHAR(500),
ADD COLUMN     "obra_id" UUID,
ADD COLUMN     "revisado_en" TIMESTAMPTZ(3),
ADD COLUMN     "revisado_por" UUID,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- CA-1.4: los pedidos que cargó la 007 se completan con la obra de la tarea y el contratista de la asignación.
UPDATE "pedidos_material_tarea" p SET "obra_id" = t."obra_id"
  FROM "tareas" t WHERE t."id" = p."tarea_id";
UPDATE "pedidos_material_tarea" p SET "cargado_por" = a."contratista_id"
  FROM "asignaciones_tarea" a WHERE a."id" = p."asignacion_id";
ALTER TABLE "pedidos_material_tarea" ALTER COLUMN "obra_id" SET NOT NULL,
  ALTER COLUMN "cargado_por" SET NOT NULL;

-- CreateTable
CREATE TABLE "compras_material" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "proveedor" VARCHAR(200) NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "moneda" "moneda" NOT NULL,
    "paga" "paga_compra" NOT NULL,
    "comprobante_archivo_id" UUID,
    "registrada_por" UUID NOT NULL,
    "registrada_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "compras_material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entregas_material" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "tipo" "tipo_entrega" NOT NULL,
    "compra_id" UUID,
    "origen_entrega_id" UUID,
    "fecha" DATE,
    "franja_desde" VARCHAR(5),
    "franja_hasta" VARCHAR(5),
    "fuera_reglamento" BOOLEAN NOT NULL DEFAULT false,
    "motivo_fuera_reglamento" TEXT,
    "recibe" "receptor_entrega" NOT NULL,
    "receptor_usuario_id" UUID,
    "contacto_externo_id" UUID,
    "proveedor" VARCHAR(200),
    "descripcion" VARCHAR(1000),
    "factura_archivo_id" UUID,
    "estado" "estado_entrega" NOT NULL DEFAULT 'EN_TRANSITO',
    "recibida_por" UUID,
    "recibida_en" TIMESTAMPTZ(3),
    "motivo_cancelacion" TEXT,
    "google_event_id" TEXT,
    "registrada_por" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "entregas_material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entregas_material_pedidos" (
    "entrega_id" UUID NOT NULL,
    "pedido_id" UUID NOT NULL,
    "faltante" TEXT,
    "devolver" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "entregas_material_pedidos_pkey" PRIMARY KEY ("entrega_id","pedido_id")
);

-- CreateTable
CREATE TABLE "fotos_entrega" (
    "id" UUID NOT NULL,
    "entrega_id" UUID NOT NULL,
    "archivo_id" UUID NOT NULL,
    "subida_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fotos_entrega_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "habilitaciones_inicio_tarea" (
    "id" UUID NOT NULL,
    "tarea_id" UUID NOT NULL,
    "entrega_id" UUID NOT NULL,
    "motivo" TEXT NOT NULL,
    "usuario_id" UUID NOT NULL,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "habilitaciones_inicio_tarea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cambios_estado_pedido" (
    "id" UUID NOT NULL,
    "pedido_id" UUID NOT NULL,
    "de" "estado_pedido_material",
    "a" "estado_pedido_material" NOT NULL,
    "motivo" TEXT,
    "usuario_id" UUID,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cambios_estado_pedido_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cambios_estado_entrega" (
    "id" UUID NOT NULL,
    "entrega_id" UUID NOT NULL,
    "de" "estado_entrega",
    "a" "estado_entrega" NOT NULL,
    "motivo" TEXT,
    "usuario_id" UUID,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fecha_anterior" DATE,
    "fecha_nueva" DATE,

    CONSTRAINT "cambios_estado_entrega_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "compras_material_comprobante_archivo_id_key" ON "compras_material"("comprobante_archivo_id");

-- CreateIndex
CREATE INDEX "compras_material_obra_id_registrada_en_idx" ON "compras_material"("obra_id", "registrada_en");

-- CreateIndex
CREATE UNIQUE INDEX "entregas_material_factura_archivo_id_key" ON "entregas_material"("factura_archivo_id");

-- CreateIndex
CREATE INDEX "entregas_material_fecha_idx" ON "entregas_material"("fecha");

-- CreateIndex
CREATE INDEX "entregas_material_obra_id_estado_idx" ON "entregas_material"("obra_id", "estado");

-- CreateIndex
CREATE INDEX "entregas_material_receptor_usuario_id_idx" ON "entregas_material"("receptor_usuario_id");

-- CreateIndex
CREATE INDEX "entregas_material_compra_id_idx" ON "entregas_material"("compra_id");

-- CreateIndex
CREATE INDEX "entregas_material_origen_entrega_id_idx" ON "entregas_material"("origen_entrega_id");

-- CreateIndex
CREATE INDEX "entregas_material_pedidos_pedido_id_idx" ON "entregas_material_pedidos"("pedido_id");

-- CreateIndex
CREATE UNIQUE INDEX "fotos_entrega_archivo_id_key" ON "fotos_entrega"("archivo_id");

-- CreateIndex
CREATE INDEX "fotos_entrega_entrega_id_idx" ON "fotos_entrega"("entrega_id");

-- CreateIndex
CREATE UNIQUE INDEX "habilitaciones_inicio_tarea_tarea_id_entrega_id_key" ON "habilitaciones_inicio_tarea"("tarea_id", "entrega_id");

-- CreateIndex
CREATE INDEX "cambios_estado_pedido_pedido_id_fecha_idx" ON "cambios_estado_pedido"("pedido_id", "fecha");

-- CreateIndex
CREATE INDEX "cambios_estado_entrega_entrega_id_fecha_idx" ON "cambios_estado_entrega"("entrega_id", "fecha");

-- CreateIndex
CREATE INDEX "pedidos_material_tarea_tarea_id_estado_idx" ON "pedidos_material_tarea"("tarea_id", "estado");

-- CreateIndex
CREATE INDEX "pedidos_material_tarea_obra_id_estado_idx" ON "pedidos_material_tarea"("obra_id", "estado");

-- CreateIndex
CREATE INDEX "pedidos_material_tarea_compra_id_idx" ON "pedidos_material_tarea"("compra_id");

-- AddForeignKey
ALTER TABLE "pedidos_material_tarea" ADD CONSTRAINT "pedidos_material_tarea_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedidos_material_tarea" ADD CONSTRAINT "pedidos_material_tarea_compra_id_fkey" FOREIGN KEY ("compra_id") REFERENCES "compras_material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compras_material" ADD CONSTRAINT "compras_material_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compras_material" ADD CONSTRAINT "compras_material_comprobante_archivo_id_fkey" FOREIGN KEY ("comprobante_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entregas_material" ADD CONSTRAINT "entregas_material_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entregas_material" ADD CONSTRAINT "entregas_material_compra_id_fkey" FOREIGN KEY ("compra_id") REFERENCES "compras_material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entregas_material" ADD CONSTRAINT "entregas_material_origen_entrega_id_fkey" FOREIGN KEY ("origen_entrega_id") REFERENCES "entregas_material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entregas_material" ADD CONSTRAINT "entregas_material_contacto_externo_id_fkey" FOREIGN KEY ("contacto_externo_id") REFERENCES "contactos_externos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entregas_material" ADD CONSTRAINT "entregas_material_factura_archivo_id_fkey" FOREIGN KEY ("factura_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entregas_material_pedidos" ADD CONSTRAINT "entregas_material_pedidos_entrega_id_fkey" FOREIGN KEY ("entrega_id") REFERENCES "entregas_material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entregas_material_pedidos" ADD CONSTRAINT "entregas_material_pedidos_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos_material_tarea"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos_entrega" ADD CONSTRAINT "fotos_entrega_entrega_id_fkey" FOREIGN KEY ("entrega_id") REFERENCES "entregas_material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos_entrega" ADD CONSTRAINT "fotos_entrega_archivo_id_fkey" FOREIGN KEY ("archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "habilitaciones_inicio_tarea" ADD CONSTRAINT "habilitaciones_inicio_tarea_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "habilitaciones_inicio_tarea" ADD CONSTRAINT "habilitaciones_inicio_tarea_entrega_id_fkey" FOREIGN KEY ("entrega_id") REFERENCES "entregas_material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_estado_pedido" ADD CONSTRAINT "cambios_estado_pedido_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos_material_tarea"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_estado_entrega" ADD CONSTRAINT "cambios_estado_entrega_entrega_id_fkey" FOREIGN KEY ("entrega_id") REFERENCES "entregas_material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Reglas que Prisma no expresa.
ALTER TABLE "pedidos_material_tarea" ADD CONSTRAINT "pedidos_material_cantidad_ck"
  CHECK ("cantidad" > 0 AND ("cantidad_original" IS NULL OR "cantidad_original" > 0));
ALTER TABLE "pedidos_material_tarea" ADD CONSTRAINT "pedidos_material_rechazo_ck"
  CHECK (("estado" = 'RECHAZADO') = ("motivo_rechazo" IS NOT NULL));
ALTER TABLE "compras_material" ADD CONSTRAINT "compras_material_monto_ck" CHECK ("monto" > 0);
ALTER TABLE "entregas_material" ADD CONSTRAINT "entregas_material_tipo_ck" CHECK (
  ("tipo" <> 'COMPRA' OR "compra_id" IS NOT NULL)
  AND ("tipo" <> 'REPOSICION' OR "origen_entrega_id" IS NOT NULL)
  AND ("tipo" <> 'DIRECTA' OR ("proveedor" IS NOT NULL AND "descripcion" IS NOT NULL AND "compra_id" IS NULL))
  AND ("fecha" IS NOT NULL OR "tipo" = 'REPOSICION'));
ALTER TABLE "entregas_material" ADD CONSTRAINT "entregas_material_franja_ck" CHECK (
  (("fecha" IS NULL) = ("franja_desde" IS NULL)) AND (("fecha" IS NULL) = ("franja_hasta" IS NULL))
  AND ("franja_desde" IS NULL OR ("franja_desde" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       AND "franja_hasta" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "franja_desde" < "franja_hasta")));
ALTER TABLE "entregas_material" ADD CONSTRAINT "entregas_material_reglamento_ck"
  CHECK (NOT "fuera_reglamento" OR "motivo_fuera_reglamento" IS NOT NULL);
ALTER TABLE "entregas_material" ADD CONSTRAINT "entregas_material_cancelada_ck"
  CHECK (("estado" = 'CANCELADA') = ("motivo_cancelacion" IS NOT NULL));

-- Spec 009 (H1): el contratista marca recibidas las entregas de sus tareas.
UPDATE "permisos" SET "permitido" = true, "updated_at" = now()
  WHERE "perfil" = 'CONTRATISTA' AND "recurso" = 'entregas' AND "accion" = 'EDITAR';
