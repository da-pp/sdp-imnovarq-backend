-- Spec 013: terminaciones y catálogo del estudio (plan §5). Migración aditiva: ocho enums y nueve tablas nuevas; no toca tablas existentes, salvo el UPDATE de permisos del final (N-060).
-- CreateEnum
CREATE TYPE "categoria_producto" AS ENUM ('BANO', 'COCINA', 'ILUMINACION', 'ACCESORIOS', 'REVESTIMIENTOS');

-- CreateEnum
CREATE TYPE "estado_producto" AS ENUM ('ACTIVO', 'INACTIVO');

-- CreateEnum
CREATE TYPE "estado_venta" AS ENUM ('POR_COBRAR', 'COBRADA', 'ANULADA');

-- CreateEnum
CREATE TYPE "estado_pago_venta" AS ENUM ('SUBIDO', 'VALIDADO', 'RECHAZADO');

-- CreateEnum
CREATE TYPE "estado_seleccion" AS ENUM ('ABIERTA', 'ELEGIDA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "estado_compra_eleccion" AS ENUM ('POR_COMPRAR', 'COMPRADO', 'ENTREGADO');

-- CreateEnum
CREATE TYPE "via_compra_eleccion" AS ENUM ('ESTUDIO', 'CUENTA_CLIENTE', 'COMPRA_DIRECTA', 'CATALOGO');

-- CreateEnum
CREATE TYPE "estado_visita_compras" AS ENUM ('AGENDADA', 'CANCELADA');

-- CreateTable
CREATE TABLE "productos_catalogo" (
    "id" UUID NOT NULL,
    "nombre" VARCHAR(200) NOT NULL,
    "descripcion" VARCHAR(1000),
    "categoria" "categoria_producto" NOT NULL,
    "medidas" VARCHAR(200),
    "precio_venta" DECIMAL(14,2) NOT NULL,
    "costo" DECIMAL(14,2) NOT NULL,
    "proveedor" VARCHAR(200) NOT NULL,
    "estado" "estado_producto" NOT NULL DEFAULT 'ACTIVO',
    "creado_por" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "productos_catalogo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fotos_producto_catalogo" (
    "id" UUID NOT NULL,
    "producto_id" UUID NOT NULL,
    "archivo_id" UUID NOT NULL,
    "orden" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fotos_producto_catalogo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ventas" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "cliente_id" UUID NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "costo" DECIMAL(14,2) NOT NULL,
    "estado" "estado_venta" NOT NULL DEFAULT 'POR_COBRAR',
    "creada_por" UUID NOT NULL,
    "cobrada_en" TIMESTAMPTZ(3),
    "anulada_por" UUID,
    "anulada_en" TIMESTAMPTZ(3),
    "motivo_anulacion" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ventas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lineas_venta" (
    "id" UUID NOT NULL,
    "venta_id" UUID NOT NULL,
    "producto_id" UUID NOT NULL,
    "descripcion" VARCHAR(200) NOT NULL,
    "cantidad" DECIMAL(10,2) NOT NULL,
    "precio_unitario" DECIMAL(14,2) NOT NULL,
    "costo_unitario" DECIMAL(14,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lineas_venta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pagos_venta" (
    "id" UUID NOT NULL,
    "venta_id" UUID NOT NULL,
    "estado" "estado_pago_venta" NOT NULL,
    "monto" DECIMAL(14,2) NOT NULL,
    "fecha" DATE NOT NULL,
    "fecha_acreditacion" DATE,
    "medio" "medio_pago" NOT NULL,
    "comprobante_archivo_id" UUID NOT NULL,
    "subido_por" UUID NOT NULL,
    "revisado_por" UUID,
    "revisado_en" TIMESTAMPTZ(3),
    "motivo_rechazo" TEXT,
    "recibo_numero" TEXT,
    "recibo_pdf_key" TEXT,
    "recibo_emitido_en" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pagos_venta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "selecciones" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "ubicacion" VARCHAR(120) NOT NULL,
    "titulo" VARCHAR(200) NOT NULL,
    "descripcion" VARCHAR(1000),
    "fecha_limite" DATE NOT NULL,
    "estado" "estado_seleccion" NOT NULL DEFAULT 'ABIERTA',
    "opcion_elegida_id" UUID,
    "elegida_por" UUID,
    "elegida_en" TIMESTAMPTZ(3),
    "estado_compra" "estado_compra_eleccion",
    "via_compra" "via_compra_eleccion",
    "compra_actualizada_por" UUID,
    "compra_actualizada_en" TIMESTAMPTZ(3),
    "venta_id" UUID,
    "cancelada_por" UUID,
    "cancelada_en" TIMESTAMPTZ(3),
    "motivo_cancelacion" TEXT,
    "recordatorio_enviado_en" TIMESTAMPTZ(3),
    "vencimiento_avisado_en" TIMESTAMPTZ(3),
    "creada_por" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "selecciones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opciones_seleccion" (
    "id" UUID NOT NULL,
    "seleccion_id" UUID NOT NULL,
    "orden" SMALLINT NOT NULL,
    "titulo" VARCHAR(200) NOT NULL,
    "foto_archivo_id" UUID,
    "link" VARCHAR(500),
    "precio_orientativo" DECIMAL(14,2),
    "medidas" VARCHAR(200),
    "notas" VARCHAR(1000),
    "recomendada" BOOLEAN NOT NULL DEFAULT false,
    "producto_id" UUID,
    "cantidad" DECIMAL(10,2),
    "precio_venta" DECIMAL(14,2),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "opciones_seleccion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cambios_seleccion" (
    "id" UUID NOT NULL,
    "seleccion_id" UUID NOT NULL,
    "de" "estado_seleccion",
    "a" "estado_seleccion" NOT NULL,
    "opcion_id" UUID,
    "estado_compra" "estado_compra_eleccion",
    "motivo" TEXT,
    "usuario_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cambios_seleccion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comentarios_seleccion" (
    "id" UUID NOT NULL,
    "seleccion_id" UUID NOT NULL,
    "autor_id" UUID NOT NULL,
    "texto" VARCHAR(1000) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "comentarios_seleccion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visitas_compras" (
    "id" UUID NOT NULL,
    "obra_id" UUID NOT NULL,
    "inicio" TIMESTAMPTZ(3) NOT NULL,
    "duracion_min" INTEGER NOT NULL DEFAULT 120,
    "lugar" VARCHAR(300) NOT NULL,
    "lista" VARCHAR(200)[],
    "estado" "estado_visita_compras" NOT NULL DEFAULT 'AGENDADA',
    "programada_en" TIMESTAMPTZ(3) NOT NULL,
    "recordatorio_enviado_en" TIMESTAMPTZ(3),
    "cancelada_por" UUID,
    "cancelada_en" TIMESTAMPTZ(3),
    "motivo_cancelacion" TEXT,
    "google_event_id" TEXT,
    "creada_por" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "visitas_compras_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "productos_catalogo_estado_categoria_idx" ON "productos_catalogo"("estado", "categoria");

-- CreateIndex
CREATE UNIQUE INDEX "fotos_producto_catalogo_archivo_id_key" ON "fotos_producto_catalogo"("archivo_id");

-- CreateIndex
CREATE INDEX "fotos_producto_catalogo_producto_id_orden_idx" ON "fotos_producto_catalogo"("producto_id", "orden");

-- CreateIndex
CREATE INDEX "ventas_obra_id_idx" ON "ventas"("obra_id");

-- CreateIndex
CREATE INDEX "ventas_estado_created_at_idx" ON "ventas"("estado", "created_at");

-- CreateIndex
CREATE INDEX "lineas_venta_venta_id_idx" ON "lineas_venta"("venta_id");

-- CreateIndex
CREATE INDEX "lineas_venta_producto_id_idx" ON "lineas_venta"("producto_id");

-- CreateIndex
CREATE UNIQUE INDEX "pagos_venta_comprobante_archivo_id_key" ON "pagos_venta"("comprobante_archivo_id");

-- CreateIndex
CREATE UNIQUE INDEX "pagos_venta_recibo_numero_key" ON "pagos_venta"("recibo_numero");

-- CreateIndex
CREATE INDEX "pagos_venta_venta_id_idx" ON "pagos_venta"("venta_id");

-- CreateIndex
CREATE INDEX "pagos_venta_estado_idx" ON "pagos_venta"("estado");

-- CreateIndex
CREATE UNIQUE INDEX "selecciones_venta_id_key" ON "selecciones"("venta_id");

-- CreateIndex
CREATE INDEX "selecciones_obra_id_estado_idx" ON "selecciones"("obra_id", "estado");

-- CreateIndex
CREATE INDEX "selecciones_estado_fecha_limite_idx" ON "selecciones"("estado", "fecha_limite");

-- CreateIndex
CREATE UNIQUE INDEX "opciones_seleccion_foto_archivo_id_key" ON "opciones_seleccion"("foto_archivo_id");

-- CreateIndex
CREATE INDEX "opciones_seleccion_producto_id_idx" ON "opciones_seleccion"("producto_id");

-- CreateIndex
CREATE UNIQUE INDEX "opciones_seleccion_seleccion_id_orden_key" ON "opciones_seleccion"("seleccion_id", "orden");

-- CreateIndex
CREATE UNIQUE INDEX "opciones_seleccion_seleccion_id_id_key" ON "opciones_seleccion"("seleccion_id", "id");

-- CreateIndex
CREATE INDEX "cambios_seleccion_seleccion_id_created_at_idx" ON "cambios_seleccion"("seleccion_id", "created_at");

-- CreateIndex
CREATE INDEX "comentarios_seleccion_seleccion_id_created_at_idx" ON "comentarios_seleccion"("seleccion_id", "created_at");

-- CreateIndex
CREATE INDEX "visitas_compras_obra_id_inicio_idx" ON "visitas_compras"("obra_id", "inicio");

-- CreateIndex
CREATE INDEX "visitas_compras_estado_inicio_idx" ON "visitas_compras"("estado", "inicio");

-- AddForeignKey
ALTER TABLE "productos_catalogo" ADD CONSTRAINT "productos_catalogo_creado_por_fkey" FOREIGN KEY ("creado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos_producto_catalogo" ADD CONSTRAINT "fotos_producto_catalogo_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "productos_catalogo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos_producto_catalogo" ADD CONSTRAINT "fotos_producto_catalogo_archivo_id_fkey" FOREIGN KEY ("archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_creada_por_fkey" FOREIGN KEY ("creada_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_anulada_por_fkey" FOREIGN KEY ("anulada_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lineas_venta" ADD CONSTRAINT "lineas_venta_venta_id_fkey" FOREIGN KEY ("venta_id") REFERENCES "ventas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lineas_venta" ADD CONSTRAINT "lineas_venta_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "productos_catalogo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_venta" ADD CONSTRAINT "pagos_venta_venta_id_fkey" FOREIGN KEY ("venta_id") REFERENCES "ventas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_venta" ADD CONSTRAINT "pagos_venta_comprobante_archivo_id_fkey" FOREIGN KEY ("comprobante_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_venta" ADD CONSTRAINT "pagos_venta_subido_por_fkey" FOREIGN KEY ("subido_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_venta" ADD CONSTRAINT "pagos_venta_revisado_por_fkey" FOREIGN KEY ("revisado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "selecciones" ADD CONSTRAINT "selecciones_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "selecciones" ADD CONSTRAINT "selecciones_id_opcion_elegida_id_fkey" FOREIGN KEY ("id", "opcion_elegida_id") REFERENCES "opciones_seleccion"("seleccion_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "selecciones" ADD CONSTRAINT "selecciones_venta_id_fkey" FOREIGN KEY ("venta_id") REFERENCES "ventas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "selecciones" ADD CONSTRAINT "selecciones_elegida_por_fkey" FOREIGN KEY ("elegida_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "selecciones" ADD CONSTRAINT "selecciones_compra_actualizada_por_fkey" FOREIGN KEY ("compra_actualizada_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "selecciones" ADD CONSTRAINT "selecciones_cancelada_por_fkey" FOREIGN KEY ("cancelada_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "selecciones" ADD CONSTRAINT "selecciones_creada_por_fkey" FOREIGN KEY ("creada_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opciones_seleccion" ADD CONSTRAINT "opciones_seleccion_seleccion_id_fkey" FOREIGN KEY ("seleccion_id") REFERENCES "selecciones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opciones_seleccion" ADD CONSTRAINT "opciones_seleccion_foto_archivo_id_fkey" FOREIGN KEY ("foto_archivo_id") REFERENCES "archivos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opciones_seleccion" ADD CONSTRAINT "opciones_seleccion_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "productos_catalogo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_seleccion" ADD CONSTRAINT "cambios_seleccion_seleccion_id_fkey" FOREIGN KEY ("seleccion_id") REFERENCES "selecciones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_seleccion" ADD CONSTRAINT "cambios_seleccion_opcion_id_fkey" FOREIGN KEY ("opcion_id") REFERENCES "opciones_seleccion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cambios_seleccion" ADD CONSTRAINT "cambios_seleccion_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comentarios_seleccion" ADD CONSTRAINT "comentarios_seleccion_seleccion_id_fkey" FOREIGN KEY ("seleccion_id") REFERENCES "selecciones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comentarios_seleccion" ADD CONSTRAINT "comentarios_seleccion_autor_id_fkey" FOREIGN KEY ("autor_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visitas_compras" ADD CONSTRAINT "visitas_compras_obra_id_fkey" FOREIGN KEY ("obra_id") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visitas_compras" ADD CONSTRAINT "visitas_compras_cancelada_por_fkey" FOREIGN KEY ("cancelada_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visitas_compras" ADD CONSTRAINT "visitas_compras_creada_por_fkey" FOREIGN KEY ("creada_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reglas que Prisma no expresa (plan 013 §5). Las validaciones del servicio llegan antes: estos CHECK son la red.
-- Producto: solo en pesos (regla 4); precio de venta positivo y costo no negativo (CA-3.1). Búsqueda por nombre.
ALTER TABLE "productos_catalogo" ADD CONSTRAINT "productos_catalogo_montos_ck"
  CHECK ("precio_venta" > 0 AND "costo" >= 0);
CREATE INDEX "productos_catalogo_nombre_lower_idx" ON "productos_catalogo"(lower("nombre"));
-- Venta: total positivo y costo no negativo; COBRADA ⇔ cobrada_en; ANULADA ⇔ anulada_en y motivo (CA-4.2, H5).
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_montos_ck" CHECK ("total" > 0 AND "costo" >= 0);
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_cobrada_ck"
  CHECK (("estado" = 'COBRADA') = ("cobrada_en" IS NOT NULL));
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_anulada_ck"
  CHECK (("estado" = 'ANULADA') = ("anulada_en" IS NOT NULL AND "motivo_anulacion" IS NOT NULL));
-- Línea: cantidad positiva; precio y costo unitarios no negativos (N-064).
ALTER TABLE "lineas_venta" ADD CONSTRAINT "lineas_venta_montos_ck"
  CHECK ("cantidad" > 0 AND "precio_unitario" >= 0 AND "costo_unitario" >= 0);
-- Pago: monto positivo; VALIDADO ⇔ acreditación y recibo REC; RECHAZADO ⇒ motivo; un solo pago vivo por venta (H7).
ALTER TABLE "pagos_venta" ADD CONSTRAINT "pagos_venta_monto_ck" CHECK ("monto" > 0);
ALTER TABLE "pagos_venta" ADD CONSTRAINT "pagos_venta_validado_ck"
  CHECK (("estado" = 'VALIDADO') = ("fecha_acreditacion" IS NOT NULL AND "recibo_numero" IS NOT NULL));
ALTER TABLE "pagos_venta" ADD CONSTRAINT "pagos_venta_motivo_ck"
  CHECK ("estado" <> 'RECHAZADO' OR "motivo_rechazo" IS NOT NULL);
CREATE UNIQUE INDEX "pagos_venta_vivo_key" ON "pagos_venta"("venta_id") WHERE "estado" IN ('SUBIDO', 'VALIDADO');
-- Selección: ELEGIDA ⇔ opción y estado de compra; CANCELADA ⇒ motivo; fuera de POR_COMPRAR ⇒ vía (H5, H9).
ALTER TABLE "selecciones" ADD CONSTRAINT "selecciones_elegida_ck"
  CHECK (("estado" = 'ELEGIDA') = ("opcion_elegida_id" IS NOT NULL AND "estado_compra" IS NOT NULL));
ALTER TABLE "selecciones" ADD CONSTRAINT "selecciones_cancelada_ck"
  CHECK ("estado" <> 'CANCELADA' OR "motivo_cancelacion" IS NOT NULL);
ALTER TABLE "selecciones" ADD CONSTRAINT "selecciones_via_ck"
  CHECK ("estado_compra" IS NULL OR "estado_compra" = 'POR_COMPRAR' OR "via_compra" IS NOT NULL);
-- Opción: orden 1..4; libre (foto o link, precio orientativo) o del catálogo (producto, cantidad y precio congelado);
-- a lo sumo una recomendada por selección (H2, H6).
ALTER TABLE "opciones_seleccion" ADD CONSTRAINT "opciones_seleccion_orden_ck" CHECK ("orden" BETWEEN 1 AND 4);
ALTER TABLE "opciones_seleccion" ADD CONSTRAINT "opciones_seleccion_precio_ck" CHECK (
  ("precio_orientativo" IS NULL OR "precio_orientativo" > 0)
  AND ("cantidad" IS NULL OR "cantidad" > 0)
  AND ("precio_venta" IS NULL OR "precio_venta" > 0));
ALTER TABLE "opciones_seleccion" ADD CONSTRAINT "opciones_seleccion_catalogo_ck"
  CHECK (("producto_id" IS NULL) = ("cantidad" IS NULL AND "precio_venta" IS NULL)
     AND ("producto_id" IS NULL) = ("cantidad" IS NULL)
     AND ("producto_id" IS NULL) = ("precio_venta" IS NULL));
ALTER TABLE "opciones_seleccion" ADD CONSTRAINT "opciones_seleccion_tipo_ck" CHECK (
  ("producto_id" IS NOT NULL AND "foto_archivo_id" IS NULL AND "link" IS NULL AND "precio_orientativo" IS NULL)
  OR ("producto_id" IS NULL AND ("foto_archivo_id" IS NOT NULL OR "link" IS NOT NULL)));
CREATE UNIQUE INDEX "opciones_seleccion_recomendada_key" ON "opciones_seleccion"("seleccion_id") WHERE "recomendada";
-- Visita: duración de 15 a 480 minutos; lista de 1 a 30 líneas (H13); CANCELADA ⇒ motivo.
ALTER TABLE "visitas_compras" ADD CONSTRAINT "visitas_compras_duracion_ck" CHECK ("duracion_min" BETWEEN 15 AND 480);
ALTER TABLE "visitas_compras" ADD CONSTRAINT "visitas_compras_lista_ck"
  CHECK ("lista" IS NOT NULL AND cardinality("lista") BETWEEN 1 AND 30);
ALTER TABLE "visitas_compras" ADD CONSTRAINT "visitas_compras_cancelada_ck"
  CHECK ("estado" <> 'CANCELADA' OR "motivo_cancelacion" IS NOT NULL);

-- Spec 013 (N-060): el cliente y sus contactos eligen terminaciones (APROBAR); respeta lo que Sis editó.
UPDATE "permisos" SET "permitido" = true, "updated_at" = now()
  WHERE "recurso" = 'catalogo-estudio-ventas' AND "accion" = 'APROBAR'
    AND "perfil" IN ('CLIENTE', 'CONTACTO') AND "editable" = true;
