-- Spec 014: proveedores y encargos a terceros (plan §5). Migración aditiva: cuatro enums y seis tablas nuevas, una columna nullable con FK en presupuestos y el UPDATE de permisos del final (N-070).
-- CreateEnum
CREATE TYPE "estado_proveedor" AS ENUM ('ACTIVO', 'INACTIVO');

-- CreateEnum
CREATE TYPE "estado_encargo" AS ENUM ('EN_FABRICACION', 'ENTREGADO');

-- CreateEnum
CREATE TYPE "tipo_documento_encargo" AS ENUM ('PLANO', 'ESPECIFICACION');

-- CreateEnum
CREATE TYPE "estado_pago_proveedor" AS ENUM ('REGISTRADO', 'ANULADO');

-- AlterTable
ALTER TABLE "presupuestos" ADD COLUMN     "proveedor_id" UUID;

-- CreateTable
CREATE TABLE "proveedores" (
    "id" UUID NOT NULL,
    "nombre" VARCHAR(200) NOT NULL,
    "cuit" CHAR(11),
    "telefono" VARCHAR(40),
    "email" CITEXT,
    "contacto_externo_id" UUID,
    "notas" VARCHAR(1000),
    "estado" "estado_proveedor" NOT NULL DEFAULT 'ACTIVO',
    "creado_por" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "proveedores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "encargos" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "presupuesto_id" UUID NOT NULL,
    "es_adicional" BOOLEAN NOT NULL,
    "proveedor_id" UUID,
    "moneda" "moneda" NOT NULL,
    "titulo" VARCHAR(300) NOT NULL,
    "plazo_dias" INTEGER,
    "plazo_fecha" DATE,
    "fecha_anticipo" DATE NOT NULL,
    "fecha_estimada" DATE,
    "fecha_entrega" DATE,
    "franja_desde" VARCHAR(5),
    "franja_hasta" VARCHAR(5),
    "estado" "estado_encargo" NOT NULL DEFAULT 'EN_FABRICACION',
    "entregado_en" TIMESTAMPTZ(3),
    "entregado_dia" DATE,
    "recibido_por" UUID,
    "google_event_id" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "encargos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "encargo_instalaciones" (
    "id" UUID NOT NULL,
    "encargo_id" UUID NOT NULL,
    "tarea_id" UUID NOT NULL,
    "vinculada_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "encargo_instalaciones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cambios_encargo" (
    "id" UUID NOT NULL,
    "encargo_id" UUID NOT NULL,
    "de" "estado_encargo",
    "a" "estado_encargo" NOT NULL,
    "fecha_anterior" DATE,
    "fecha_nueva" DATE,
    "motivo" TEXT,
    "usuario_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cambios_encargo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documentos_encargo" (
    "id" UUID NOT NULL,
    "encargo_id" UUID NOT NULL,
    "tipo" "tipo_documento_encargo" NOT NULL,
    "titulo" VARCHAR(200) NOT NULL,
    "archivo_id" UUID NOT NULL,
    "reemplaza_id" UUID,
    "subido_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "documentos_encargo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pagos_proveedor" (
    "id" UUID NOT NULL,
    "encargo_id" UUID NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "moneda" "moneda" NOT NULL,
    "fecha" DATE NOT NULL,
    "medio" "medio_pago" NOT NULL,
    "comprobante_archivo_id" UUID NOT NULL,
    "notas" VARCHAR(500),
    "estado" "estado_pago_proveedor" NOT NULL DEFAULT 'REGISTRADO',
    "registrado_por" UUID NOT NULL,
    "anulado_por" UUID,
    "anulado_en" TIMESTAMPTZ(3),
    "motivo_anulacion" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pagos_proveedor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "proveedores_cuit_key" ON "proveedores"("cuit");

-- CreateIndex
CREATE INDEX "proveedores_estado_idx" ON "proveedores"("estado");

-- CreateIndex
CREATE INDEX "proveedores_contacto_externo_id_idx" ON "proveedores"("contacto_externo_id");

-- CreateIndex
CREATE UNIQUE INDEX "encargos_presupuesto_id_key" ON "encargos"("presupuesto_id");

-- CreateIndex
CREATE INDEX "encargos_obra_id_idx" ON "encargos"("obra_id");

-- CreateIndex
CREATE INDEX "encargos_fecha_entrega_idx" ON "encargos"("fecha_entrega");

-- CreateIndex
CREATE INDEX "encargos_proveedor_id_idx" ON "encargos"("proveedor_id");

-- CreateIndex
CREATE UNIQUE INDEX "encargo_instalaciones_tarea_id_key" ON "encargo_instalaciones"("tarea_id");

-- CreateIndex
CREATE INDEX "encargo_instalaciones_encargo_id_idx" ON "encargo_instalaciones"("encargo_id");

-- CreateIndex
CREATE INDEX "cambios_encargo_encargo_id_created_at_idx" ON "cambios_encargo"("encargo_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "documentos_encargo_archivo_id_key" ON "documentos_encargo"("archivo_id");

-- CreateIndex
CREATE UNIQUE INDEX "documentos_encargo_reemplaza_id_key" ON "documentos_encargo"("reemplaza_id");

-- CreateIndex
CREATE INDEX "documentos_encargo_encargo_id_tipo_idx" ON "documentos_encargo"("encargo_id", "tipo");

-- CreateIndex
CREATE UNIQUE INDEX "pagos_proveedor_comprobante_archivo_id_key" ON "pagos_proveedor"("comprobante_archivo_id");

-- CreateIndex
CREATE INDEX "pagos_proveedor_encargo_id_estado_idx" ON "pagos_proveedor"("encargo_id", "estado");

-- CreateIndex
CREATE INDEX "presupuestos_proveedor_id_idx" ON "presupuestos"("proveedor_id");

-- AddForeignKey
ALTER TABLE "presupuestos" ADD CONSTRAINT "presupuestos_proveedor_id_fkey" FOREIGN KEY ("proveedor_id") REFERENCES "proveedores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proveedores" ADD CONSTRAINT "proveedores_contacto_externo_id_fkey" FOREIGN KEY ("contacto_externo_id") REFERENCES "contactos_externos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proveedores" ADD CONSTRAINT "proveedores_creado_por_fkey" FOREIGN KEY ("creado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encargos" ADD CONSTRAINT "encargos_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encargos" ADD CONSTRAINT "encargos_presupuesto_id_fkey" FOREIGN KEY ("presupuesto_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encargos" ADD CONSTRAINT "encargos_proveedor_id_fkey" FOREIGN KEY ("proveedor_id") REFERENCES "proveedores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encargos" ADD CONSTRAINT "encargos_recibido_por_fkey" FOREIGN KEY ("recibido_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encargo_instalaciones" ADD CONSTRAINT "encargo_instalaciones_encargo_id_fkey" FOREIGN KEY ("encargo_id") REFERENCES "encargos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encargo_instalaciones" ADD CONSTRAINT "encargo_instalaciones_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encargo_instalaciones" ADD CONSTRAINT "encargo_instalaciones_vinculada_por_fkey" FOREIGN KEY ("vinculada_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_encargo" ADD CONSTRAINT "cambios_encargo_encargo_id_fkey" FOREIGN KEY ("encargo_id") REFERENCES "encargos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_encargo" ADD CONSTRAINT "cambios_encargo_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documentos_encargo" ADD CONSTRAINT "documentos_encargo_encargo_id_fkey" FOREIGN KEY ("encargo_id") REFERENCES "encargos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documentos_encargo" ADD CONSTRAINT "documentos_encargo_archivo_id_fkey" FOREIGN KEY ("archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documentos_encargo" ADD CONSTRAINT "documentos_encargo_reemplaza_id_fkey" FOREIGN KEY ("reemplaza_id") REFERENCES "documentos_encargo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documentos_encargo" ADD CONSTRAINT "documentos_encargo_subido_por_fkey" FOREIGN KEY ("subido_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_proveedor" ADD CONSTRAINT "pagos_proveedor_encargo_id_fkey" FOREIGN KEY ("encargo_id") REFERENCES "encargos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_proveedor" ADD CONSTRAINT "pagos_proveedor_comprobante_archivo_id_fkey" FOREIGN KEY ("comprobante_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_proveedor" ADD CONSTRAINT "pagos_proveedor_registrado_por_fkey" FOREIGN KEY ("registrado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_proveedor" ADD CONSTRAINT "pagos_proveedor_anulado_por_fkey" FOREIGN KEY ("anulado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- Reglas que Prisma no expresa (plan 014 §5). Las validaciones del servicio llegan antes: estos CHECK son la red.
-- Presupuesto: el proveedor solo va en un presupuesto ENCARGO (H2).
ALTER TABLE "presupuestos" ADD CONSTRAINT "presupuestos_proveedor_encargo"
  CHECK ("proveedor_id" IS NULL OR "tipo" = 'ENCARGO');
-- Proveedor: CUIT de 11 dígitos sin guiones (H14). Búsqueda por nombre.
ALTER TABLE "proveedores" ADD CONSTRAINT "proveedores_cuit_ck" CHECK ("cuit" IS NULL OR "cuit" ~ '^[0-9]{11}$');
CREATE INDEX "proveedores_nombre_lower_idx" ON "proveedores"(lower("nombre"));
-- Encargo: plazo relativo de 1 a 3650 días o fijo, nunca los dos (H3); ENTREGADO ⇔ recepción (H6); franjas las dos o ninguna.
ALTER TABLE "encargos" ADD CONSTRAINT "encargos_plazo_dias_ck" CHECK ("plazo_dias" IS NULL OR "plazo_dias" BETWEEN 1 AND 3650);
ALTER TABLE "encargos" ADD CONSTRAINT "encargos_plazo_ck"
  CHECK (NOT ("plazo_dias" IS NOT NULL AND "plazo_fecha" IS NOT NULL));
ALTER TABLE "encargos" ADD CONSTRAINT "encargos_entregado_ck"
  CHECK (("estado" = 'ENTREGADO') = ("entregado_en" IS NOT NULL AND "entregado_dia" IS NOT NULL));
ALTER TABLE "encargos" ADD CONSTRAINT "encargos_franja_ck"
  CHECK (("franja_desde" IS NULL) = ("franja_hasta" IS NULL));
-- Pago al proveedor: monto positivo; ANULADO ⇔ anulado_en y motivo (H9).
ALTER TABLE "pagos_proveedor" ADD CONSTRAINT "pagos_proveedor_monto_ck" CHECK ("monto" > 0);
ALTER TABLE "pagos_proveedor" ADD CONSTRAINT "pagos_proveedor_anulado_ck"
  CHECK (("estado" = 'ANULADO') = ("anulado_en" IS NOT NULL AND "motivo_anulacion" IS NOT NULL));

-- Spec 014 (N-070): Administración registra pagos al proveedor y opera la entrega (EDITAR parcial); respeta lo que Sis editó.
UPDATE "permisos" SET "permitido" = true, "updated_at" = now()
  WHERE "recurso" = 'encargos-terceros' AND "accion" = 'EDITAR'
    AND "perfil" = 'ADMINISTRACION' AND "editable" = true;
