// T004 (spec 004): máquina de estados de la cuota (plan §4, estados.md).
import { puede, siguiente, TRANSICIONES } from './estados.js';

describe('Estados de la cuota', () => {
  it('Programada → Habilitada por su disparador (RF-6)', () => {
    expect(siguiente('PROGRAMADA', 'habilitar')).toBe('HABILITADA');
  });

  it('con un comprobante subido pasa a En validación, también vencida (RF-1)', () => {
    expect(siguiente('HABILITADA', 'subirComprobante')).toBe('EN_VALIDACION');
    expect(siguiente('VENCIDA', 'subirComprobante')).toBe('EN_VALIDACION');
    // Otro comprobante de la misma cuota (varias transferencias, CA-1.2).
    expect(siguiente('EN_VALIDACION', 'subirComprobante')).toBe(
      'EN_VALIDACION',
    );
  });

  it('validada por su total queda Pagada (RF-2)', () => {
    expect(siguiente('EN_VALIDACION', 'validar')).toBe('PAGADA');
  });

  it('rechazados sus comprobantes vuelve a Habilitada (CA-2.3)', () => {
    expect(siguiente('EN_VALIDACION', 'rechazarTodo')).toBe('HABILITADA');
  });

  it('un pago manual la paga desde Habilitada, Vencida o En validación (RF-4)', () => {
    for (const desde of ['HABILITADA', 'VENCIDA', 'EN_VALIDACION'] as const)
      expect(siguiente(desde, 'registrarPago')).toBe('PAGADA');
  });

  it('vence solo si está Habilitada: no mientras se valida (RF-8)', () => {
    expect(siguiente('HABILITADA', 'vencer')).toBe('VENCIDA');
    expect(puede('EN_VALIDACION', 'vencer')).toBe(false);
    expect(puede('PROGRAMADA', 'vencer')).toBe(false);
  });

  it('una cuota Pagada no cambia más', () => {
    for (const accion of Object.keys(
      TRANSICIONES,
    ) as (keyof typeof TRANSICIONES)[])
      expect(puede('PAGADA', accion)).toBe(false);
  });

  it('una programada no recibe comprobantes ni pagos (CUOTA_NO_HABILITADA)', () => {
    expect(puede('PROGRAMADA', 'subirComprobante')).toBe(false);
    expect(puede('PROGRAMADA', 'registrarPago')).toBe(false);
    expect(() => siguiente('PROGRAMADA', 'subirComprobante')).toThrow(
      expect.objectContaining({ codigo: 'CUOTA_NO_HABILITADA' }),
    );
  });

  it('el plan en curso edita solo las no pagadas ni en validación (RF-7)', () => {
    for (const desde of ['PROGRAMADA', 'HABILITADA', 'VENCIDA'] as const)
      expect(puede(desde, 'editar')).toBe(true);
    expect(puede('EN_VALIDACION', 'editar')).toBe(false);
    expect(puede('PAGADA', 'editar')).toBe(false);
  });

  it('al cancelar la obra se anula lo no pagado ni en validación, y no cambia más (N-017)', () => {
    for (const desde of ['PROGRAMADA', 'HABILITADA', 'VENCIDA'] as const)
      expect(siguiente(desde, 'anular')).toBe('ANULADA');
    expect(puede('EN_VALIDACION', 'anular')).toBe(false);
    expect(puede('PAGADA', 'anular')).toBe(false);
    for (const accion of Object.keys(
      TRANSICIONES,
    ) as (keyof typeof TRANSICIONES)[])
      expect(puede('ANULADA', accion)).toBe(false);
  });
});
