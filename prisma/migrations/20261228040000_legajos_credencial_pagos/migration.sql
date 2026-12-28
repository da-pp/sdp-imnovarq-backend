-- Spec 010: legajos, ayudantes, documentos, credenciales QR, cambios de CBU, pagos y anticipos a contratistas. Solo aditiva.
-- CreateEnum
CREATE TYPE "tipo_documento_legajo" AS ENUM ('ART', 'SEGURO_RC', 'ANTECEDENTES');

-- CreateEnum
CREATE TYPE "estado_credencial" AS ENUM ('ACTIVA', 'REVOCADA');

-- CreateEnum
CREATE TYPE "estado_cambio_cbu" AS ENUM ('PENDIENTE', 'CONFIRMADO', 'RECHAZADO');

-- CreateTable
CREATE TABLE "legajos" (
    "id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "dni" VARCHAR(8),
    "fecha_nacimiento" DATE,
    "foto_archivo_id" UUID,
    "nombre_fantasia" VARCHAR(100),
    "cuit" CHAR(11),
    "condicion_iva" "condicion_iva",
    "banco" VARCHAR(100),
    "cbu" CHAR(22),
    "alias_cbu" VARCHAR(20),
    "zona" VARCHAR(200),
    "cantidad_ayudantes" SMALLINT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "legajos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legajo_gremios" (
    "legajo_id" UUID NOT NULL,
    "rubro_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "legajo_gremios_pkey" PRIMARY KEY ("legajo_id","rubro_id")
);

-- CreateTable
CREATE TABLE "ayudantes" (
    "id" UUID NOT NULL,
    "contratista_legajo_id" UUID NOT NULL,
    "nombre" VARCHAR(120) NOT NULL,
    "dni" VARCHAR(8) NOT NULL,
    "foto_archivo_id" UUID,
    "baja_en" TIMESTAMPTZ(3),
    "baja_por" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ayudantes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documentos_legajo" (
    "id" UUID NOT NULL,
    "legajo_id" UUID NOT NULL,
    "ayudante_id" UUID,
    "tipo" "tipo_documento_legajo" NOT NULL,
    "archivo_id" UUID NOT NULL,
    "vencimiento" DATE NOT NULL,
    "actual" BOOLEAN NOT NULL DEFAULT true,
    "cargado_por" UUID NOT NULL,
    "aviso_30_en" TIMESTAMPTZ(3),
    "aviso_15_en" TIMESTAMPTZ(3),
    "aviso_dia_en" TIMESTAMPTZ(3),
    "aviso_vencido_en" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "documentos_legajo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credenciales" (
    "id" UUID NOT NULL,
    "usuario_id" UUID,
    "ayudante_id" UUID,
    "token_hash" CHAR(64) NOT NULL,
    "token_cifrado" TEXT NOT NULL,
    "estado" "estado_credencial" NOT NULL DEFAULT 'ACTIVA',
    "emitida_por" UUID,
    "revocada_en" TIMESTAMPTZ(3),
    "revocada_por" UUID,
    "motivo_revocacion" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "credenciales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cambios_cbu" (
    "id" UUID NOT NULL,
    "legajo_id" UUID NOT NULL,
    "cbu_anterior" CHAR(22),
    "alias_anterior" VARCHAR(20),
    "cbu_nuevo" CHAR(22),
    "alias_nuevo" VARCHAR(20),
    "estado" "estado_cambio_cbu" NOT NULL DEFAULT 'PENDIENTE',
    "solicitado_por" UUID NOT NULL,
    "resuelto_por" UUID,
    "resuelto_en" TIMESTAMPTZ(3),
    "motivo_rechazo" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cambios_cbu_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pagos_contratista" (
    "id" UUID NOT NULL,
    "contratista_id" UUID NOT NULL,
    "total_tareas" DECIMAL(14,2) NOT NULL,
    "total_descontado" DECIMAL(14,2) NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "medio" "medio_pago" NOT NULL,
    "fecha" DATE NOT NULL,
    "comprobante_archivo_id" UUID,
    "cbu_destino" CHAR(22),
    "alias_destino" VARCHAR(20),
    "registrado_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pagos_contratista_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pagos_contratista_tareas" (
    "pago_id" UUID NOT NULL,
    "tarea_id" UUID NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pagos_contratista_tareas_pkey" PRIMARY KEY ("pago_id","tarea_id")
);

-- CreateTable
CREATE TABLE "anticipos" (
    "id" UUID NOT NULL,
    "contratista_id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "tarea_id" UUID,
    "monto" DECIMAL(14,2) NOT NULL,
    "saldo" DECIMAL(14,2) NOT NULL,
    "medio" "medio_pago" NOT NULL,
    "fecha" DATE NOT NULL,
    "comprobante_archivo_id" UUID NOT NULL,
    "nota" VARCHAR(300),
    "registrado_por" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "anticipos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "descuentos_anticipo" (
    "pago_id" UUID NOT NULL,
    "anticipo_id" UUID NOT NULL,
    "tarea_id" UUID NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "descuentos_anticipo_pkey" PRIMARY KEY ("pago_id","anticipo_id","tarea_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "legajos_usuario_id_key" ON "legajos"("usuario_id");

-- CreateIndex
CREATE UNIQUE INDEX "legajos_foto_archivo_id_key" ON "legajos"("foto_archivo_id");

-- CreateIndex
CREATE INDEX "legajo_gremios_rubro_id_idx" ON "legajo_gremios"("rubro_id");

-- CreateIndex
CREATE UNIQUE INDEX "ayudantes_foto_archivo_id_key" ON "ayudantes"("foto_archivo_id");

-- CreateIndex
CREATE INDEX "ayudantes_contratista_legajo_id_idx" ON "ayudantes"("contratista_legajo_id");

-- CreateIndex
CREATE UNIQUE INDEX "documentos_legajo_archivo_id_key" ON "documentos_legajo"("archivo_id");

-- CreateIndex
CREATE INDEX "documentos_legajo_legajo_id_idx" ON "documentos_legajo"("legajo_id");

-- CreateIndex
CREATE INDEX "documentos_legajo_ayudante_id_idx" ON "documentos_legajo"("ayudante_id");

-- CreateIndex
CREATE INDEX "documentos_legajo_actual_vencimiento_idx" ON "documentos_legajo"("actual", "vencimiento");

-- CreateIndex
CREATE UNIQUE INDEX "credenciales_token_hash_key" ON "credenciales"("token_hash");

-- CreateIndex
CREATE INDEX "credenciales_usuario_id_idx" ON "credenciales"("usuario_id");

-- CreateIndex
CREATE INDEX "credenciales_ayudante_id_idx" ON "credenciales"("ayudante_id");

-- CreateIndex
CREATE INDEX "cambios_cbu_legajo_id_created_at_idx" ON "cambios_cbu"("legajo_id", "created_at");

-- CreateIndex
CREATE INDEX "cambios_cbu_estado_idx" ON "cambios_cbu"("estado");

-- CreateIndex
CREATE UNIQUE INDEX "pagos_contratista_comprobante_archivo_id_key" ON "pagos_contratista"("comprobante_archivo_id");

-- CreateIndex
CREATE INDEX "pagos_contratista_contratista_id_fecha_idx" ON "pagos_contratista"("contratista_id", "fecha");

-- CreateIndex
CREATE UNIQUE INDEX "pagos_contratista_tareas_tarea_id_key" ON "pagos_contratista_tareas"("tarea_id");

-- CreateIndex
CREATE UNIQUE INDEX "anticipos_comprobante_archivo_id_key" ON "anticipos"("comprobante_archivo_id");

-- CreateIndex
CREATE INDEX "anticipos_contratista_id_saldo_idx" ON "anticipos"("contratista_id", "saldo");

-- CreateIndex
CREATE INDEX "anticipos_obra_id_idx" ON "anticipos"("obra_id");

-- CreateIndex
CREATE INDEX "anticipos_tarea_id_idx" ON "anticipos"("tarea_id");

-- CreateIndex
CREATE INDEX "descuentos_anticipo_anticipo_id_idx" ON "descuentos_anticipo"("anticipo_id");

-- CreateIndex
CREATE INDEX "descuentos_anticipo_tarea_id_idx" ON "descuentos_anticipo"("tarea_id");

-- AddForeignKey
ALTER TABLE "legajos" ADD CONSTRAINT "legajos_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legajos" ADD CONSTRAINT "legajos_foto_archivo_id_fkey" FOREIGN KEY ("foto_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legajo_gremios" ADD CONSTRAINT "legajo_gremios_legajo_id_fkey" FOREIGN KEY ("legajo_id") REFERENCES "legajos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legajo_gremios" ADD CONSTRAINT "legajo_gremios_rubro_id_fkey" FOREIGN KEY ("rubro_id") REFERENCES "rubros"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ayudantes" ADD CONSTRAINT "ayudantes_contratista_legajo_id_fkey" FOREIGN KEY ("contratista_legajo_id") REFERENCES "legajos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ayudantes" ADD CONSTRAINT "ayudantes_foto_archivo_id_fkey" FOREIGN KEY ("foto_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documentos_legajo" ADD CONSTRAINT "documentos_legajo_legajo_id_fkey" FOREIGN KEY ("legajo_id") REFERENCES "legajos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documentos_legajo" ADD CONSTRAINT "documentos_legajo_ayudante_id_fkey" FOREIGN KEY ("ayudante_id") REFERENCES "ayudantes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documentos_legajo" ADD CONSTRAINT "documentos_legajo_archivo_id_fkey" FOREIGN KEY ("archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credenciales" ADD CONSTRAINT "credenciales_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credenciales" ADD CONSTRAINT "credenciales_ayudante_id_fkey" FOREIGN KEY ("ayudante_id") REFERENCES "ayudantes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_cbu" ADD CONSTRAINT "cambios_cbu_legajo_id_fkey" FOREIGN KEY ("legajo_id") REFERENCES "legajos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_contratista" ADD CONSTRAINT "pagos_contratista_contratista_id_fkey" FOREIGN KEY ("contratista_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_contratista" ADD CONSTRAINT "pagos_contratista_comprobante_archivo_id_fkey" FOREIGN KEY ("comprobante_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_contratista_tareas" ADD CONSTRAINT "pagos_contratista_tareas_pago_id_fkey" FOREIGN KEY ("pago_id") REFERENCES "pagos_contratista"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_contratista_tareas" ADD CONSTRAINT "pagos_contratista_tareas_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anticipos" ADD CONSTRAINT "anticipos_contratista_id_fkey" FOREIGN KEY ("contratista_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anticipos" ADD CONSTRAINT "anticipos_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anticipos" ADD CONSTRAINT "anticipos_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anticipos" ADD CONSTRAINT "anticipos_comprobante_archivo_id_fkey" FOREIGN KEY ("comprobante_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "descuentos_anticipo" ADD CONSTRAINT "descuentos_anticipo_pago_id_fkey" FOREIGN KEY ("pago_id") REFERENCES "pagos_contratista"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "descuentos_anticipo" ADD CONSTRAINT "descuentos_anticipo_anticipo_id_fkey" FOREIGN KEY ("anticipo_id") REFERENCES "anticipos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "descuentos_anticipo" ADD CONSTRAINT "descuentos_anticipo_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas que Prisma no expresa (plan 010 §5). Las validaciones del servicio llegan antes: estos CHECK son la red.
ALTER TABLE "legajos" ADD CONSTRAINT "legajos_dni_ck" CHECK ("dni" IS NULL OR "dni" ~ '^[0-9]{7,8}$');
ALTER TABLE "legajos" ADD CONSTRAINT "legajos_cuit_ck" CHECK ("cuit" IS NULL OR "cuit" ~ '^[0-9]{11}$');
ALTER TABLE "legajos" ADD CONSTRAINT "legajos_cbu_ck" CHECK ("cbu" IS NULL OR "cbu" ~ '^[0-9]{22}$');
ALTER TABLE "legajos" ADD CONSTRAINT "legajos_alias_ck" CHECK ("alias_cbu" IS NULL OR "alias_cbu" ~ '^[A-Za-z0-9.-]{6,20}$');
ALTER TABLE "legajos" ADD CONSTRAINT "legajos_condicion_iva_ck"
  CHECK ("condicion_iva" IS NULL OR "condicion_iva" IN ('MONOTRIBUTO', 'RESPONSABLE_INSCRIPTO'));
ALTER TABLE "legajos" ADD CONSTRAINT "legajos_cantidad_ayudantes_ck"
  CHECK ("cantidad_ayudantes" IS NULL OR "cantidad_ayudantes" >= 0);

ALTER TABLE "ayudantes" ADD CONSTRAINT "ayudantes_dni_ck" CHECK ("dni" ~ '^[0-9]{7,8}$');
ALTER TABLE "ayudantes" ADD CONSTRAINT "ayudantes_baja_ck" CHECK (("baja_en" IS NULL) = ("baja_por" IS NULL));

-- El ayudante solo tiene ART (H7). Un documento actual por persona y tipo (el anterior pasa a actual = false).
ALTER TABLE "documentos_legajo" ADD CONSTRAINT "documentos_legajo_ayudante_ck"
  CHECK ("ayudante_id" IS NULL OR "tipo" = 'ART');
CREATE UNIQUE INDEX "documentos_legajo_actual_key" ON "documentos_legajo"
  ("legajo_id", COALESCE("ayudante_id", '00000000-0000-0000-0000-000000000000'::uuid), "tipo")
  WHERE "actual";

-- Credencial de exactamente una persona; REVOCADA ⇔ revocada_en; una activa por persona (CA-7.2).
ALTER TABLE "credenciales" ADD CONSTRAINT "credenciales_persona_ck"
  CHECK (num_nonnulls("usuario_id", "ayudante_id") = 1);
ALTER TABLE "credenciales" ADD CONSTRAINT "credenciales_revocada_ck"
  CHECK (("estado" = 'REVOCADA') = ("revocada_en" IS NOT NULL));
ALTER TABLE "credenciales" ADD CONSTRAINT "credenciales_token_hash_ck" CHECK ("token_hash" ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX "credenciales_activa_usuario_key" ON "credenciales"("usuario_id")
  WHERE "estado" = 'ACTIVA' AND "usuario_id" IS NOT NULL;
CREATE UNIQUE INDEX "credenciales_activa_ayudante_key" ON "credenciales"("ayudante_id")
  WHERE "estado" = 'ACTIVA' AND "ayudante_id" IS NOT NULL;

-- Cambio de CBU: algo nuevo, formatos, resuelto ⇔ fecha, rechazo con motivo; uno pendiente por legajo (H9).
ALTER TABLE "cambios_cbu" ADD CONSTRAINT "cambios_cbu_nuevo_ck"
  CHECK ("cbu_nuevo" IS NOT NULL OR "alias_nuevo" IS NOT NULL);
ALTER TABLE "cambios_cbu" ADD CONSTRAINT "cambios_cbu_formato_ck" CHECK (
  ("cbu_nuevo" IS NULL OR "cbu_nuevo" ~ '^[0-9]{22}$')
  AND ("cbu_anterior" IS NULL OR "cbu_anterior" ~ '^[0-9]{22}$')
  AND ("alias_nuevo" IS NULL OR "alias_nuevo" ~ '^[A-Za-z0-9.-]{6,20}$')
  AND ("alias_anterior" IS NULL OR "alias_anterior" ~ '^[A-Za-z0-9.-]{6,20}$'));
ALTER TABLE "cambios_cbu" ADD CONSTRAINT "cambios_cbu_resuelto_ck"
  CHECK (("estado" = 'PENDIENTE') = ("resuelto_en" IS NULL));
ALTER TABLE "cambios_cbu" ADD CONSTRAINT "cambios_cbu_rechazo_ck"
  CHECK (("estado" = 'RECHAZADO') = ("motivo_rechazo" IS NOT NULL));
CREATE UNIQUE INDEX "cambios_cbu_pendiente_key" ON "cambios_cbu"("legajo_id") WHERE "estado" = 'PENDIENTE';

-- Pago: monto = tareas - descuentos, no negativo; con monto > 0 exige comprobante (CA-8.2, H21). Solo pesos (regla 6).
ALTER TABLE "pagos_contratista" ADD CONSTRAINT "pagos_contratista_monto_ck" CHECK (
  "total_tareas" >= 0 AND "total_descontado" >= 0
  AND "monto" = "total_tareas" - "total_descontado" AND "monto" >= 0);
ALTER TABLE "pagos_contratista" ADD CONSTRAINT "pagos_contratista_comprobante_ck"
  CHECK ("monto" = 0 OR "comprobante_archivo_id" IS NOT NULL);
ALTER TABLE "pagos_contratista" ADD CONSTRAINT "pagos_contratista_destino_ck" CHECK (
  ("cbu_destino" IS NULL OR "cbu_destino" ~ '^[0-9]{22}$')
  AND ("alias_destino" IS NULL OR "alias_destino" ~ '^[A-Za-z0-9.-]{6,20}$'));
ALTER TABLE "pagos_contratista_tareas" ADD CONSTRAINT "pagos_contratista_tareas_monto_ck" CHECK ("monto" >= 0);

-- Anticipo: monto positivo y saldo entre 0 y el monto (CA-9.2).
ALTER TABLE "anticipos" ADD CONSTRAINT "anticipos_monto_ck" CHECK ("monto" > 0 AND "saldo" >= 0 AND "saldo" <= "monto");
ALTER TABLE "descuentos_anticipo" ADD CONSTRAINT "descuentos_anticipo_monto_ck" CHECK ("monto" > 0);

-- Arranque (CA-1.5, regla 4): legajo vacío para las cuentas de contratistas y diseñadores que ya existen.
INSERT INTO "legajos" ("id", "usuario_id", "updated_at")
  SELECT gen_random_uuid(), "id", CURRENT_TIMESTAMP FROM "usuarios" WHERE "perfil" IN ('CONTRATISTA', 'DISENADOR')
  ON CONFLICT DO NOTHING;
