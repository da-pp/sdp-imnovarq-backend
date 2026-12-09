import { OutboxNoHandlerError } from '@nestjs/outbox';
import { esFallaDeConsumidor } from './descartes.js';

describe('esFallaDeConsumidor (N-009)', () => {
  it('un tópico sin consumidor no es una falla: no se avisa', () => {
    expect(esFallaDeConsumidor(new OutboxNoHandlerError('obra.creada'))).toBe(
      false,
    );
  });

  it('un error del consumidor sí', () => {
    expect(esFallaDeConsumidor(new Error('base caída'))).toBe(true);
    expect(esFallaDeConsumidor('texto')).toBe(true);
  });
});
