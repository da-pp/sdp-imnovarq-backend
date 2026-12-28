import { describe, expect, it } from 'vitest';
import {
  esPendiente,
  estadoLegajo,
  legajoCompleto,
  legajoParaArquitecta,
  type LegajoConRelaciones,
  resumenLegajo,
} from './vistas.js';

const HOY = '2027-03-10';
const d = (dia: string) => new Date(`${dia}T00:00:00Z`);

function documento(tipo: 'ART' | 'SEGURO_RC' | 'ANTECEDENTES', venc: string) {
  return {
    id: `doc-${tipo}`,
    legajoId: 'l1',
    ayudanteId: null,
    tipo,
    archivoId: `arch-${tipo}`,
    vencimiento: d(venc),
    actual: true,
    cargadoPor: 'adm',
    aviso30En: null,
    aviso15En: null,
    avisoDiaEn: null,
    avisoVencidoEn: null,
    createdAt: d(HOY),
    updatedAt: d(HOY),
    archivo: {
      id: `arch-${tipo}`,
      nombre: `${tipo}.pdf`,
      mime: 'application/pdf',
    },
  };
}

function legajo(
  extra: Partial<LegajoConRelaciones> = {},
  vencimiento = '2099-12-31',
): LegajoConRelaciones {
  return {
    id: 'l1',
    usuarioId: 'u1',
    dni: '30123456',
    fechaNacimiento: d('1985-04-12'),
    fotoArchivoId: 'foto',
    nombreFantasia: null,
    cuit: '20123456786',
    condicionIva: 'MONOTRIBUTO',
    banco: 'Banco',
    cbu: '2850590940090418135201',
    aliasCbu: 'mi.alias',
    zona: 'Norte',
    cantidadAyudantes: 1,
    version: 3,
    createdAt: d(HOY),
    updatedAt: d(HOY),
    usuario: {
      id: 'u1',
      nombre: 'Carlos',
      apellido: 'Pérez',
      email: 'c@p.com',
      telefono: '+5491100000000',
      perfil: 'CONTRATISTA',
      estado: 'ACTIVA',
    },
    gremios: [
      {
        legajoId: 'l1',
        rubroId: 'r1',
        createdAt: d(HOY),
        updatedAt: d(HOY),
        rubro: { id: 'r1', nombre: 'Pintura' },
      },
    ],
    documentos: (['ART', 'SEGURO_RC', 'ANTECEDENTES'] as const).map((t) =>
      documento(t, vencimiento),
    ),
    ayudantes: [],
    cambiosCbu: [],
    ...extra,
  } as LegajoConRelaciones;
}

const ayudante = (venc: string, baja: Date | null = null) => ({
  id: 'a1',
  contratistaLegajoId: 'l1',
  nombre: 'Juan',
  dni: '31222333',
  fotoArchivoId: null,
  bajaEn: baja,
  bajaPor: null,
  version: 0,
  createdAt: d(HOY),
  updatedAt: d(HOY),
  documentos: [{ id: 'art-a1', vencimiento: d(venc) }],
});

describe('estadoLegajo', () => {
  it('completo y vigente: habilitado, sin faltantes', () => {
    expect(estadoLegajo(legajo(), HOY)).toEqual({
      faltantes: [],
      habilitado: true,
      motivos: [],
    });
  });

  it('el día del vencimiento sigue vigente; al otro día no (H6)', () => {
    expect(estadoLegajo(legajo({}, HOY), HOY).habilitado).toBe(true);
    expect(estadoLegajo(legajo({}, '2027-03-09'), HOY)).toMatchObject({
      habilitado: false,
      motivos: ['ART_VENCIDA', 'SEGURO_VENCIDO', 'ANTECEDENTES_VENCIDOS'],
    });
  });

  it('el teléfono es el de la cuenta (H1)', () => {
    const l = legajo();
    l.usuario.telefono = null;
    expect(estadoLegajo(l, HOY)).toMatchObject({
      faltantes: ['telefono'],
      motivos: ['LEGAJO_INCOMPLETO'],
    });
  });

  it('el diseñador no tiene habilitación ni documentos (CA-1.4)', () => {
    const l = legajo({ documentos: [], gremios: [], zona: null });
    l.usuario.perfil = 'DISENADOR';
    expect(estadoLegajo(l, HOY)).toEqual({
      faltantes: [],
      habilitado: null,
      motivos: [],
    });
  });
});

describe('proyecciones por perfil (regla 5)', () => {
  it('la Arquitecta no recibe las claves sensibles ni archivos ni DNI de ayudantes', () => {
    const v = legajoParaArquitecta(
      legajo({ ayudantes: [ayudante('2099-01-01')] }),
      HOY,
      '4.5',
    );
    for (const k of ['dni', 'cuit', 'cbu', 'alias', 'fechaNacimiento'])
      expect(v).not.toHaveProperty(k);
    expect(v).not.toHaveProperty('cambioCbuPendiente');
    expect(v.documentos[0]).not.toHaveProperty('archivo');
    expect(v.ayudantes[0]).not.toHaveProperty('dni');
    expect(v.calificacion).toBe('4.5');
    const texto = JSON.stringify(v);
    for (const s of [
      '30123456',
      '20123456786',
      '2850590940090418135201',
      'mi.alias',
      '31222333',
    ])
      expect(texto).not.toContain(s);
  });

  it('el completo lleva sensibles y no calificación (CA-5.2)', () => {
    const v = legajoCompleto(legajo(), HOY);
    expect(v).toMatchObject({
      dni: '30123456',
      fechaNacimiento: '1985-04-12',
      cbu: '2850590940090418135201',
      alias: 'mi.alias',
      cambioCbuPendiente: null,
    });
    expect(v).not.toHaveProperty('calificacion');
    expect(v.documentos[0].archivo).toEqual({
      nombre: 'ART.pdf',
      mime: 'application/pdf',
    });
  });
});

describe('resumenLegajo y pendientes (CA-1.6)', () => {
  it('completo y lejos del vencimiento: no es pendiente', () => {
    const r = resumenLegajo(legajo(), HOY, 30);
    expect(r.documentos).toEqual([]);
    expect(esPendiente(r)).toBe(false);
  });

  it('por vencer dentro de los días de aviso, vencido y ayudante', () => {
    const porVencer = resumenLegajo(legajo({}, '2027-04-09'), HOY, 30);
    expect(porVencer.documentos).toHaveLength(3);
    expect(porVencer.documentos[0]).toMatchObject({ vencido: false });
    expect(esPendiente(porVencer)).toBe(true);
    expect(resumenLegajo(legajo({}, '2027-04-10'), HOY, 30).documentos).toEqual(
      [],
    );

    const conAyudante = resumenLegajo(
      legajo({ ayudantes: [ayudante('2027-03-01')] }),
      HOY,
      30,
    );
    expect(conAyudante.documentos).toEqual([
      {
        id: 'art-a1',
        tipo: 'ART',
        vencimiento: '2027-03-01',
        vencido: true,
        ayudante: { id: 'a1', nombre: 'Juan' },
      },
    ]);
    // El ayudante dado de baja no cuenta.
    const deBaja = resumenLegajo(
      legajo({ ayudantes: [ayudante('2027-03-01', d(HOY))] }),
      HOY,
      30,
    );
    expect(esPendiente(deBaja)).toBe(false);
  });

  it('incompleto es pendiente y el resumen no lleva sensibles', () => {
    const r = resumenLegajo(legajo({ dni: null }), HOY, 30);
    expect(r.faltantes).toEqual(['dni']);
    expect(esPendiente(r)).toBe(true);
    expect(JSON.stringify(r)).not.toContain('2850590940090418135201');
  });
});
