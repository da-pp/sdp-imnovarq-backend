// T040 · RF-8: el PermisosGuard aplica el permiso del contacto adicional
// (CA-8.1, CA-8.2) sobre lo que la matriz permite al cliente. El chat (CA-8.4)
// no tiene recurso hasta la spec 016; su regla está en test/visibilidad/contactos.spec.ts.
import { randomUUID } from 'node:crypto';
import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import type { PermisoContacto } from '../../src/generated/prisma/enums.js';
import { Requiere } from '../../src/modules/permisos/requiere.js';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { iniciarSesion, type Sesion } from './apoyo/sesion.js';

/** Rutas de prueba: en la 001 todavía no hay rutas de negocio del cliente. */
@Controller('prueba-contacto')
class RutasDePrueba {
  @Get('presupuesto')
  @Requiere('presupuesto-cliente', 'LEER')
  leer() {
    return { ok: true };
  }

  @Post('presupuesto/aprobar')
  @HttpCode(200)
  @Requiere('presupuesto-cliente', 'APROBAR')
  aprobar() {
    return { ok: true };
  }

  @Post('comprobantes')
  @HttpCode(200)
  @Requiere('comprobantes-recibos', 'EDITAR')
  subirComprobante() {
    return { ok: true };
  }

  @Post('checklist')
  @HttpCode(200)
  @Requiere('checklist-cliente', 'EDITAR')
  editarChecklist() {
    return { ok: true };
  }
}

describe('Acceso de contactos adicionales en el backend (RF-8)', () => {
  let ctx: Contexto;

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ controladores: [RutasDePrueba] });
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  // Desde la 002 cliente_id referencia a la ficha del cliente.
  const fichaDeCliente = async () =>
    (
      await ctx.prisma.cliente.create({
        data: {
          nombre: 'Ficha',
          apellido: 'De prueba',
          email: `ficha-${randomUUID()}@prueba.com`,
        },
      })
    ).id;

  async function contacto(permisos: PermisoContacto[]): Promise<Sesion> {
    const usuario = await crearUsuario(ctx, { perfil: 'CONTACTO' });
    for (const permiso of permisos) {
      await ctx.prisma.contactoAdicional.create({
        data: {
          usuarioId: usuario.id,
          clienteId: await fichaDeCliente(),
          permiso,
        },
      });
    }
    return iniciarSesion(ctx, usuario.email);
  }

  const get = (s: Sesion, ruta: string) =>
    ctx.http().get(`/api/v1/prueba-contacto/${ruta}`).set(s.auth);
  const post = (s: Sesion, ruta: string) =>
    ctx.http().post(`/api/v1/prueba-contacto/${ruta}`).set(s.auth);

  describe('Solo lectura (CA-8.1)', () => {
    let s: Sesion;
    beforeAll(async () => {
      s = await contacto(['SOLO_LECTURA']);
    });

    it('ve lo mismo que el cliente', async () => {
      await get(s, 'presupuesto').expect(200);
    });

    it.each(['presupuesto/aprobar', 'comprobantes', 'checklist'])(
      'no puede escribir: %s → 403',
      async (ruta) => {
        esProblema(await post(s, ruta), 403, 'SIN_PERMISO');
      },
    );
  });

  describe('Completo (CA-8.2)', () => {
    let s: Sesion;
    beforeAll(async () => {
      s = await contacto(['COMPLETO']);
    });

    it('aprueba y sube comprobantes', async () => {
      await post(s, 'presupuesto/aprobar').expect(200);
      await post(s, 'comprobantes').expect(200);
    });

    it('no hace lo que no es aprobar ni pagar', async () => {
      esProblema(await post(s, 'checklist'), 403, 'SIN_PERMISO');
    });
  });

  it('con varios clientes, en el guard rige el permiso más amplio (el recorte por cliente es de cada módulo)', async () => {
    const s = await contacto(['SOLO_LECTURA', 'COMPLETO']);
    await post(s, 'presupuesto/aprobar').expect(200);
  });

  it('un contacto sin cliente vinculado no accede a nada', async () => {
    const s = await contacto([]);
    esProblema(await get(s, 'presupuesto'), 403, 'SIN_PERMISO');
  });

  it('un cliente con la misma matriz sí puede escribir', async () => {
    const cliente = await crearUsuario(ctx, { perfil: 'CLIENTE' });
    const s = await iniciarSesion(ctx, cliente.email);
    await post(s, 'checklist').expect(200);
  });
});
