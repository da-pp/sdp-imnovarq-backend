-- Spec 001 (T007). Las secciones "Manual" no las genera Prisma.

-- Manual: email sin distinguir mayúsculas.
CREATE EXTENSION IF NOT EXISTS citext;

-- CreateEnum
CREATE TYPE "perfil" AS ENUM ('ARQUITECTA', 'DISENADOR', 'CLIENTE', 'CONTACTO', 'ADMINISTRACION', 'CONTRATISTA', 'SISTEMA');

-- CreateEnum
CREATE TYPE "estado_usuario" AS ENUM ('INVITADA', 'ACTIVA', 'BLOQUEADA', 'BAJA');

-- CreateEnum
CREATE TYPE "metodo_dosfa" AS ENUM ('TOTP', 'EMAIL');

-- CreateEnum
CREATE TYPE "permiso_contacto" AS ENUM ('SOLO_LECTURA', 'COMPLETO');

-- CreateEnum
CREATE TYPE "tipo_codigo" AS ENUM ('ACTIVACION', 'RECUPERACION', 'DOSFA_EMAIL');

-- CreateEnum
CREATE TYPE "accion_permiso" AS ENUM ('LEER', 'EDITAR', 'APROBAR');

-- CreateEnum
CREATE TYPE "estado_solicitud_soporte" AS ENUM ('PENDIENTE', 'ACEPTADA', 'RECHAZADA', 'EXPIRADA');

-- CreateTable
CREATE TABLE "usuarios" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "apellido" TEXT NOT NULL,
    "telefono" TEXT,
    "foto_key" TEXT,
    "perfil" "perfil" NOT NULL,
    "estado" "estado_usuario" NOT NULL DEFAULT 'INVITADA',
    "password_hash" TEXT,
    "google_sub" TEXT,
    "totp_secret" TEXT,
    "dosfa_metodo" "metodo_dosfa",
    "matricula" TEXT,
    "firma_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,

    CONSTRAINT "usuarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contactos_adicionales" (
    "id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "cliente_id" UUID NOT NULL,
    "relacion" TEXT,
    "permiso" "permiso_contacto" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "contactos_adicionales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sesiones" (
    "id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "refresh_hash" TEXT NOT NULL,
    "familia" UUID NOT NULL,
    "dispositivo" TEXT,
    "ip" TEXT,
    "user_agent" TEXT,
    "expira_at" TIMESTAMPTZ(3) NOT NULL,
    "revocada_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sesiones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "codigos_verificacion" (
    "id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "tipo" "tipo_codigo" NOT NULL,
    "hash" TEXT NOT NULL,
    "expira_at" TIMESTAMPTZ(3) NOT NULL,
    "usado_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "codigos_verificacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permisos" (
    "id" UUID NOT NULL,
    "perfil" "perfil" NOT NULL,
    "recurso" TEXT NOT NULL,
    "accion" "accion_permiso" NOT NULL,
    "permitido" BOOLEAN NOT NULL,
    "editable" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "permisos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registro_auditoria" (
    "id" UUID NOT NULL,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usuario_id" UUID,
    "ip" TEXT,
    "user_agent" TEXT,
    "accion" TEXT NOT NULL,
    "entidad" TEXT,
    "entidad_id" TEXT,
    "obra_id" UUID,
    "detalle" JSONB,

    CONSTRAINT "registro_auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "historial_datos_usuario" (
    "id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "campo" TEXT NOT NULL,
    "antes" TEXT,
    "despues" TEXT,
    "por" UUID NOT NULL,
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "historial_datos_usuario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "solicitudes_soporte" (
    "id" UUID NOT NULL,
    "solicitante_id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "motivo" TEXT NOT NULL,
    "estado" "estado_solicitud_soporte" NOT NULL DEFAULT 'PENDIENTE',
    "inicio" TIMESTAMPTZ(3),
    "fin" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "solicitudes_soporte_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "usuarios_email_key" ON "usuarios"("email");

-- CreateIndex
CREATE UNIQUE INDEX "usuarios_google_sub_key" ON "usuarios"("google_sub");

-- CreateIndex
CREATE INDEX "usuarios_perfil_estado_idx" ON "usuarios"("perfil", "estado");

-- CreateIndex
CREATE INDEX "contactos_adicionales_cliente_id_idx" ON "contactos_adicionales"("cliente_id");

-- CreateIndex
CREATE UNIQUE INDEX "contactos_adicionales_usuario_id_cliente_id_key" ON "contactos_adicionales"("usuario_id", "cliente_id");

-- CreateIndex
CREATE UNIQUE INDEX "sesiones_refresh_hash_key" ON "sesiones"("refresh_hash");

-- CreateIndex
CREATE INDEX "sesiones_usuario_id_idx" ON "sesiones"("usuario_id");

-- CreateIndex
CREATE INDEX "sesiones_familia_idx" ON "sesiones"("familia");

-- CreateIndex
CREATE UNIQUE INDEX "codigos_verificacion_hash_key" ON "codigos_verificacion"("hash");

-- CreateIndex
CREATE INDEX "codigos_verificacion_usuario_id_tipo_idx" ON "codigos_verificacion"("usuario_id", "tipo");

-- CreateIndex
CREATE UNIQUE INDEX "permisos_perfil_recurso_accion_key" ON "permisos"("perfil", "recurso", "accion");

-- CreateIndex
CREATE INDEX "registro_auditoria_fecha_idx" ON "registro_auditoria"("fecha");

-- CreateIndex
CREATE INDEX "registro_auditoria_usuario_id_fecha_idx" ON "registro_auditoria"("usuario_id", "fecha");

-- CreateIndex
CREATE INDEX "registro_auditoria_accion_fecha_idx" ON "registro_auditoria"("accion", "fecha");

-- CreateIndex
CREATE INDEX "registro_auditoria_obra_id_fecha_idx" ON "registro_auditoria"("obra_id", "fecha");

-- CreateIndex
CREATE INDEX "historial_datos_usuario_usuario_id_fecha_idx" ON "historial_datos_usuario"("usuario_id", "fecha");

-- CreateIndex
CREATE INDEX "solicitudes_soporte_usuario_id_estado_idx" ON "solicitudes_soporte"("usuario_id", "estado");

-- AddForeignKey
ALTER TABLE "contactos_adicionales" ADD CONSTRAINT "contactos_adicionales_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sesiones" ADD CONSTRAINT "sesiones_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "codigos_verificacion" ADD CONSTRAINT "codigos_verificacion_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registro_auditoria" ADD CONSTRAINT "registro_auditoria_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "historial_datos_usuario" ADD CONSTRAINT "historial_datos_usuario_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "historial_datos_usuario" ADD CONSTRAINT "historial_datos_usuario_por_fkey" FOREIGN KEY ("por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_soporte" ADD CONSTRAINT "solicitudes_soporte_solicitante_id_fkey" FOREIGN KEY ("solicitante_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_soporte" ADD CONSTRAINT "solicitudes_soporte_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Manual: largo máximo del email (citext no admite longitud).
ALTER TABLE "usuarios" ADD CONSTRAINT "usuarios_email_largo" CHECK (char_length("email") <= 254);

-- Manual: una sola Arquitecta activa (spec 001, regla 2 y CA-6.4).
CREATE UNIQUE INDEX "usuarios_una_arquitecta_activa"
  ON "usuarios" ("perfil")
  WHERE "perfil" = 'ARQUITECTA' AND "estado" = 'ACTIVA';

-- Manual: la auditoría es append-only (CA-10.3). El trigger rechaza la
-- modificación también para el dueño de la tabla; en producción el rol de la
-- app tiene además solo INSERT y SELECT sobre ella.
CREATE FUNCTION "registro_auditoria_solo_insert"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'registro_auditoria solo admite INSERT (% rechazado)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "registro_auditoria_sin_update_delete"
  BEFORE UPDATE OR DELETE ON "registro_auditoria"
  FOR EACH ROW EXECUTE FUNCTION "registro_auditoria_solo_insert"();

CREATE TRIGGER "registro_auditoria_sin_truncate"
  BEFORE TRUNCATE ON "registro_auditoria"
  FOR EACH STATEMENT EXECUTE FUNCTION "registro_auditoria_solo_insert"();
