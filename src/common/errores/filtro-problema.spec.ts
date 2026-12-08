import { paraElLog } from './filtro-problema.js';

describe('paraElLog (T037: logs sin datos personales)', () => {
  it('de un error de Prisma registra código, modelo y campos, no los argumentos', () => {
    const error = Object.assign(
      new Error(
        'Invalid `prisma.usuario.create()` invocation:\n{ data: { email: "ana@ejemplo.com", passwordHash: "$argon2id$..." } }',
      ),
      {
        name: 'PrismaClientKnownRequestError',
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: { modelName: 'Usuario', target: ['email'] },
      },
    );

    const texto = paraElLog(error);
    expect(texto).toContain('P2002');
    expect(texto).toContain('Usuario');
    expect(texto).not.toContain('ana@ejemplo.com');
    expect(texto).not.toContain('argon2id');
  });

  it('de otros errores registra la pila', () => {
    const error = new Error('falló algo');
    expect(paraElLog(error)).toContain('falló algo');
  });

  it('tolera valores que no son Error', () => {
    expect(paraElLog('texto')).toBe('Error no identificado');
  });
});
