// Spec 008 CA-6.3 y H1: el diseño de la obra se cierra cuando todos sus
// ambientes (los del checklist y los que tienen fila) están aprobados o
// excluidos, y al menos uno está aprobado. Puro.
import type { EstadoAmbienteDiseno } from '../../../generated/prisma/enums.js';

export type EstadoDelDiseno = {
  cerrable: boolean;
  /** Ambientes que faltan aprobar, en el orden del checklist. */
  pendientes: string[];
};

export function estadoDelDiseno(
  ambientesChecklist: readonly string[],
  filas: readonly { nombre: string; estado: EstadoAmbienteDiseno }[],
): EstadoDelDiseno {
  const estado = new Map(filas.map((f) => [f.nombre, f.estado]));
  const todos = [
    ...new Set([...ambientesChecklist, ...filas.map((f) => f.nombre)]),
  ];
  const pendientes = todos.filter(
    (a) => !['APROBADO', 'EXCLUIDO'].includes(estado.get(a) ?? 'ABIERTO'),
  );
  const hayAprobado = filas.some((f) => f.estado === 'APROBADO');
  return { cerrable: pendientes.length === 0 && hayAprobado, pendientes };
}
