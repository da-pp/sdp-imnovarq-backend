// Spec 015 (plan §4, §6.4 y §9; Const. II y V): incidencias usa tareas,
// presupuestos y obras solo por sus puertos (`puertos/`) y su dominio puro
// (`dominio/`). Las únicas excepciones son las piezas comunes de Nest que usa
// todo módulo de obra desde la 005: la política de acceso por obra
// (`obras/acceso`), el módulo de obras y el módulo de puertos de tareas. Al
// revés, ningún módulo conoce de incidencias más que sus `puertos/`.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const raiz = resolve(import.meta.dirname, '../..');
const MODULOS = join(raiz, 'src/modules');
const INCIDENCIAS = join(MODULOS, 'incidencias');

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

const PERMITIDAS =
  /(^|\/)(tareas|presupuestos|obras)\/(puertos|dominio)\/|(^|\/)obras\/(acceso|obras\.module)\.js$|(^|\/)tareas\/tareas-puertos\.module\.js$/;

/** Lo que importa de tareas, presupuestos u obras fuera de lo permitido. */
const ajenas = (codigo: string) =>
  importaciones(codigo).filter(
    (i) => /(^|\/)(tareas|presupuestos|obras)\//.test(i) && !PERMITIDAS.test(i),
  );

describe('015: incidencias usa tareas, presupuestos y obras por sus puertos', () => {
  it('detecta una importación fuera del puerto (control del propio test)', () => {
    expect(
      ajenas(
        [
          "import { a } from '../../tareas/puertos/puertos.js';",
          "import { b } from '../obras/puertos/puertos.js';",
          "import { c } from '../presupuestos/dominio/totales.js';",
          "import { d } from '../obras/acceso.js';",
          "import { e } from '../../tareas/bloqueos.js';",
          "import { f } from '../../presupuestos/presupuestos.service.js';",
          "import { g } from '../obras/eventos.js';",
        ].join('\n'),
      ),
    ).toEqual([
      '../../tareas/bloqueos.js',
      '../../presupuestos/presupuestos.service.js',
      '../obras/eventos.js',
    ]);
  });

  it('desde incidencias solo se importa tareas, presupuestos y obras /puertos y /dominio', () => {
    const todos = archivos(INCIDENCIAS);
    expect(todos.length).toBeGreaterThanOrEqual(20);
    const hallazgos = todos.flatMap((a) =>
      ajenas(readFileSync(a, 'utf8')).map((i) => `${relative(raiz, a)}: ${i}`),
    );
    expect(hallazgos).toEqual([]);
  });

  it('fuera de incidencias solo se importa incidencias/puertos', () => {
    const otros = archivos(MODULOS).filter(
      (a) =>
        !a.startsWith(INCIDENCIAS + '\\') && !a.startsWith(INCIDENCIAS + '/'),
    );
    const hallazgos = otros.flatMap((a) =>
      importaciones(readFileSync(a, 'utf8'))
        .filter(
          (i) =>
            /(^|\/)incidencias\//.test(i) &&
            !/(^|\/)incidencias\/puertos\//.test(i),
        )
        .map((i) => `${relative(raiz, a)}: ${i}`),
    );
    expect(hallazgos).toEqual([]);
  });

  it('el adicional se crea por el puerto ADICIONAL_INCIDENCIA, sin escribir presupuestos con Prisma', () => {
    const escrituras = /\.presupuesto\.(create|update|upsert|delete)/;
    const hallazgos = archivos(INCIDENCIAS).flatMap((a) =>
      readFileSync(a, 'utf8')
        .split('\n')
        .filter((l) => escrituras.test(l))
        .map((l) => `${relative(raiz, a)}: ${l.trim()}`),
    );
    expect(hallazgos).toEqual([]);
  });
});
