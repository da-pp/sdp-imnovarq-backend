// Spec 007, T002: el puerto nulo de materiales no restringe nada. La
// habilitación real (010) se prueba en legajos-habilitacion.e2e-spec y el
// bloqueo por incidencia (015) en incidencias-bloqueo.e2e-spec.
import { MaterialesTareaNulo, type MaterialesTareaPort } from './puertos.js';

describe('Puertos nulos de la 007', () => {
  it('materiales (009): siempre entregados (CA-4.1)', async () => {
    const p: MaterialesTareaPort = new MaterialesTareaNulo();
    await expect(p.entregados('t')).resolves.toBe(true);
  });
});
