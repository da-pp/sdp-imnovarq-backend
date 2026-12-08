import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { z } from 'zod';
import { AppModule } from '../../src/app.module.js';
import { ErrorNegocio } from '../../src/common/errores/error-negocio.js';
import { configurarApp } from '../../src/configurar-app.js';
import { Publico } from '../../src/modules/auth/sesion-actual.js';

const alta = z.object({ email: z.email(), nombre: z.string().min(1) });

@Publico()
@Controller('prueba')
class ControladorDePrueba {
  @Get('negocio')
  negocio() {
    throw new ErrorNegocio('CONFLICTO', 'Ya existe una cuenta con ese email');
  }

  @Get('con-extras')
  conExtras() {
    throw new ErrorNegocio('CONFLICTO', undefined, {
      bloqueadoHasta: '2026-12-07T10:15:00Z',
      codigo: 'INTENTO_DE_PISAR',
      status: 200,
    });
  }

  @Get('no-encontrado')
  noEncontrado() {
    throw new NotFoundException();
  }

  @Get('no-autenticado')
  noAutenticado() {
    throw new UnauthorizedException();
  }

  @Get('sin-permiso')
  sinPermiso() {
    throw new ForbiddenException();
  }

  @Get('inesperado')
  inesperado() {
    throw new Error('detalle interno que no debe salir');
  }

  @Post('validar')
  @HttpCode(200)
  validar(@Body({ schema: alta }) cuerpo: z.infer<typeof alta>) {
    return cuerpo;
  }
}

describe('Errores RFC 9457 (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ControladorDePrueba],
    }).compile();
    app = configurarApp(modulo.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  it('un error de negocio responde problem+json con su código estable', async () => {
    const res = await http().get('/api/v1/prueba/negocio').expect(409);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toEqual({
      type: 'urn:innovarq:error:CONFLICTO',
      title: 'Conflicto con el estado actual',
      status: 409,
      detail: 'Ya existe una cuenta con ese email',
      instance: '/api/v1/prueba/negocio',
      codigo: 'CONFLICTO',
    });
  });

  it('los extras se agregan como miembros de extensión sin pisar los estándar', async () => {
    const res = await http().get('/api/v1/prueba/con-extras').expect(409);
    expect(res.body).toMatchObject({
      status: 409,
      codigo: 'CONFLICTO',
      bloqueadoHasta: '2026-12-07T10:15:00Z',
    });
  });

  it.each([
    ['/api/v1/prueba/no-encontrado', 404, 'NO_ENCONTRADO'],
    ['/api/v1/ruta-inexistente', 404, 'NO_ENCONTRADO'],
    ['/api/v1/prueba/no-autenticado', 401, 'NO_AUTENTICADO'],
    ['/api/v1/prueba/sin-permiso', 403, 'SIN_PERMISO'],
  ])(
    'las excepciones HTTP de %s se traducen a %i %s',
    async (ruta, status, codigo) => {
      const res = await http().get(ruta).expect(status);
      expect(res.headers['content-type']).toMatch(
        /^application\/problem\+json/,
      );
      expect(res.body).toMatchObject({
        status,
        codigo,
        type: `urn:innovarq:error:${codigo}`,
      });
    },
  );

  it('un error inesperado es un 500 genérico sin detalles internos', async () => {
    const res = await http().get('/api/v1/prueba/inesperado').expect(500);
    expect(res.body).toMatchObject({ status: 500, codigo: 'ERROR_INTERNO' });
    expect(JSON.stringify(res.body)).not.toContain('detalle interno');
  });

  it('la validación del cuerpo devuelve VALIDACION con los campos que fallaron', async () => {
    const res = await http()
      .post('/api/v1/prueba/validar')
      .send({ email: 'no-es-email', nombre: '' })
      .expect(400);
    expect(res.body.codigo).toBe('VALIDACION');
    expect(
      res.body.errores.map((e: { campo: string }) => e.campo).sort(),
    ).toEqual(['email', 'nombre']);
  });

  it('un JSON mal formado es SOLICITUD_INVALIDA', async () => {
    const res = await http()
      .post('/api/v1/prueba/validar')
      .set('Content-Type', 'application/json')
      .send('{"email":')
      .expect(400);
    expect(res.body.codigo).toBe('SOLICITUD_INVALIDA');
  });

  it('un cuerpo válido pasa', async () => {
    await http()
      .post('/api/v1/prueba/validar')
      .send({ email: 'ana@estudio.com', nombre: 'Ana' })
      .expect(200, { email: 'ana@estudio.com', nombre: 'Ana' });
  });
});
