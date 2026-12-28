// T048 · CA-1.5: Sis ve enmascarados el email y el teléfono de clientes y contactos.
import {
  enmascararCbu,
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

// T002 · regla 5 (010): en la auditoría el CBU y el alias quedan con los últimos 4 caracteres.
describe('enmascararCbu', () => {
  it.each([
    ['2850590940090418135201', '****5201'],
    ['casa.pino', '****pino'],
    ['abcd', '****'],
    ['ab', '****'],
  ])('%s → %s', (valor, esperado) => {
    expect(enmascararCbu(valor)).toBe(esperado);
  });

  it('sin valor queda null', () => {
    expect(enmascararCbu(null)).toBeNull();
  });
});
