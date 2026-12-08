-- T041 (H19): la ficha nunca queda sin medio de contacto (CA-1.1), tampoco
-- con dos ediciones simultáneas que borran uno cada una. La aplicación
-- traduce la violación a 400 CONTACTO_REQUERIDO.
-- Prisma no modela CHECK: se mantiene solo en las migraciones.
ALTER TABLE "clientes"
  ADD CONSTRAINT "clientes_contacto_check"
  CHECK ("email" IS NOT NULL OR "telefono_e164" IS NOT NULL);
