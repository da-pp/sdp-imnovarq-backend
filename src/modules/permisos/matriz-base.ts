import type { AccionPermiso, Perfil } from '../../generated/prisma/enums.js';

/**
 * Matriz de permisos de base, transcrita de `.sdd/base/permisos.md` §1 (spec 001, RF-9).
 * La semilla la carga en la tabla `permisos`; desde ahí Sis la edita sin tocar código.
 *
 * Niveles → acciones:
 *   E crea/edita → LEER + EDITAR
 *   A aprueba/decide → LEER + APROBAR
 *   L solo lectura → LEER
 *   P parcial → LEER, más las acciones que la nota del recurso indica (`parcial`).
 *     El recorte del alcance (solo lo propio, solo el total…) lo aplica cada módulo.
 *   — no ve → nada
 *
 * El contacto adicional (CONTACTO) parte de los permisos del cliente; RF-8 limita
 * en código lo que hace con permiso Solo lectura.
 */
export type Nivel = 'E' | 'A' | 'L' | 'P' | '—';

export const PERFILES_DE_LA_MATRIZ = [
  'ARQUITECTA',
  'DISENADOR',
  'CLIENTE',
  'ADMINISTRACION',
  'CONTRATISTA',
  'SISTEMA',
] as const satisfies readonly Perfil[];

type PerfilDeLaMatriz = (typeof PERFILES_DE_LA_MATRIZ)[number];

export const ACCIONES = [
  'LEER',
  'EDITAR',
  'APROBAR',
] as const satisfies readonly AccionPermiso[];

type Niveles = readonly [
  arq: Nivel,
  dis: Nivel,
  cli: Nivel,
  adm: Nivel,
  cont: Nivel,
  sis: Nivel,
];

export type Recurso = {
  /** Nombre exacto de la fila en permisos.md; sin nombre = recurso agregado por una regla. */
  nombre?: string;
  niveles: Niveles;
  /** Acciones extra de las celdas P, según la nota del recurso. */
  parcial?: Partial<Record<PerfilDeLaMatriz, AccionPermiso[]>>;
};

export const MATRIZ_BASE = {
  'cuentas-usuario': {
    nombre: 'Cuentas de usuario',
    niveles: ['L', '—', '—', 'L', '—', 'E'],
  },
  'contactos-adicionales': {
    nombre: 'Contactos adicionales del cliente',
    niveles: ['E', '—', 'L', 'L', '—', '—'],
  },
  legajos: {
    nombre: 'Legajos (contratistas, diseñadores)',
    // Arq lee sin datos sensibles; Dis lee el suyo (spec 010).
    niveles: ['P', 'P', '—', 'E', 'P', '—'],
    // Cont edita teléfono, nombre de fantasía y CBU (el CBU queda pendiente de Adm).
    parcial: { CONTRATISTA: ['EDITAR'] },
  },
  'calificacion-contratistas': {
    nombre: 'Calificación interna de contratistas',
    niveles: ['E', '—', '—', '—', '—', '—'],
  },
  'credencial-qr': {
    nombre: 'Credencial QR',
    niveles: ['L', '—', '—', 'E', 'P', '—'],
  },
  'clientes-citas-relevamiento': {
    nombre: 'Clientes, citas, relevamiento',
    // Adm: P = solo lee la ficha (contacto y fiscales); el módulo recorta citas y relevamientos.
    niveles: ['E', '—', 'P', 'P', '—', '—'],
  },
  'catalogo-trabajos-plantillas': {
    nombre: 'Catálogo de trabajos y plantillas',
    niveles: ['E', '—', '—', '—', '—', '—'],
  },
  'presupuesto-costos': {
    nombre: 'Presupuesto (con costos y margen)',
    niveles: ['E', '—', '—', '—', '—', '—'],
  },
  'presupuesto-cliente': {
    nombre: 'Presupuesto (versión cliente)',
    niveles: ['E', '—', 'A', 'L', '—', 'P'],
  },
  'presupuesto-sin-precios': {
    nombre: 'Presupuesto (sin precios)',
    niveles: ['L', '—', '—', '—', 'P', '—'],
  },
  'plan-cuotas': {
    nombre: 'Plan de cuotas',
    niveles: ['E', '—', 'L', 'L', '—', '—'],
  },
  'comprobantes-recibos': {
    nombre: 'Comprobantes y recibos del cliente',
    niveles: ['L', '—', 'E', 'A', '—', '—'],
  },
  'obra-ficha-tecnica': {
    nombre: 'Obra y ficha técnica',
    niveles: ['E', 'L', 'P', 'L', 'P', '—'],
  },
  'checklist-cliente': {
    nombre: 'Checklist de datos del cliente',
    niveles: ['E', 'L', 'E', '—', '—', '—'],
  },
  'cronograma-gantt': {
    nombre: 'Cronograma (Gantt completo)',
    niveles: ['E', '—', '—', '—', '—', '—'],
  },
  'cronograma-etapas-hitos': {
    nombre: 'Cronograma (etapas e hitos)',
    niveles: ['E', 'L', 'L', 'P', 'P', '—'],
  },
  tareas: {
    nombre: 'Tareas',
    niveles: ['E', '—', '—', 'L', 'P', '—'],
    // Spec 007: Cont acepta, rechaza, inicia y bloquea sus tareas.
    parcial: { CONTRATISTA: ['EDITAR'] },
  },
  evidencias: {
    nombre: 'Evidencias (fotos de tareas)',
    niveles: ['A', 'P', 'P', '—', 'P', '—'],
    // Cont sube las evidencias de sus tareas.
    parcial: { CONTRATISTA: ['EDITAR'] },
  },
  diseno: {
    nombre: 'Diseño (versiones, marcadores)',
    niveles: ['A', 'E', 'A', '—', '—', '—'],
  },
  'pedidos-material': {
    nombre: 'Pedidos de material',
    niveles: ['A', '—', '—', 'L', 'E', '—'],
  },
  entregas: {
    nombre: 'Entregas',
    niveles: ['E', '—', 'P', 'L', 'P', '—'],
    // Cli registra sus compras directas y recibe; Cont recibe las de sus tareas (009 H1).
    parcial: { CLIENTE: ['EDITAR'], CONTRATISTA: ['EDITAR'] },
  },
  'pagos-contratistas': {
    nombre: 'Pagos a contratistas y anticipos',
    niveles: ['L', '—', '—', 'E', 'P', '—'],
  },
  'caja-chica': {
    nombre: 'Caja chica',
    // Dis carga gastos del fondo del que es responsable (spec 011).
    niveles: ['A', 'P', '—', 'E', '—', '—'],
  },
  'gastos-cliente': {
    nombre: 'Gastos del cliente (cuenta corriente / fondo)',
    niveles: ['E', '—', 'A', 'E', '—', '—'],
  },
  'catalogo-estudio-ventas': {
    nombre: 'Catálogo del estudio y ventas',
    // Dis ve las selecciones de sus obras, sin precios (spec 013).
    niveles: ['E', 'P', 'P', 'L', '—', '—'],
    // Cli (y el contacto Completo) elige y comenta terminaciones (spec 013, N-060);
    // pagar la venta usa comprobantes-recibos.
    parcial: { CLIENTE: ['APROBAR'] },
  },
  'encargos-terceros': {
    nombre: 'Encargos a terceros',
    // Adm registra pagos sin ver costo ni margen (spec 014).
    niveles: ['E', 'P', 'A', 'P', 'P', '—'],
    // Adm registra pagos al proveedor y opera la entrega (spec 014, N-070);
    // marca hitos de evento con comprobantes-recibos.
    parcial: { ADMINISTRACION: ['EDITAR'] },
  },
  proveedores: {
    nombre: 'Proveedores (encargos)',
    niveles: ['E', '—', '—', 'E', '—', '—'],
  },
  adicionales: {
    nombre: 'Adicionales',
    niveles: ['E', '—', 'A', 'L', '—', '—'],
  },
  'incidencias-internas': {
    nombre: 'Incidencias internas',
    // Cli: P, pero la restricción dura le niega este recurso; ve las
    // visibles por Reclamos del cliente, con la vista reducida (spec 015 H1).
    niveles: ['E', '—', 'P', 'P', 'P', '—'],
    // Cont abre sobre su tarea y resuelve las que tiene asignadas; Adm no
    // abre (spec 015 H2): su EDITAR es solo para resolver las asignadas.
    parcial: { ADMINISTRACION: ['EDITAR'], CONTRATISTA: ['EDITAR'] },
  },
  'reclamos-cliente': {
    nombre: 'Reclamos del cliente',
    niveles: ['A', '—', 'E', 'P', 'P', '—'],
  },
  'acta-entrega-garantia': {
    nombre: 'Acta de entrega y garantía',
    niveles: ['E', '—', 'A', 'L', 'P', '—'],
  },
  reportes: {
    nombre: 'Reportes (contador, ingresos/egresos)',
    niveles: ['L', '—', '—', 'E', '—', '—'],
  },
  'dashboard-global': {
    nombre: 'Dashboard global',
    niveles: ['L', '—', '—', '—', '—', '—'],
  },
  auditoria: { nombre: 'Auditoría', niveles: ['L', '—', '—', '—', '—', 'E'] },
  configuracion: {
    nombre:
      'Configuración (parámetros, roles, plantillas, marca, integraciones)',
    niveles: ['L', '—', '—', '—', '—', 'E'],
  },
  // Constitución II y permisos.md §3: el cliente nunca escribe a contratistas, ni al revés.
  // Se modela como recurso para mostrarlo bloqueado en la matriz (CA-9.2).
  'chat-cliente-contratista': { niveles: ['—', '—', '—', '—', '—', '—'] },
} as const satisfies Record<string, Recurso>;

export type SlugRecurso = keyof typeof MATRIZ_BASE;

/**
 * Restricciones duras: no editables por Sis. `denegar` fija permitido = false;
 * `garantizar` fija permitido = true (evita que Sis se quite su propio acceso).
 */
type Bloqueo = {
  perfiles: readonly Perfil[];
  recursos: readonly SlugRecurso[];
  acciones?: readonly AccionPermiso[];
  efecto: 'denegar' | 'garantizar';
  motivo: string;
};

const TODOS: readonly Perfil[] = [...PERFILES_DE_LA_MATRIZ, 'CONTACTO'];

const RECURSOS_DE_NEGOCIO_PARA_SIS = (
  Object.keys(MATRIZ_BASE) as SlugRecurso[]
).filter(
  (r) =>
    ![
      'cuentas-usuario',
      'auditoria',
      'configuracion',
      'presupuesto-cliente',
    ].includes(r),
);

export const BLOQUEOS: readonly Bloqueo[] = [
  {
    perfiles: ['CLIENTE', 'CONTACTO'],
    recursos: [
      'presupuesto-costos',
      'catalogo-trabajos-plantillas',
      'tareas',
      'incidencias-internas',
      'pagos-contratistas',
      'chat-cliente-contratista',
    ],
    efecto: 'denegar',
    motivo:
      'El cliente nunca ve costos, márgenes, tareas ni incidencias internas, ni escribe a contratistas',
  },
  {
    perfiles: ['CONTRATISTA'],
    recursos: ['chat-cliente-contratista'],
    efecto: 'denegar',
    motivo: 'El contratista nunca escribe al cliente',
  },
  {
    perfiles: ['DISENADOR'],
    recursos: [
      'presupuesto-costos',
      'presupuesto-cliente',
      'presupuesto-sin-precios',
    ],
    efecto: 'denegar',
    motivo: 'El diseñador nunca ve el presupuesto',
  },
  {
    perfiles: ['ADMINISTRACION'],
    recursos: ['diseno', 'evidencias'],
    efecto: 'denegar',
    motivo: 'Administración nunca ve el diseño ni las fotos de obra',
  },
  {
    perfiles: ['SISTEMA'],
    recursos: RECURSOS_DE_NEGOCIO_PARA_SIS,
    efecto: 'denegar',
    motivo: 'Sis no ve montos, chats, fotos, documentos ni datos de clientes',
  },
  {
    perfiles: ['SISTEMA'],
    recursos: ['presupuesto-cliente'],
    acciones: ['EDITAR', 'APROBAR'],
    efecto: 'denegar',
    motivo: 'Sis solo ve el total del presupuesto de obras iniciadas',
  },
  {
    // Spec 003, T040: los endpoints que editan presupuestos y el catálogo
    // devuelven la vista completa; abrirlos a otro perfil filtraría costos.
    perfiles: TODOS.filter((p) => p !== 'ARQUITECTA'),
    recursos: ['presupuesto-costos', 'catalogo-trabajos-plantillas'],
    efecto: 'denegar',
    motivo:
      'Solo la Arquitecta ve costos, márgenes y el catálogo (Constitución II)',
  },
  {
    // Spec 003, T049: guardar y confirmar el plan devuelven la vista con
    // costos y margen, y confirmarlo es una aprobación de la Arquitecta.
    perfiles: TODOS.filter((p) => p !== 'ARQUITECTA'),
    recursos: ['plan-cuotas'],
    acciones: ['EDITAR'],
    efecto: 'denegar',
    motivo:
      'Solo la Arquitecta arma y confirma el plan de cuotas (Constitución II y III)',
  },
  {
    perfiles: TODOS,
    recursos: ['auditoria'],
    acciones: ['EDITAR', 'APROBAR'],
    efecto: 'denegar',
    motivo: 'La auditoría no se edita ni se borra (CA-10.3)',
  },
  {
    perfiles: TODOS.filter((p) => p !== 'SISTEMA'),
    recursos: ['cuentas-usuario'],
    acciones: ['EDITAR', 'APROBAR'],
    efecto: 'denegar',
    motivo:
      'Solo Sis da altas, bajas y bloqueos y pide el modo soporte (regla 1, CA-11.1)',
  },
  {
    perfiles: ['SISTEMA'],
    recursos: ['cuentas-usuario', 'configuracion'],
    acciones: ['LEER', 'EDITAR'],
    efecto: 'garantizar',
    motivo: 'Sis no puede quitarse la gestión de cuentas ni de configuración',
  },
];

export function NIVELES_POR_PERFIL(
  recurso: Recurso,
): Record<PerfilDeLaMatriz, Nivel> {
  return Object.fromEntries(
    PERFILES_DE_LA_MATRIZ.map((p, i) => [p, recurso.niveles[i]]),
  ) as Record<PerfilDeLaMatriz, Nivel>;
}

function accionesDe(
  nivel: Nivel,
  extras: readonly AccionPermiso[] = [],
): AccionPermiso[] {
  const base: Record<Nivel, AccionPermiso[]> = {
    E: ['LEER', 'EDITAR'],
    A: ['LEER', 'APROBAR'],
    L: ['LEER'],
    P: ['LEER'],
    '—': [],
  };
  return nivel === 'P' ? [...base.P, ...extras] : base[nivel];
}

export type FilaPermiso = {
  perfil: Perfil;
  recurso: SlugRecurso;
  accion: AccionPermiso;
  permitido: boolean;
  editable: boolean;
};

/** Todas las filas de la matriz de base, con las restricciones duras aplicadas. */
export function filasDePermisos(): FilaPermiso[] {
  const filas: FilaPermiso[] = [];
  for (const [slug, recurso] of Object.entries(MATRIZ_BASE) as [
    SlugRecurso,
    Recurso,
  ][]) {
    const niveles = NIVELES_POR_PERFIL(recurso);
    for (const perfil of TODOS) {
      const comoPerfil: PerfilDeLaMatriz =
        perfil === 'CONTACTO' ? 'CLIENTE' : perfil;
      const permitidas = accionesDe(
        niveles[comoPerfil],
        recurso.parcial?.[comoPerfil],
      );
      for (const accion of ACCIONES) {
        const fila: FilaPermiso = {
          perfil,
          recurso: slug,
          accion,
          permitido: permitidas.includes(accion),
          editable: true,
        };
        for (const b of BLOQUEOS) {
          if (
            b.perfiles.includes(perfil) &&
            b.recursos.includes(slug) &&
            (!b.acciones || b.acciones.includes(accion))
          ) {
            fila.permitido = b.efecto === 'garantizar';
            fila.editable = false;
          }
        }
        filas.push(fila);
      }
    }
  }
  return filas;
}
