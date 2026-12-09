import type { Prisma } from '../../generated/prisma/client.js';
import { CambiosDeEstado } from './cambios.js';

function txFalso(count: number) {
  const updateMany = vi.fn().mockResolvedValue({ count });
  const create = vi.fn().mockResolvedValue({});
  const tx = {
    obra: { updateMany },
    cambioEstadoObra: { create },
  } as unknown as Prisma.TransactionClient;
  return { tx, updateMany, create };
}

const obra = { id: 'o1', estado: 'EN_CURSO' as const, version: 3 };

describe('CambiosDeEstado (T012)', () => {
  it('cambia el estado condicionado a la version y registra quién, motivo y visibilidad', async () => {
    const { tx, updateMany, create } = txFalso(1);
    const a = await new CambiosDeEstado().transicionar(tx, obra, 'suspender', {
      usuarioId: 'u1',
      motivo: '  Lluvias  ',
      visibleCliente: true,
    });
    expect(a).toBe('SUSPENDIDA');
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', estado: 'EN_CURSO', version: 3 },
      data: { estado: 'SUSPENDIDA', version: { increment: 1 } },
    });
    expect(create).toHaveBeenCalledWith({
      data: {
        obraId: 'o1',
        de: 'EN_CURSO',
        a: 'SUSPENDIDA',
        motivo: 'Lluvias',
        visibleCliente: true,
        usuarioId: 'u1',
      },
    });
  });

  it('sin motivo, suspender no avanza', async () => {
    const { tx, updateMany } = txFalso(1);
    await expect(
      new CambiosDeEstado().transicionar(tx, obra, 'suspender', {
        usuarioId: 'u1',
        motivo: ' ',
      }),
    ).rejects.toMatchObject({ codigo: 'VALIDACION' });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('si otro cambio ganó, OBRA_MODIFICADA y no se registra', async () => {
    const { tx, create } = txFalso(0);
    await expect(
      new CambiosDeEstado().transicionar(tx, obra, 'cancelar', {
        usuarioId: 'u1',
        motivo: 'x',
      }),
    ).rejects.toMatchObject({ codigo: 'OBRA_MODIFICADA' });
    expect(create).not.toHaveBeenCalled();
  });

  it('una transición que no existe no toca la base', async () => {
    const { tx, updateMany } = txFalso(1);
    await expect(
      new CambiosDeEstado().transicionar(tx, obra, 'iniciar', {
        usuarioId: 'u1',
      }),
    ).rejects.toMatchObject({ codigo: 'TRANSICION_INVALIDA' });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
