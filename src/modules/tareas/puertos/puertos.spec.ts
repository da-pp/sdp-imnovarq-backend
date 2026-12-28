// Spec 007, T002: los puertos nulos no restringen nada hasta que exista la 015.
// La habilitación real (010) se prueba en legajos-habilitacion.e2e-spec.
import {
  IncidenciasTareaNulas,
  MaterialesTareaNulo,
  type IncidenciasTareaPort,
  type MaterialesTareaPort,
} from './puertos.js';

describe('Puertos nulos de la 007', () => {
  it('materiales (009): siempre entregados (CA-4.1)', async () => {
    const p: MaterialesTareaPort = new MaterialesTareaNulo();
    await expect(p.entregados('t')).resolves.toBe(true);
  });

  it('incidencias (015): ningún bloqueo abierto', async () => {
    const p: IncidenciasTareaPort = new IncidenciasTareaNulas();
    await expect(p.bloqueoAbierto('t')).resolves.toBeNull();
  });
});
