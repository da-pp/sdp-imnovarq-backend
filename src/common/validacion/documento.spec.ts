// T046 · CA-2.3: DNI o CUIT del cliente.
import { cuitValido, datosFiscales, soloDigitos } from './documento.js';

describe('cuitValido', () => {
  it.each(['20123456786', '27000000006', '30711111111'])('acepta %s', (c) => {
    expect(cuitValido(c)).toBe(true);
  });

  it.each([
    '20123456789', // dígito verificador incorrecto
    '2012345678', // 10 dígitos
    '201234567860',
    'aa123456786',
  ])('rechaza %s', (c) => {
    expect(cuitValido(c)).toBe(false);
  });
});

describe('soloDigitos', () => {
  it('quita puntos, guiones y espacios', () => {
    expect(soloDigitos('20-12.345.678 6')).toBe('20123456786');
  });
});

describe('datosFiscales', () => {
  const ok = (v: unknown) => datosFiscales.safeParse(v);

  it('normaliza el DNI a dígitos', () => {
    expect(ok({ tipoDocumento: 'DNI', numero: '12.345.678' }).data).toEqual({
      tipoDocumento: 'DNI',
      numero: '12345678',
    });
  });

  it('acepta un DNI de 7 dígitos', () => {
    expect(ok({ tipoDocumento: 'DNI', numero: '1234567' }).success).toBe(true);
  });

  it.each(['123456', '123456789', '12a45678'])(
    'rechaza el DNI %s',
    (numero) => {
      const r = ok({ tipoDocumento: 'DNI', numero });
      expect(r.success).toBe(false);
      expect(r.error?.issues[0]?.path).toEqual(['numero']);
    },
  );

  it('valida el dígito verificador del CUIT', () => {
    expect(ok({ tipoDocumento: 'CUIT', numero: '20-12345678-6' }).success).toBe(
      true,
    );
    expect(ok({ tipoDocumento: 'CUIT', numero: '20-12345678-9' }).success).toBe(
      false,
    );
  });

  it('número y tipo van juntos', () => {
    expect(ok({ numero: '12345678' }).success).toBe(false);
    expect(ok({ tipoDocumento: 'DNI' }).success).toBe(false);
  });

  it('todo el bloque es opcional campo por campo', () => {
    expect(ok({}).success).toBe(true);
    expect(ok({ condicionIva: 'MONOTRIBUTO' }).success).toBe(true);
  });

  it('rechaza condiciones de IVA y campos desconocidos', () => {
    expect(ok({ condicionIva: 'OTRA' }).success).toBe(false);
    expect(ok({ cuit: '20123456786' }).success).toBe(false);
  });
});
