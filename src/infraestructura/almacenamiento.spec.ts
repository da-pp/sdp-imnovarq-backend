import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { ArchivoAusente } from '../common/puertos.js';
import { AlmacenamientoLocal } from './almacenamiento.js';

describe('AlmacenamientoLocal', () => {
  let raiz: string;
  let local: AlmacenamientoLocal;

  beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'almacenamiento-'));
    local = new AlmacenamientoLocal({
      get: () => raiz,
    } as unknown as ConfigService);
  });
  afterEach(() => rm(raiz, { recursive: true, force: true }));

  const nuevo = (carpeta?: string) =>
    local.guardar({
      nombre: 'foto.PNG',
      tipo: 'image/png',
      contenido: Buffer.from('hola'),
      carpeta,
    });

  it('guarda en la carpeta, descarga, mueve y borra', async () => {
    const { key } = await nuevo('cliente-1');
    expect(key).toMatch(/^cliente-1\/[0-9a-f-]{36}\.png$/);
    expect((await local.descargar(key)).toString()).toBe('hola');

    const movido = await local.mover(key, 'obra-2');
    expect(movido.key).toMatch(/^obra-2\//);
    await expect(local.descargar(key)).rejects.toThrow();
    expect((await local.descargar(movido.key)).toString()).toBe('hola');

    await local.borrar(movido.key);
    await local.borrar(movido.key); // ya no existe: no falla
    await expect(local.descargar(movido.key)).rejects.toThrow();
  });

  it('no sale de la raíz ni con keys ni con carpetas manipuladas', async () => {
    await expect(local.descargar('../fuera.txt')).rejects.toThrow(
      'Key inválida',
    );
    const { key } = await nuevo('../../etc');
    expect(key.startsWith('______etc/')).toBe(true);
  });

  it('un archivo que no está da ArchivoAusente al descargar y al abrir (N-041)', async () => {
    await expect(local.descargar('no-esta.jpg')).rejects.toBeInstanceOf(
      ArchivoAusente,
    );
    await expect(local.abrir('no-esta.jpg')).rejects.toBeInstanceOf(
      ArchivoAusente,
    );
  });
});
