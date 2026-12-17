// Spec 007, T002: los puertos nulos no restringen nada hasta que existan 009, 010 y 015.
import {
  HabilitacionContratistaNula,
  IncidenciasTareaNulas,
  MaterialesTareaNulo,
  type HabilitacionContratistaPort,
  type IncidenciasTareaPort,
  type MaterialesTareaPort,
} from './puertos.js';

describe('Puertos nulos de la 007', () => {
  it('habilitación (010): habilita a todos, sin verificar, y sin gremios', async () => {
    const p: HabilitacionContratistaPort = new HabilitacionContratistaNula();
    await expect(p.habilitado('u', '2027-01-04')).resolves.toEqual({
      ok: true,
      verificado: false,
    });
    await expect(p.delGremio('r')).resolves.toBeNull();
  });

  it('materiales (009): siempre entregados (CA-4.1)', async () => {
    const p: MaterialesTareaPort = new MaterialesTareaNulo();
    await expect(p.entregados('t')).resolves.toBe(true);
  });

  it('incidencias (015): ningún bloqueo abierto', async () => {
    const p: IncidenciasTareaPort = new IncidenciasTareaNulas();
    await expect(p.bloqueoAbierto('t')).resolves.toBeNull();
  });
});
