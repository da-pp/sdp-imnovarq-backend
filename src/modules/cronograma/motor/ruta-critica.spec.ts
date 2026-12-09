// T007 (spec 006, CA-6.3): la ruta crítica es la cadena que determina el fin.
import type { Calendario } from './calendario.js';
import { programar, type TareaEntrada } from './programar.js';
import { rutaCritica } from './ruta-critica.js';

const libre: Calendario = {
  feriados: new Set(),
  permitidas: null,
  ruido: null,
};
const t = (
  id: string,
  horas: number,
  extra: Partial<TareaEntrada> = {},
): TareaEntrada => ({
  id,
  horas,
  modalidad: 'DIA_COMPLETO',
  ruidosa: false,
  ...extra,
});

describe('Ruta crítica (CA-6.3)', () => {
  it('sigue la cadena más larga y deja afuera la tarea con holgura', () => {
    // a(16h) → c(8h); b(8h) → c. a es la que determina el inicio de c.
    const r = programar({
      ancla: '2026-12-14',
      calendario: libre,
      tareas: [t('a', 16), t('b', 8), t('c', 8), t('d', 4)],
      dependencias: [
        { predecesoraId: 'a', sucesoraId: 'c' },
        { predecesoraId: 'b', sucesoraId: 'c' },
      ],
    });
    expect(rutaCritica(r.tareas).sort()).toEqual(['a', 'c']);
    expect(r.rutaCritica.sort()).toEqual(['a', 'c']);
  });

  it('una restricción manual corta la ruta: la predecesora queda con holgura', () => {
    const r = programar({
      ancla: '2026-12-14',
      calendario: libre,
      tareas: [t('a', 8), t('b', 8, { noAntesDe: '2026-12-21' })],
      dependencias: [{ predecesoraId: 'a', sucesoraId: 'b' }],
    });
    expect(rutaCritica(r.tareas)).toEqual(['b']);
  });

  it('sin tareas con fechas no hay ruta', () => {
    expect(rutaCritica([])).toEqual([]);
  });
});
