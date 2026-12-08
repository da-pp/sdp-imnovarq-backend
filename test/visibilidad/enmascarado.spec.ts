// T048 · CA-1.5: Sis ve enmascarados el email y el teléfono de clientes y contactos.
import {
  enmascararEmail,
  enmascararTelefono,
} from '../../src/common/privacidad/enmascarar.js';

describe('enmascararEmail', () => {
  it.each([
    ['juana.perez@gmail.com', 'j***@gmail.com'],
    ['a@b.com', 'a***@b.com'],
    ['JUANA@Empresa.com.ar', 'J***@Empresa.com.ar'],
  ])('%s → %s', (email, esperado) => {
    expect(enmascararEmail(email)).toBe(esperado);
  });

  it('sin arroba no deja nada a la vista', () => {
    expect(enmascararEmail('raro')).toBe('***');
  });
});

describe('enmascararTelefono', () => {
  it.each([
    ['+54 9 11 5555-4521', '***4521'],
    ['1155554521', '***4521'],
    ['123', '***'],
  ])('%s → %s', (tel, esperado) => {
    expect(enmascararTelefono(tel)).toBe(esperado);
  });

  it('sin teléfono queda null', () => {
    expect(enmascararTelefono(null)).toBeNull();
  });
});
