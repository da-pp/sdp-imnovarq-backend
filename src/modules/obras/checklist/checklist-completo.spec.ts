import type { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ChecklistCompleto } from './checklist.service.js';

describe('ChecklistCompleto (005 CA-4.4, 008 CA-2.2)', () => {
  const conPendientes = (items: { id: string; concepto: string }[]) => {
    const findMany = vi.fn().mockResolvedValue(items);
    const prisma = { itemChecklist: { findMany } } as unknown as PrismaService;
    return { c: new ChecklistCompleto(prisma), findMany };
  };

  it('lista los ítems pendientes del ambiente', async () => {
    const { c, findMany } = conPendientes([
      { id: 'i-1', concepto: 'Mesada' },
      { id: 'i-2', concepto: 'Grifería' },
    ]);
    expect(await c.pendientes('o-1', 'Cocina')).toEqual([
      { itemId: 'i-1', concepto: 'Mesada' },
      { itemId: 'i-2', concepto: 'Grifería' },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { obraId: 'o-1', ambiente: 'Cocina', estado: 'PENDIENTE' },
      }),
    );
    expect(await c.completo('o-1', 'Cocina')).toBe(false);
  });

  it('sin pendientes, el ambiente está completo', async () => {
    expect(await conPendientes([]).c.completo('o-1', 'Baño')).toBe(true);
  });
});
