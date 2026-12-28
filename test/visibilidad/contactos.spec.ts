// T017 · RF-8: alcance de los contactos adicionales del cliente.
// El contacto parte de los permisos del cliente (matriz) y su permiso de contacto los recorta.
import { permisoEfectivoDeContacto } from '../../src/modules/permisos/alcance/contacto.js';
import { filasDePermisos } from '../../src/modules/permisos/matriz-base.js';

const matrizCliente = (recurso: string, accion: string) =>
  filasDePermisos().find(
    (f) =>
      f.perfil === 'CLIENTE' && f.recurso === recurso && f.accion === accion,
  )!.permitido;

const puede = (
  permiso: 'SOLO_LECTURA' | 'COMPLETO',
  recurso: string,
  accion: 'LEER' | 'EDITAR' | 'APROBAR',
) =>
  permisoEfectivoDeContacto({
    permiso,
    recurso,
    accion,
    permitidoParaCliente: matrizCliente(recurso, accion),
  });

describe('Contactos adicionales (RF-8)', () => {
  describe('Solo lectura (CA-8.1)', () => {
    it.each([
      'presupuesto-cliente',
      'plan-cuotas',
      'obra-ficha-tecnica',
      'comprobantes-recibos',
      'diseno',
    ])('ve lo mismo que el cliente: %s', (recurso) => {
      expect(puede('SOLO_LECTURA', recurso, 'LEER')).toBe(true);
    });

    it.each([
      ['presupuesto-cliente', 'APROBAR'], // aceptar o pedir cambios
      ['diseno', 'APROBAR'],
      ['gastos-cliente', 'APROBAR'],
      ['comprobantes-recibos', 'EDITAR'], // pagar: subir comprobantes
      ['checklist-cliente', 'EDITAR'],
      ['reclamos-cliente', 'EDITAR'],
      ['entregas', 'EDITAR'], // 009: compras directas
    ] as const)('no puede %s · %s', (recurso, accion) => {
      expect(matrizCliente(recurso, accion)).toBe(true); // el cliente sí puede
      expect(puede('SOLO_LECTURA', recurso, accion)).toBe(false);
    });
  });

  describe('Completo (CA-8.2)', () => {
    it.each([
      ['presupuesto-cliente', 'APROBAR'],
      ['diseno', 'APROBAR'],
      ['gastos-cliente', 'APROBAR'],
      ['comprobantes-recibos', 'EDITAR'],
      ['entregas', 'EDITAR'], // 009: registra y recibe sus compras directas
      ['reclamos-cliente', 'EDITAR'], // 015 (N-078): abre reclamos durante la obra
    ] as const)(
      'puede además aprobar y subir comprobantes: %s · %s',
      (recurso, accion) => {
        expect(puede('COMPLETO', recurso, accion)).toBe(true);
      },
    );

    it('nunca obtiene más que el cliente', () => {
      for (const f of filasDePermisos().filter(
        (x) => x.perfil === 'CLIENTE' && !x.permitido,
      )) {
        expect(puede('COMPLETO', f.recurso, f.accion)).toBe(false);
      }
    });
  });

  describe('sin chat (CA-8.4)', () => {
    it.each(['SOLO_LECTURA', 'COMPLETO'] as const)(
      'con permiso %s no usa el chat',
      (permiso) => {
        for (const accion of ['LEER', 'EDITAR', 'APROBAR'] as const) {
          expect(
            permisoEfectivoDeContacto({
              permiso,
              recurso: 'chat',
              accion,
              permitidoParaCliente: true,
            }),
          ).toBe(false);
          expect(
            permisoEfectivoDeContacto({
              permiso,
              recurso: 'chat-cliente-contratista',
              accion,
              permitidoParaCliente: true,
            }),
          ).toBe(false);
        }
      },
    );
  });
});
