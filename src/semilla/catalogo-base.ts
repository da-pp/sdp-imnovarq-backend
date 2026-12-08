/**
 * Catálogo inicial (spec 003, T003). La Arquitecta lo edita desde el
 * catálogo; la semilla solo lo carga en una base vacía.
 */

/** CA-1.2: rubros con la etapa que ve el cliente en el cronograma (spec 006). */
export const RUBROS_BASE = [
  { nombre: 'Demolición', etapaDefecto: 'Demolición' },
  { nombre: 'Albañilería', etapaDefecto: 'Obra gruesa' },
  { nombre: 'Electricidad', etapaDefecto: 'Instalaciones' },
  { nombre: 'Plomería', etapaDefecto: 'Instalaciones' },
  { nombre: 'Pintura', etapaDefecto: 'Terminaciones' },
] as const;

/**
 * CA-4.2: las 9 cláusulas del MVP §16.4. Variables (CA-4.1): `{N}` días de
 * validez, `{dias_entrega}`, `{plan}` y `{meses_garantia}`.
 */
export const CLAUSULAS_BASE = [
  {
    titulo: 'Validez del presupuesto',
    texto: 'Validez del presupuesto: {N} días o a convenir.',
  },
  {
    titulo: 'Plazo de ejecución',
    texto: 'Plazo de ejecución: según el avance de la obra.',
  },
  {
    titulo: 'Plazo de entrega',
    texto:
      'Plazo de entrega: {dias_entrega} días después de realizado el anticipo.',
  },
  { titulo: 'Forma de pago', texto: 'Forma de pago: {plan}.' },
  {
    titulo: 'Requisitos de instalación',
    texto:
      'Previo a la instalación se solicitan planos de cañerías del área de trabajo; para instalaciones fuera de planta baja se requiere montacargas o ascensor.',
  },
  {
    titulo: 'Garantía',
    texto: 'Garantía por defectos de fabricación: {meses_garantia} meses.',
  },
  {
    titulo: 'Trabajos adicionales',
    texto:
      'Cualquier trabajo adicional no expresado deberá cotizarse por separado.',
  },
  {
    titulo: 'Alcance del personal',
    texto:
      'El personal afectado no está autorizado a realizar tareas ajenas a este presupuesto.',
  },
  {
    titulo: 'Demoras de acceso',
    texto:
      'Demoras de acceso atribuibles al cliente o a terceros podrán generar cargos por horas no operativas.',
  },
] as const;
