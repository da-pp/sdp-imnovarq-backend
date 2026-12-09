// Regla de arquitectura de T037 (D-015): recorre el tipo que devuelve cada
// handler HTTP de un controlador y señala cualquier parte que venga del
// cliente de Prisma (una entidad, entera o anidada, o un Decimal).
import { readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';

export type Hallazgo = { archivo: string; metodo: string; motivo: string };

const VERBOS = new Set(['Get', 'Post', 'Put', 'Patch', 'Delete']);
const PROFUNDIDAD = 8;

/** Los *.controller.ts de las carpetas dadas (relativas a la raíz). */
export function controladores(raiz: string, carpetas: string[]): string[] {
  return carpetas.flatMap((c) =>
    readdirSync(resolve(raiz, c), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.controller.ts'))
      .map((f) => resolve(raiz, c, f)),
  );
}

const esDePrisma = (d: ts.Declaration) => {
  const f = d.getSourceFile().fileName.replaceAll('\\', '/');
  return (
    f.includes('/generated/prisma/') ||
    f.includes('/node_modules/@prisma/') ||
    f.includes('/decimal.js/')
  );
};

export function entidadesCrudas(
  raiz: string,
  archivos: string[],
): Hallazgo[] & { revisados: number } {
  const config = ts.readConfigFile(
    join(raiz, 'tsconfig.json'),
    ts.sys.readFile.bind(ts.sys),
  );
  const { options } = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    raiz,
  );
  const programa = ts.createProgram(archivos, {
    ...options,
    noEmit: true,
    incremental: false,
  });
  const checker = programa.getTypeChecker();
  const hallazgos: Hallazgo[] = [];
  const revisados: string[] = [];

  /** Devuelve por qué el tipo es de Prisma, o null. */
  function crudo(
    tipo: ts.Type,
    camino: string,
    vistos: Set<ts.Type>,
    nivel: number,
  ): string | null {
    if (vistos.has(tipo) || nivel > PROFUNDIDAD) return null;
    vistos.add(tipo);
    if (tipo.isUnionOrIntersection()) {
      for (const t of tipo.types) {
        const r = crudo(t, camino, vistos, nivel);
        if (r) return r;
      }
      return null;
    }
    if (!(tipo.flags & ts.TypeFlags.Object)) return null;
    const simbolo = tipo.aliasSymbol ?? tipo.getSymbol();
    if (simbolo?.declarations?.some(esDePrisma))
      return `${camino || 'la respuesta'} es ${simbolo.getName()} de Prisma`;
    if (checker.isArrayType(tipo) || checker.isTupleType(tipo)) {
      for (const t of checker.getTypeArguments(tipo as ts.TypeReference)) {
        const r = crudo(t, `${camino}[]`, vistos, nivel + 1);
        if (r) return r;
      }
      return null;
    }
    // Clases de bibliotecas (Date, Buffer, StreamableFile…) no se recorren.
    const ajena = simbolo?.declarations?.some((d) =>
      d.getSourceFile().fileName.includes('/node_modules/'),
    );
    if (ajena) return null;
    for (const propiedad of checker.getPropertiesOfType(tipo)) {
      const nombre = camino
        ? `${camino}.${propiedad.getName()}`
        : propiedad.getName();
      if (propiedad.declarations?.some(esDePrisma))
        return `${nombre} viene de una entidad de Prisma`;
      const r = crudo(
        checker.getTypeOfSymbol(propiedad),
        nombre,
        vistos,
        nivel + 1,
      );
      if (r) return r;
    }
    return null;
  }

  for (const archivo of archivos) {
    const fuente = programa.getSourceFile(archivo);
    if (!fuente) throw new Error(`No se pudo leer ${archivo}`);
    const visitar = (nodo: ts.Node) => {
      if (
        ts.isClassDeclaration(nodo) &&
        decorador(nodo, (n) => n === 'Controller')
      ) {
        for (const m of nodo.members) {
          if (!ts.isMethodDeclaration(m) || !decorador(m, (n) => VERBOS.has(n)))
            continue;
          const firma = checker.getSignatureFromDeclaration(m);
          if (!firma) continue;
          const tipo =
            checker.getAwaitedType(firma.getReturnType()) ??
            firma.getReturnType();
          revisados.push(m.name.getText(fuente));
          const motivo =
            tipo.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)
              ? 'devuelve any o unknown: la regla no puede revisarlo'
              : crudo(tipo, '', new Set(), 0);
          if (motivo)
            hallazgos.push({
              archivo: relative(raiz, archivo).replaceAll('\\', '/'),
              metodo: m.name.getText(fuente),
              motivo,
            });
        }
      }
      ts.forEachChild(nodo, visitar);
    };
    visitar(fuente);
  }
  return Object.assign(hallazgos, { revisados: revisados.length });
}

function decorador(
  nodo: ts.HasDecorators,
  acepta: (nombre: string) => boolean,
): boolean {
  return (ts.getDecorators(nodo) ?? []).some((d) => {
    const e = ts.isCallExpression(d.expression)
      ? d.expression.expression
      : d.expression;
    return ts.isIdentifier(e) && acepta(e.text);
  });
}
