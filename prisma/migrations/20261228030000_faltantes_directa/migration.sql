-- Spec 009 T029: faltantes de una compra directa, en texto libre. Aditiva.
ALTER TABLE "entregas_material" ADD COLUMN "faltantes_detalle" VARCHAR(2000);
