import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MATRIZ_BASE,
  NIVELES_POR_PERFIL,
  PERFILES_DE_LA_MATRIZ,
  filasDePermisos,
  type Recurso,
} from './matriz-base.js';

const filas = filasDePermisos();
const fila = (perfil: string, recurso: string, accion: string) =>
  filas.find(
    (f) => f.perfil === perfil && f.recurso === recurso && f.accion === accion,
  );

describe('Matriz de permisos de base (.sdd/base/permisos.md)', () => {
  it('tiene una fila por perfil, recurso y acción, sin duplicados', () => {
    const recursos = Object.keys(MATRIZ_BASE).length;
    expect(filas).toHaveLength(7 * recursos * 3);
    const claves = new Set(
      filas.map((f) => `${f.perfil}|${f.recurso}|${f.accion}`),
    );
    expect(claves.size).toBe(filas.length);
  });

  it.each([
    ['ARQUITECTA', 'presupuesto-costos', 'EDITAR', true],
    ['ADMINISTRACION', 'comprobantes-recibos', 'APROBAR', true],
    ['ADMINISTRACION', 'comprobantes-recibos', 'EDITAR', false],
    ['CLIENTE', 'presupuesto-cliente', 'APROBAR', true],
    ['CLIENTE', 'plan-cuotas', 'LEER', true],
    ['CLIENTE', 'plan-cuotas', 'EDITAR', false],
    ['DISENADOR', 'obra-ficha-tecnica', 'LEER', true],
    ['CONTRATISTA', 'tareas', 'LEER', true],
    ['SISTEMA', 'cuentas-usuario', 'EDITAR', true],
    // Spec 013 (N-060): el cliente elige y comenta terminaciones; no gestiona el catálogo.
    ['CLIENTE', 'catalogo-estudio-ventas', 'LEER', true],
    ['CLIENTE', 'catalogo-estudio-ventas', 'APROBAR', true],
    ['CLIENTE', 'catalogo-estudio-ventas', 'EDITAR', false],
    ['CONTACTO', 'catalogo-estudio-ventas', 'APROBAR', true],
    ['DISENADOR', 'catalogo-estudio-ventas', 'LEER', true],
    ['DISENADOR', 'catalogo-estudio-ventas', 'APROBAR', false],
    ['ADMINISTRACION', 'catalogo-estudio-ventas', 'APROBAR', false],
    // Spec 014 (N-070): Adm registra pagos al proveedor y opera la entrega; Dis y Cont solo leen.
    ['ADMINISTRACION', 'encargos-terceros', 'LEER', true],
    ['ADMINISTRACION', 'encargos-terceros', 'EDITAR', true],
    ['ADMINISTRACION', 'encargos-terceros', 'APROBAR', false],
    ['DISENADOR', 'encargos-terceros', 'EDITAR', false],
    ['CONTRATISTA', 'encargos-terceros', 'LEER', true],
    ['CONTRATISTA', 'encargos-terceros', 'EDITAR', false],
    ['CLIENTE', 'encargos-terceros', 'EDITAR', false],
    ['SISTEMA', 'encargos-terceros', 'LEER', false],
  ])('%s · %s · %s = %s', (perfil, recurso, accion, permitido) => {
    expect(fila(perfil, recurso, accion)?.permitido).toBe(permitido);
  });

  it('el contacto adicional parte de los permisos del cliente (su alcance se limita en código, RF-8)', () => {
    for (const f of filas.filter((x) => x.perfil === 'CONTACTO')) {
      expect(f.permitido).toBe(fila('CLIENTE', f.recurso, f.accion)!.permitido);
    }
  });

  describe('restricciones duras (Constitución II, CA-9.2): no editables y denegadas', () => {
    it.each([
      ['CLIENTE', 'presupuesto-costos'],
      ['CLIENTE', 'tareas'],
      ['CLIENTE', 'incidencias-internas'],
      ['CLIENTE', 'chat-cliente-contratista'],
      ['CONTACTO', 'presupuesto-costos'],
      ['CONTRATISTA', 'chat-cliente-contratista'],
      ['DISENADOR', 'presupuesto-costos'],
      ['DISENADOR', 'presupuesto-cliente'],
      ['ADMINISTRACION', 'diseno'],
      ['ADMINISTRACION', 'evidencias'],
      ['SISTEMA', 'comprobantes-recibos'],
      ['SISTEMA', 'clientes-citas-relevamiento'],
      ['SISTEMA', 'evidencias'],
    ])('%s · %s', (perfil, recurso) => {
      for (const accion of ['LEER', 'EDITAR', 'APROBAR']) {
        expect(fila(perfil, recurso, accion)).toMatchObject({
          permitido: false,
          editable: false,
        });
      }
    });

    it('Sis ve solo el total del presupuesto: puede leer pero nunca editar ni aprobar', () => {
      expect(fila('SISTEMA', 'presupuesto-cliente', 'LEER')).toMatchObject({
        permitido: true,
      });
      for (const accion of ['EDITAR', 'APROBAR']) {
        expect(fila('SISTEMA', 'presupuesto-cliente', accion)).toMatchObject({
          permitido: false,
          editable: false,
        });
      }
    });

    it('nadie puede editar ni aprobar la auditoría (CA-10.3)', () => {
      for (const f of filas.filter(
        (x) => x.recurso === 'auditoria' && x.accion !== 'LEER',
      )) {
        expect(f).toMatchObject({ permitido: false, editable: false });
      }
    });

    it('Sis no puede quitarse la gestión de cuentas ni de configuración', () => {
      for (const recurso of ['cuentas-usuario', 'configuracion']) {
        expect(fila('SISTEMA', recurso, 'EDITAR')).toMatchObject({
          permitido: true,
          editable: false,
        });
      }
    });
  });

  // T069 · N26 (decisión de Dani): regla 1 y CA-11.1.
  it('solo Sis gestiona cuentas y pide el modo soporte, aunque se edite la matriz', () => {
    for (const perfil of [
      'ARQUITECTA',
      'DISENADOR',
      'CLIENTE',
      'CONTACTO',
      'ADMINISTRACION',
      'CONTRATISTA',
    ]) {
      for (const accion of ['EDITAR', 'APROBAR']) {
        expect(fila(perfil, 'cuentas-usuario', accion)).toMatchObject({
          permitido: false,
          editable: false,
        });
      }
    }
    // Leer la lista de usuarios sigue siendo editable (la Arquitecta y Adm la ven).
    expect(fila('ARQUITECTA', 'cuentas-usuario', 'LEER')).toMatchObject({
      permitido: true,
      editable: true,
    });
  });

  it('Administración solo lee la ficha del cliente (spec 002, clarificación ronda 2)', () => {
    expect(
      fila('ADMINISTRACION', 'clientes-citas-relevamiento', 'LEER'),
    ).toMatchObject({ permitido: true });
    for (const accion of ['EDITAR', 'APROBAR']) {
      expect(
        fila('ADMINISTRACION', 'clientes-citas-relevamiento', accion),
      ).toMatchObject({ permitido: false });
    }
  });

  it('los demás permisos son editables por Sis', () => {
    expect(fila('ADMINISTRACION', 'reportes', 'EDITAR')).toMatchObject({
      editable: true,
    });
    expect(fila('CLIENTE', 'gastos-cliente', 'APROBAR')).toMatchObject({
      editable: true,
    });
  });

  // Transcripción fiel: compara cada celda con la tabla del repo SDD cuando está al lado.
  const md = join(
    import.meta.dirname,
    '../../../../sdp-imnovarq-sdd/.sdd/base/permisos.md',
  );
  it.skipIf(!existsSync(md))(
    'coincide celda por celda con permisos.md §1',
    () => {
      const seccion = readFileSync(md, 'utf8')
        .split('## 1. Recursos')[1]
        .split('## 2.')[0];
      const filasMd = seccion
        .split('\n')
        .filter(
          (l) =>
            l.startsWith('|') &&
            !l.includes('---') &&
            !l.startsWith('| Recurso'),
        )
        .map((l) =>
          l
            .split('|')
            .slice(1, 8)
            .map((c) => c.trim()),
        );

      const transcritos = (Object.values(MATRIZ_BASE) as Recurso[]).filter(
        (r) => r.nombre !== undefined,
      );
      expect(transcritos.map((r) => r.nombre)).toEqual(
        filasMd.map((c) => c[0]),
      );
      for (const c of filasMd) {
        const recurso = transcritos.find((r) => r.nombre === c[0])!;
        const niveles = PERFILES_DE_LA_MATRIZ.map(
          (p) => NIVELES_POR_PERFIL(recurso)[p],
        );
        expect(niveles, c[0]).toEqual(c.slice(1));
      }
    },
  );
});
