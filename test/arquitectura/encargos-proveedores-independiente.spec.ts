// Spec 014 (N-067, plan §4 y §10): proveedores es un módulo independiente que
// usan presupuestos y encargos por el puerto PROVEEDORES; ningún archivo de
// `src/modules/proveedores` importa de encargos ni de presupuestos. Encargos
// usa proveedores y cobros solo por sus puertos (`puertos/`) y su dominio
// puro (`dominio/`), y no lee las tablas de cuotas ni de pagos de la 004.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const raiz = resolve(import.meta.dirname, '../..');
const PROVEEDORES = join(raiz, 'src/modules/proveedores');
const ENCARGOS = join(raiz, 'src/modules/encargos');

function archivos(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) return archivos(ruta);
    return e.name.endsWith('.ts') ? [ruta] : [];
  });
}

/** Especificadores de `import … from '…'`, `export … from '…'` e `import('…')`. */
function importaciones(codigo: string): string[] {
  const re =
    /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
  return [...codigo.matchAll(re)].map((m) => m[1] ?? m[2]);
}

/** Lo que importa de proveedores o cobros fuera de `puertos/` y `dominio/`. */
const ajenas = (codigo: string) =>
  importaciones(codigo).filter(
    (i) =>
      /(^|\/)(proveedores|cobros)\//.test(i) &&
      !/(^|\/)(proveedores|cobros)\/(puertos|dominio)\//.test(i),
  );

describe('N-067: proveedores no conoce encargos ni presupuestos', () => {
  it('detecta una importación prohibida (control del propio test)', () => {
    const prohibidas = importaciones(
      "import { a } from '../encargos/eventos.js';\nimport { b } from '../../presupuestos/carga.js';\nimport { c } from './dominio/cuit.js';",
    ).filter((i) => /(^|\/)(encargos|presupuestos)(\/|$)/.test(i));
    expect(prohibidas).toEqual([
      '../encargos/eventos.js',
      '../../presupuestos/carga.js',
    ]);
  });

  it('ningún archivo de proveedores importa de encargos ni de presupuestos', () => {
    const todos = archivos(PROVEEDORES);
    expect(todos.length).toBeGreaterThanOrEqual(8);
    const hallazgos = todos.flatMap((a) =>
      importaciones(readFileSync(a, 'utf8'))
        .filter((i) => /(^|\/)(encargos|presupuestos)(\/|$)/.test(i))
        .map((i) => `${relative(raiz, a)}: ${i}`),
    );
    expect(hallazgos).toEqual([]);
  });
});

describe('N-067: encargos usa proveedores y cobros solo por sus puertos', () => {
  it('detecta una importación fuera del puerto (control del propio test)', () => {
    expect(
      ajenas(
        "import { a } from '../proveedores/puertos/proveedores.js';\nimport { b } from '../../cobros/puertos/cuotas-presupuesto.js';\nimport { c } from '../cobros/eventos.js';\nimport { d } from '../../proveedores/proveedores.service.js';\nimport { e } from '../proveedores/dominio/cuit.js';",
      ),
    ).toEqual([
      '../cobros/eventos.js',
      '../../proveedores/proveedores.service.js',
    ]);
  });

  it('desde encargos solo se importa proveedores y cobros /puertos y /dominio', () => {
    const todos = archivos(ENCARGOS);
    expect(todos.length).toBeGreaterThanOrEqual(15);
    const hallazgos = todos.flatMap((a) =>
      ajenas(readFileSync(a, 'utf8')).map((i) => `${relative(raiz, a)}: ${i}`),
    );
    expect(hallazgos).toEqual([]);
  });

  it('cronograma y google-calendar conocen de encargos solo sus eventos y su módulo de puertos (T010)', () => {
    const permitidas =
      /(^|\/)encargos\/(eventos|puertos\/encargos-puertos\.module)\.js$/;
    const hallazgos = [
      ...archivos(join(raiz, 'src/modules/cronograma')),
      ...archivos(join(raiz, 'src/modules/google-calendar')),
    ].flatMap((a) =>
      importaciones(readFileSync(a, 'utf8'))
        .filter((i) => /(^|\/)encargos\//.test(i) && !permitidas.test(i))
        .map((i) => `${relative(raiz, a)}: ${i}`),
    );
    expect(hallazgos).toEqual([]);
  });

  it('encargos no lee las tablas de cuotas, pagos ni proveedores con Prisma', () => {
    const tablas =
      /\.(cuota|pago|comprobante|recibo|proveedor)\.(find|count|create|update|delete|upsert|aggregate|groupBy)/;
    const hallazgos = archivos(ENCARGOS).flatMap((a) =>
      readFileSync(a, 'utf8')
        .split('\n')
        .filter((l) => tablas.test(l))
        .map((l) => `${relative(raiz, a)}: ${l.trim()}`),
    );
    expect(hallazgos).toEqual([]);
  });
});
