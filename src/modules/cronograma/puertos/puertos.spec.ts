// T002 (spec 006): las implementaciones nulas no restringen nada.
import {
  DisponibilidadContratistaNulo,
  EjecucionTareasNulo,
  EntregasTareaNulo,
} from './puertos.js';

describe('Puertos del cronograma con implementación nula', () => {
  it('sin entregas no hay restricción de materiales', async () => {
    const e = new EntregasTareaNulo();
    expect((await e.fechaEntrega(['t1'])).size).toBe(0);
    expect(await e.entregasEntre('2026-12-07', '2026-12-13')).toEqual([]);
  });

  it('todo contratista está disponible', async () => {
    expect(
      await new DisponibilidadContratistaNulo().disponible('u', '2026-12-10'),
    ).toBe(true);
  });

  it('sin ejecución: sin estados, fechas reales ni avance, y nadie aceptó', async () => {
    const x = new EjecucionTareasNulo();
    expect((await x.estados(['t1'])).size).toBe(0);
    expect((await x.fechasReales(['t1'])).size).toBe(0);
    expect(await x.avance(['t1'])).toBeNull();
    expect((await x.aceptadas(['t1'])).size).toBe(0);
  });
});
