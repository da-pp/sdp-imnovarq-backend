-- Matriz de base tras las clarificaciones del 27/12/2026 (specs 010, 011, 013, 015): lectura parcial nueva.
-- La fila "proveedores" (spec 014) la crea la semilla, como cualquier recurso nuevo.
UPDATE "permisos" SET "permitido" = true, "updated_at" = now()
  WHERE "accion" = 'LEER' AND (
       ("perfil" = 'DISENADOR' AND "recurso" IN ('legajos', 'caja-chica', 'catalogo-estudio-ventas'))
    OR ("perfil" IN ('CLIENTE', 'CONTACTO') AND "recurso" = 'incidencias-internas')
  ) AND "editable" = true;
