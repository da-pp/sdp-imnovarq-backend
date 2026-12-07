import { describe, expect, it, vi } from 'vitest';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { AuthService } from './auth.service.js';

// T058 · CA-2.2: un email repetido en el alta (también en carrera) es
// CUENTA_EXISTENTE, nunca un 500. El e2e no siempre llega a esta rama.
describe('AuthService.crearCliente', () => {
  const contexto = { ip: null, userAgent: null };
  const servicio = (falla: unknown) => {
    const prisma = { $transaction: vi.fn(async () => Promise.reject(falla)) };
    const config = { get: vi.fn(() => 'x'.repeat(32)) };
    const nulo = undefined as never;
    return new AuthService(
      prisma as never,
      nulo,
      nulo,
      nulo,
      nulo,
      nulo,
      nulo,
      nulo,
      nulo,
      nulo,
      config as never,
    );
  };
  const datos = { email: 'a@x.com', nombre: 'A', apellido: 'B' };

  it('P2002 (email único) → CUENTA_EXISTENTE', async () => {
    const error = await servicio({ code: 'P2002' })
      .crearCliente(datos, 'GOOGLE', contexto)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorNegocio);
    expect((error as ErrorNegocio).codigo).toBe('CUENTA_EXISTENTE');
  });

  it('otro error se propaga tal cual', async () => {
    const falla = new Error('base caída');
    await expect(
      servicio(falla).crearCliente(datos, 'PASSWORD', contexto),
    ).rejects.toBe(falla);
  });
});
