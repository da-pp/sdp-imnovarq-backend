export type CodigoCondicion =
  | 'SENA_VALIDADA'
  | 'CRONOGRAMA_ARMADO'
  | 'TAREAS_ASIGNADAS'
  | 'DISENO_APROBADO';

export type Condicion = {
  codigo: CodigoCondicion;
  descripcion: string;
  cumplida: boolean;
  /** CA-5.2: la pantalla de la web donde se resuelve. */
  enlace: string;
};

type Estados = {
  senaValidada: boolean;
  cronogramaArmado: boolean;
  tareasAsignadas: boolean;
  disenoAprobado: boolean;
};

/**
 * CA-5.1: las condiciones para iniciar, en orden; el diseño solo si la obra
 * tiene diseño (CA-3.1). Puro: los estados los resuelven los puertos.
 */
export function evaluarCondiciones(
  obraId: string,
  tieneDiseno: boolean,
  e: Estados,
): { puedeIniciar: boolean; condiciones: Condicion[] } {
  const enlace = (pestana: string) => `/obras/${obraId}/${pestana}`;
  const condiciones: Condicion[] = [
    {
      codigo: 'SENA_VALIDADA',
      descripcion: 'Seña validada',
      cumplida: e.senaValidada,
      enlace: enlace('pagos'),
    },
    {
      codigo: 'CRONOGRAMA_ARMADO',
      descripcion: 'Cronograma armado',
      cumplida: e.cronogramaArmado,
      enlace: enlace('cronograma'),
    },
    {
      codigo: 'TAREAS_ASIGNADAS',
      descripcion: 'Todas las tareas asignadas y aceptadas',
      cumplida: e.tareasAsignadas,
      enlace: enlace('tareas'),
    },
  ];
  if (tieneDiseno)
    condiciones.push({
      codigo: 'DISENO_APROBADO',
      descripcion: 'Diseño aprobado por el cliente',
      cumplida: e.disenoAprobado,
      enlace: enlace('diseno'),
    });
  return {
    puedeIniciar: condiciones.every((c) => c.cumplida),
    condiciones,
  };
}
