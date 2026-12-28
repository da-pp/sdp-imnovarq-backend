// Spec 013 (regla 2, N-058, plan §7): el catálogo del estudio es un módulo
// independiente, preparado para e-commerce. La dependencia va en un solo
// sentido: terminaciones usa el catálogo por el puerto VENTAS_CATALOGO y
// ningún archivo de `src/modules/catalogo-estudio` importa de terminaciones.
// Del otro lado, terminaciones solo importa del catálogo su puerto
// (`puertos/`) y su dominio puro (`dominio/`), y no lee sus tablas (T019).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const raiz = resolve(import.meta.dirname, '../..');
const CATALOGO = join(raiz, 'src/modules/catalogo-estudio');
const TERMINACIONES = join(raiz, 'src/modules/terminaciones');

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

describe('Regla 2 de la spec 013: el catálogo del estudio no conoce terminaciones', () => {
  it('detecta una importación de terminaciones (control del propio test)', () => {
    expect(
      importaciones(
        "import { x } from '../terminaciones/eventos.js';\nexport { y } from './z.js';\nconst m = await import('../../terminaciones/a.js');",
      ),
    ).toEqual([
      '../terminaciones/eventos.js',
      './z.js',
      '../../terminaciones/a.js',
    ]);
  });

  it('ningún archivo de catalogo-estudio importa de terminaciones', () => {
    const todos = archivos(CATALOGO);
    expect(todos.length).toBeGreaterThanOrEqual(15);
    const hallazgos = todos.flatMap((a) =>
      importaciones(readFileSync(a, 'utf8'))
        .filter((i) => /(^|\/)terminaciones(\/|$)/.test(i))
        .map((i) => `${relative(raiz, a)}: ${i}`),
    );
    expect(hallazgos).toEqual([]);
  });
});

describe('Regla 2 de la spec 013: terminaciones usa el catálogo solo por su puerto', () => {
  /** Lo que importa de catalogo-estudio fuera de `puertos/` y `dominio/`. */
  const ajenas = (codigo: string) =>
    importaciones(codigo).filter(
      (i) =>
        /(^|\/)catalogo-estudio\//.test(i) &&
        !/(^|\/)catalogo-estudio\/(puertos|dominio)\//.test(i),
    );

  it('detecta una importación fuera del puerto (control del propio test)', () => {
    expect(
      ajenas(
        "import { a } from '../catalogo-estudio/puertos/ventas-catalogo.js';\nimport { b } from '../../catalogo-estudio/dominio/margen.js';\nimport { c } from '../../catalogo-estudio/archivos/registro.js';\nimport { d } from '../catalogo-estudio/vistas.js';",
      ),
    ).toEqual([
      '../../catalogo-estudio/archivos/registro.js',
      '../catalogo-estudio/vistas.js',
    ]);
  });

  it('desde terminaciones solo se importa catalogo-estudio/puertos y /dominio', () => {
    const todos = archivos(TERMINACIONES);
    expect(todos.length).toBeGreaterThanOrEqual(15);
    const hallazgos = todos.flatMap((a) =>
      ajenas(readFileSync(a, 'utf8')).map((i) => `${relative(raiz, a)}: ${i}`),
    );
    expect(hallazgos).toEqual([]);
  });

  it('terminaciones no lee las tablas del catálogo con Prisma', () => {
    const tablas =
      /\.(productoCatalogo|fotoProductoCatalogo|venta|lineaVenta|pagoVenta)\.(find|count|create|update|delete|upsert|aggregate|groupBy)/;
    const hallazgos = archivos(TERMINACIONES).flatMap((a) =>
      readFileSync(a, 'utf8')
        .split('\n')
        .filter((l) => tablas.test(l))
        .map((l) => `${relative(raiz, a)}: ${l.trim()}`),
    );
    expect(hallazgos).toEqual([]);
  });
});
