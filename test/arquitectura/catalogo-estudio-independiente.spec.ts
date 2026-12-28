// Spec 013 (regla 2, N-058, plan §7): el catálogo del estudio es un módulo
// independiente, preparado para e-commerce. La dependencia va en un solo
// sentido: terminaciones usa el catálogo por el puerto VENTAS_CATALOGO y
// ningún archivo de `src/modules/catalogo-estudio` importa de terminaciones.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const raiz = resolve(import.meta.dirname, '../..');
const CATALOGO = join(raiz, 'src/modules/catalogo-estudio');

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
