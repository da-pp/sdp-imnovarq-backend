// T037 (spec 003, RF-9, D-015): los controladores de presupuestos, del
// catálogo y del link público nunca devuelven entidades de Prisma, ni
// enteras ni anidadas, ni un Decimal sin convertir: solo serializadores.
// La regla mira el tipo que devuelve cada handler con el compilador.
import { resolve } from 'node:path';
import { controladores, entidadesCrudas } from './serializadores.js';

const raiz = resolve(import.meta.dirname, '../..');
const FIXTURE = resolve(import.meta.dirname, 'fixtures/crudo.controller.ts');

describe('Regla de serializadores (D-015)', () => {
  it('detecta entidades crudas, anidadas y Decimal en el fixture', () => {
    const hallazgos = entidadesCrudas(raiz, [FIXTURE]).map((h) => h.metodo);
    expect(hallazgos.sort()).toEqual(['anidada', 'decimal', 'entidad']);
  });

  it('ningún controlador de presupuestos, catálogo o link público devuelve entidades', () => {
    const archivos = controladores(raiz, [
      'src/modules/presupuestos',
      'src/modules/catalogo',
      'src/modules/publico/presupuestos',
    ]);
    expect(archivos.length).toBeGreaterThanOrEqual(11);
    const resultado = entidadesCrudas(raiz, archivos);
    expect(resultado.revisados).toBeGreaterThanOrEqual(45);
    const hallazgos = resultado.map(
      (h) => `${h.archivo}#${h.metodo}: ${h.motivo}`,
    );
    expect(hallazgos).toEqual([]);
  });

  // T025 (spec 010, Const. II y V): legajos, credenciales y pagos a
  // contratistas tampoco devuelven entidades ni Decimal sin convertir.
  it('ningún controlador de legajos o pagos a contratistas devuelve entidades', () => {
    const archivos = controladores(raiz, [
      'src/modules/legajos',
      'src/modules/pagos-contratistas',
    ]);
    expect(archivos.length).toBeGreaterThanOrEqual(10);
    const resultado = entidadesCrudas(raiz, archivos);
    expect(resultado.revisados).toBeGreaterThanOrEqual(32);
    const hallazgos = resultado.map(
      (h) => `${h.archivo}#${h.metodo}: ${h.motivo}`,
    );
    expect(hallazgos).toEqual([]);
  });

  // T012 (spec 011, Const. II y V): la caja chica tampoco devuelve entidades
  // ni Decimal sin convertir (fondos, gastos y reintegros).
  it('ningún controlador de caja chica devuelve entidades', () => {
    const archivos = controladores(raiz, ['src/modules/caja-chica']);
    expect(archivos.length).toBeGreaterThanOrEqual(3);
    const resultado = entidadesCrudas(raiz, archivos);
    expect(resultado.revisados).toBeGreaterThanOrEqual(16);
    const hallazgos = resultado.map(
      (h) => `${h.archivo}#${h.metodo}: ${h.motivo}`,
    );
    expect(hallazgos).toEqual([]);
  });

  // Spec 012 (plan §6.7, Const. II y V): la cuenta del cliente tampoco
  // devuelve entidades ni Decimal sin convertir.
  it('ningún controlador de gastos del cliente devuelve entidades', () => {
    const archivos = controladores(raiz, ['src/modules/gastos-cliente']);
    expect(archivos.length).toBeGreaterThanOrEqual(4);
    const resultado = entidadesCrudas(raiz, archivos);
    expect(resultado.revisados).toBeGreaterThanOrEqual(17);
    const hallazgos = resultado.map(
      (h) => `${h.archivo}#${h.metodo}: ${h.motivo}`,
    );
    expect(hallazgos).toEqual([]);
  });

  // Spec 013 (plan §6.7, Const. II y V): el catálogo del estudio (productos,
  // ventas y pagos) tampoco devuelve entidades ni Decimal sin convertir.
  it('ningún controlador del catálogo del estudio devuelve entidades', () => {
    const archivos = controladores(raiz, ['src/modules/catalogo-estudio']);
    expect(archivos.length).toBeGreaterThanOrEqual(3);
    const resultado = entidadesCrudas(raiz, archivos);
    expect(resultado.revisados).toBeGreaterThanOrEqual(14);
    const hallazgos = resultado.map(
      (h) => `${h.archivo}#${h.metodo}: ${h.motivo}`,
    );
    expect(hallazgos).toEqual([]);
  });

  // Spec 013 (plan §6.7, Const. II y V): terminaciones (selecciones, visitas
  // y lista de compras) tampoco devuelve entidades ni Decimal sin convertir.
  it('ningún controlador de terminaciones devuelve entidades', () => {
    const archivos = controladores(raiz, ['src/modules/terminaciones']);
    expect(archivos.length).toBeGreaterThanOrEqual(3);
    const resultado = entidadesCrudas(raiz, archivos);
    expect(resultado.revisados).toBeGreaterThanOrEqual(15);
    const hallazgos = resultado.map(
      (h) => `${h.archivo}#${h.metodo}: ${h.motivo}`,
    );
    expect(hallazgos).toEqual([]);
  });

  // Spec 014 (plan §6.8, Const. II y V): proveedores tampoco devuelve
  // entidades ni Decimal sin convertir.
  it('ningún controlador de proveedores devuelve entidades', () => {
    const archivos = controladores(raiz, ['src/modules/proveedores']);
    expect(archivos.length).toBeGreaterThanOrEqual(1);
    const resultado = entidadesCrudas(raiz, archivos);
    expect(resultado.revisados).toBeGreaterThanOrEqual(4);
    const hallazgos = resultado.map(
      (h) => `${h.archivo}#${h.metodo}: ${h.motivo}`,
    );
    expect(hallazgos).toEqual([]);
  });

  // Spec 014 (plan §6.8, Const. II y V): encargos tampoco devuelve entidades
  // ni Decimal sin convertir.
  it('ningún controlador de encargos devuelve entidades', () => {
    const archivos = controladores(raiz, ['src/modules/encargos']);
    // T011: obra, encargo, documentos, planos por tarea y pagos al proveedor.
    expect(archivos.length).toBeGreaterThanOrEqual(5);
    const resultado = entidadesCrudas(raiz, archivos);
    expect(resultado.revisados).toBeGreaterThanOrEqual(3);
    const hallazgos = resultado.map(
      (h) => `${h.archivo}#${h.metodo}: ${h.motivo}`,
    );
    expect(hallazgos).toEqual([]);
  });

  // Spec 015 (plan §6.6, Const. II y V): incidencias y reclamos tampoco
  // devuelven entidades.
  it('ningún controlador de incidencias devuelve entidades', () => {
    const archivos = controladores(raiz, ['src/modules/incidencias']);
    // Obra, incidencias y reclamos del cliente.
    expect(archivos.length).toBeGreaterThanOrEqual(3);
    const resultado = entidadesCrudas(raiz, archivos);
    expect(resultado.revisados).toBeGreaterThanOrEqual(7);
    const hallazgos = resultado.map(
      (h) => `${h.archivo}#${h.metodo}: ${h.motivo}`,
    );
    expect(hallazgos).toEqual([]);
  });
}, 120_000);
