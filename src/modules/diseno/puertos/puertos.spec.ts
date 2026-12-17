import { ChatDisenoNulo } from './puertos.js';

describe('puerto nulo del chat (008, hasta la 016)', () => {
  it('cerrar y reabrir no hacen nada ni fallan', async () => {
    const c = new ChatDisenoNulo();
    await expect(c.alCerrar()).resolves.toBeUndefined();
    await expect(c.alReabrir()).resolves.toBeUndefined();
  });
});
