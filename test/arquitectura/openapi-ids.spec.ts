// T018 de la 012: dos controladores con el mismo nombre de clase repiten el
// operationId (Clase_metodo) y openapi-typescript fusiona sus tipos en la web.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Operacion = { operationId?: string };
type Documento = { paths: Record<string, Record<string, Operacion>> };

describe('openapi.json', () => {
  it('no repite operationId', () => {
    const doc = JSON.parse(
      readFileSync(join(import.meta.dirname, '../../openapi.json'), 'utf8'),
    ) as Documento;
    const vistos = new Map<string, string[]>();
    for (const [ruta, metodos] of Object.entries(doc.paths))
      for (const [metodo, op] of Object.entries(metodos)) {
        if (!op.operationId) continue;
        const lista = vistos.get(op.operationId) ?? [];
        lista.push(`${metodo.toUpperCase()} ${ruta}`);
        vistos.set(op.operationId, lista);
      }
    const repetidos = [...vistos].filter(([, rutas]) => rutas.length > 1);
    expect(repetidos).toEqual([]);
  });
});
