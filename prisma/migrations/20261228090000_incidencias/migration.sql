-- Spec 015: incidencias (plan §5). Migración aditiva: cinco enums y cuatro tablas nuevas, la FK de bloqueos_tarea.incidencia_id (la columna ya existía) y, al final, la conversión de datos de CA-4.4.
-- CreateEnum
CREATE TYPE "tipo_incidencia" AS ENUM ('BLOQUEO_TAREA', 'PROBLEMA_TECNICO', 'RECLAMO_CLIENTE', 'SEGURIDAD_VECINOS');

-- CreateEnum
CREATE TYPE "criticidad_incidencia" AS ENUM ('BAJA', 'MEDIA', 'ALTA', 'CRITICA');

-- CreateEnum
CREATE TYPE "estado_incidencia" AS ENUM ('ABIERTA', 'EN_GESTION', 'RESUELTA', 'CERRADA');

-- CreateEnum
CREATE TYPE "accion_incidencia" AS ENUM ('ABRIR', 'ASIGNAR', 'RESOLVER', 'CERRAR', 'REABRIR', 'EDITAR', 'MIGRAR');

-- CreateEnum
CREATE TYPE "momento_foto_incidencia" AS ENUM ('APERTURA', 'RESOLUCION');

-- CreateTable
CREATE TABLE "incidencias" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "tipo" "tipo_incidencia" NOT NULL,
    "criticidad" "criticidad_incidencia" NOT NULL,
    "descripcion" VARCHAR(2000) NOT NULL,
    "estado" "estado_incidencia" NOT NULL DEFAULT 'ABIERTA',
    "abierta_por" UUID NOT NULL,
    "de_cliente" BOOLEAN NOT NULL DEFAULT false,
    "tarea_id" UUID,
    "responsable_id" UUID,
    "visible_cliente" BOOLEAN NOT NULL DEFAULT false,
    "en_garantia" BOOLEAN NOT NULL DEFAULT false,
    "presupuesto_adicional_id" UUID,
    "migrada" BOOLEAN NOT NULL DEFAULT false,
    "resuelta_en" TIMESTAMPTZ(3),
    "cerrada_en" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "incidencias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "eventos_incidencia" (
    "id" UUID NOT NULL,
    "incidencia_id" UUID NOT NULL,
    "accion" "accion_incidencia" NOT NULL,
    "de" "estado_incidencia",
    "a" "estado_incidencia" NOT NULL,
    "comentario" VARCHAR(2000),
    "comentario_visible" BOOLEAN NOT NULL DEFAULT false,
    "responsable_id" UUID,
    "detalle" JSONB,
    "usuario_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "eventos_incidencia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fotos_incidencia" (
    "id" UUID NOT NULL,
    "incidencia_id" UUID NOT NULL,
    "evento_id" UUID NOT NULL,
    "archivo_id" UUID NOT NULL,
    "momento" "momento_foto_incidencia" NOT NULL,
    "subida_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fotos_incidencia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidencia_contactos_externos" (
    "incidencia_id" UUID NOT NULL,
    "contacto_externo_id" UUID NOT NULL,
    "vinculado_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "incidencia_contactos_externos_pkey" PRIMARY KEY ("incidencia_id","contacto_externo_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "incidencias_presupuesto_adicional_id_key" ON "incidencias"("presupuesto_adicional_id");

-- CreateIndex
CREATE INDEX "incidencias_obra_id_estado_idx" ON "incidencias"("obra_id", "estado");

-- CreateIndex
CREATE INDEX "incidencias_responsable_id_estado_idx" ON "incidencias"("responsable_id", "estado");

-- CreateIndex
CREATE INDEX "incidencias_abierta_por_idx" ON "incidencias"("abierta_por");

-- CreateIndex
CREATE INDEX "incidencias_estado_criticidad_idx" ON "incidencias"("estado", "criticidad");

-- CreateIndex
CREATE INDEX "incidencias_tarea_id_idx" ON "incidencias"("tarea_id");

-- CreateIndex
CREATE INDEX "eventos_incidencia_incidencia_id_created_at_idx" ON "eventos_incidencia"("incidencia_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "fotos_incidencia_archivo_id_key" ON "fotos_incidencia"("archivo_id");

-- CreateIndex
CREATE INDEX "fotos_incidencia_incidencia_id_momento_idx" ON "fotos_incidencia"("incidencia_id", "momento");

-- CreateIndex
CREATE INDEX "fotos_incidencia_evento_id_idx" ON "fotos_incidencia"("evento_id");

-- CreateIndex
CREATE INDEX "incidencia_contactos_externos_contacto_externo_id_idx" ON "incidencia_contactos_externos"("contacto_externo_id");

-- CreateIndex
CREATE INDEX "bloqueos_tarea_incidencia_id_idx" ON "bloqueos_tarea"("incidencia_id");

-- AddForeignKey
ALTER TABLE "bloqueos_tarea" ADD CONSTRAINT "bloqueos_tarea_incidencia_id_fkey" FOREIGN KEY ("incidencia_id") REFERENCES "incidencias"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidencias" ADD CONSTRAINT "incidencias_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidencias" ADD CONSTRAINT "incidencias_abierta_por_fkey" FOREIGN KEY ("abierta_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidencias" ADD CONSTRAINT "incidencias_tarea_id_fkey" FOREIGN KEY ("tarea_id") REFERENCES "tareas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidencias" ADD CONSTRAINT "incidencias_responsable_id_fkey" FOREIGN KEY ("responsable_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidencias" ADD CONSTRAINT "incidencias_presupuesto_adicional_id_fkey" FOREIGN KEY ("presupuesto_adicional_id") REFERENCES "presupuestos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eventos_incidencia" ADD CONSTRAINT "eventos_incidencia_incidencia_id_fkey" FOREIGN KEY ("incidencia_id") REFERENCES "incidencias"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eventos_incidencia" ADD CONSTRAINT "eventos_incidencia_responsable_id_fkey" FOREIGN KEY ("responsable_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eventos_incidencia" ADD CONSTRAINT "eventos_incidencia_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos_incidencia" ADD CONSTRAINT "fotos_incidencia_incidencia_id_fkey" FOREIGN KEY ("incidencia_id") REFERENCES "incidencias"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos_incidencia" ADD CONSTRAINT "fotos_incidencia_evento_id_fkey" FOREIGN KEY ("evento_id") REFERENCES "eventos_incidencia"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos_incidencia" ADD CONSTRAINT "fotos_incidencia_archivo_id_fkey" FOREIGN KEY ("archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos_incidencia" ADD CONSTRAINT "fotos_incidencia_subida_por_fkey" FOREIGN KEY ("subida_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidencia_contactos_externos" ADD CONSTRAINT "incidencia_contactos_externos_incidencia_id_fkey" FOREIGN KEY ("incidencia_id") REFERENCES "incidencias"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidencia_contactos_externos" ADD CONSTRAINT "incidencia_contactos_externos_contacto_externo_id_fkey" FOREIGN KEY ("contacto_externo_id") REFERENCES "contactos_externos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidencia_contactos_externos" ADD CONSTRAINT "incidencia_contactos_externos_vinculado_por_fkey" FOREIGN KEY ("vinculado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas que Prisma no expresa (plan 015 §5). Las validaciones del servicio llegan antes: estos CHECK son la red.
-- Incidencia: un bloqueo siempre tiene tarea (H4); fuera de ABIERTA siempre hay responsable (CA-3.1);
-- solo un reclamo puede venir del lado del cliente (H10); el adicional sale de un problema técnico (CA-5.1).
ALTER TABLE "incidencias" ADD CONSTRAINT "incidencias_bloqueo_tarea_ck"
  CHECK ("tipo" <> 'BLOQUEO_TAREA' OR "tarea_id" IS NOT NULL);
ALTER TABLE "incidencias" ADD CONSTRAINT "incidencias_responsable_ck"
  CHECK ("estado" = 'ABIERTA' OR "responsable_id" IS NOT NULL);
ALTER TABLE "incidencias" ADD CONSTRAINT "incidencias_de_cliente_ck"
  CHECK (NOT "de_cliente" OR "tipo" = 'RECLAMO_CLIENTE');
ALTER TABLE "incidencias" ADD CONSTRAINT "incidencias_adicional_ck"
  CHECK ("presupuesto_adicional_id" IS NULL OR "tipo" = 'PROBLEMA_TECNICO');
-- Evento: un comentario visible para el cliente tiene que existir (H11).
ALTER TABLE "eventos_incidencia" ADD CONSTRAINT "eventos_incidencia_comentario_visible_ck"
  CHECK (NOT "comentario_visible" OR "comentario" IS NOT NULL);

-- Spec 015 CA-4.4 (H17): cada bloqueo manual abierto queda como incidencia Bloqueo de tarea En gestión,
-- criticidad Media, con el motivo como descripción, sin foto (única excepción a la regla 1), quien bloqueó
-- como autor, la fecha original y la Arquitecta como responsable (la que bloqueó, o la primera activa; si no
-- hay ninguna, quien bloqueó, porque el CHECK exige responsable). No toca horas_perdidas ni computado_hasta.
CREATE TEMPORARY TABLE "_bloqueos_manuales_015" AS
SELECT b."id" AS bloqueo_id, b."tarea_id", b."motivo", b."bloqueada_por", b."bloqueada_en", t."obra_id",
       gen_random_uuid() AS incidencia_id, gen_random_uuid() AS evento_id,
       COALESCE(
         (SELECT u."id" FROM "usuarios" u WHERE u."id" = b."bloqueada_por" AND u."perfil" = 'ARQUITECTA'),
         (SELECT u."id" FROM "usuarios" u WHERE u."perfil" = 'ARQUITECTA' AND u."estado" = 'ACTIVA'
           ORDER BY u."created_at", u."id" LIMIT 1),
         b."bloqueada_por"
       ) AS responsable_id
FROM "bloqueos_tarea" b JOIN "tareas" t ON t."id" = b."tarea_id"
WHERE b."desbloqueada_en" IS NULL AND b."incidencia_id" IS NULL AND t."estado" = 'BLOQUEADA';

INSERT INTO "incidencias" ("id", "obra_id", "tipo", "criticidad", "descripcion", "estado", "abierta_por",
  "de_cliente", "tarea_id", "responsable_id", "visible_cliente", "en_garantia", "migrada", "version",
  "created_at", "updated_at")
SELECT m.incidencia_id, m."obra_id", 'BLOQUEO_TAREA'::"tipo_incidencia", 'MEDIA'::"criticidad_incidencia",
  LEFT(m."motivo", 2000), 'EN_GESTION'::"estado_incidencia", m."bloqueada_por", false, m."tarea_id",
  m.responsable_id, false, false, true, 0, m."bloqueada_en", CURRENT_TIMESTAMP
FROM "_bloqueos_manuales_015" m;

INSERT INTO "eventos_incidencia" ("id", "incidencia_id", "accion", "de", "a", "comentario",
  "comentario_visible", "responsable_id", "usuario_id", "created_at", "updated_at")
SELECT m.evento_id, m.incidencia_id, 'MIGRAR'::"accion_incidencia", NULL, 'EN_GESTION'::"estado_incidencia",
  'Convertida del bloqueo manual (spec 015)', false, m.responsable_id, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "_bloqueos_manuales_015" m;

UPDATE "bloqueos_tarea" b SET "incidencia_id" = m.incidencia_id, "updated_at" = CURRENT_TIMESTAMP
FROM "_bloqueos_manuales_015" m WHERE b."id" = m.bloqueo_id;

INSERT INTO "registro_auditoria" ("id", "fecha", "usuario_id", "accion", "entidad", "entidad_id", "obra_id", "detalle")
SELECT gen_random_uuid(), CURRENT_TIMESTAMP, NULL, 'INCIDENCIA_MIGRADA', 'incidencia', m.incidencia_id::text,
  m."obra_id", jsonb_build_object('bloqueoId', m.bloqueo_id, 'tareaId', m."tarea_id",
    'responsableId', m.responsable_id, 'contexto', 'migracion-015')
FROM "_bloqueos_manuales_015" m;

DROP TABLE "_bloqueos_manuales_015";
