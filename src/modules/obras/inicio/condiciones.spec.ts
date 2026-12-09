import { evaluarCondiciones } from './condiciones.js';

const todas = {
  senaValidada: true,
  cronogramaArmado: true,
  tareasAsignadas: true,
  disenoAprobado: true,
};

describe('condiciones de inicio (CA-5.1, CA-5.2)', () => {
  it('con todo cumplido se puede iniciar', () => {
    const r = evaluarCondiciones('o1', true, todas);
    expect(r.puedeIniciar).toBe(true);
    expect(r.condiciones.map((c) => c.codigo)).toEqual([
      'SENA_VALIDADA',
      'CRONOGRAMA_ARMADO',
      'TAREAS_ASIGNADAS',
      'DISENO_APROBADO',
    ]);
  });

  it.each([
    ['senaValidada', 'SENA_VALIDADA', '/obras/o1/pagos'],
    ['cronogramaArmado', 'CRONOGRAMA_ARMADO', '/obras/o1/cronograma'],
    ['tareasAsignadas', 'TAREAS_ASIGNADAS', '/obras/o1/tareas'],
    ['disenoAprobado', 'DISENO_APROBADO', '/obras/o1/diseno'],
  ] as const)(
    'sin %s no se inicia y la condición lleva a donde se resuelve',
    (clave, codigo, enlace) => {
      const r = evaluarCondiciones('o1', true, { ...todas, [clave]: false });
      expect(r.puedeIniciar).toBe(false);
      expect(r.condiciones.find((c) => c.codigo === codigo)).toEqual({
        codigo,
        descripcion: expect.any(String),
        cumplida: false,
        enlace,
      });
    },
  );

  it('una obra sin diseño no exige diseño aprobado (CA-3.1)', () => {
    const r = evaluarCondiciones('o1', false, {
      ...todas,
      disenoAprobado: false,
    });
    expect(r.puedeIniciar).toBe(true);
    expect(r.condiciones.map((c) => c.codigo)).not.toContain('DISENO_APROBADO');
  });
});
