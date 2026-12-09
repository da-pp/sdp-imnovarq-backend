import type { ConfigService } from '@nestjs/config';
import {
  ComprometidoNulo,
  CronogramaArmadoNulo,
  DisenoCerradoNulo,
  TareasAsignadasNulo,
} from './puertos.js';

const config = (simular: boolean) =>
  ({ get: () => simular }) as unknown as ConfigService;

describe('puertos por defecto de obras (T002)', () => {
  it('sin simular, ninguna condición de inicio se cumple (seguro)', async () => {
    const c = config(false);
    expect(await new CronogramaArmadoNulo(c).armado()).toBe(false);
    expect(await new DisenoCerradoNulo(c).aprobado()).toBe(false);
    expect(await new TareasAsignadasNulo(c).todasAsignadasYAceptadas()).toBe(
      false,
    );
  });

  it('con OBRAS_SIMULAR_CONDICIONES se dan por cumplidas', async () => {
    const c = config(true);
    expect(await new CronogramaArmadoNulo(c).armado()).toBe(true);
    expect(await new DisenoCerradoNulo(c).aprobado()).toBe(true);
    expect(await new TareasAsignadasNulo(c).todasAsignadasYAceptadas()).toBe(
      true,
    );
  });

  it('sin tareas ni compras, los montos y el equipo están vacíos', async () => {
    const t = new TareasAsignadasNulo(config(true));
    expect(await t.cancelarAbiertas()).toBe(0);
    expect(await t.contratistas()).toEqual([]);
    expect(await new ComprometidoNulo().montos()).toEqual({
      ejecutado: '0.00',
      comprometido: '0.00',
      gastos: '0.00',
    });
  });
});
