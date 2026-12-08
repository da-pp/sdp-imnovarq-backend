// T045: la descarga de la foto de Google solo va a hosts de Google, con tope de tamaño y tipo (riesgo de SSRF).
import { FotosGoogle, hostPermitido } from './fotos-externas.js';

describe('hostPermitido', () => {
  it.each([
    'https://lh3.googleusercontent.com/a/abc',
    'https://lh5.googleusercontent.com/a/abc=s96-c',
  ])('acepta %s', (url) => {
    expect(hostPermitido(url)).toBe(true);
  });

  it.each([
    'http://lh3.googleusercontent.com/a/abc', // sin TLS
    'https://googleusercontent.com.evil.com/a',
    'https://evil.com/?h=lh3.googleusercontent.com',
    'https://169.254.169.254/latest/meta-data',
    'https://usuario@evil.com@lh3.googleusercontent.com/a',
    'https://lh3.googleusercontent.com:8443/a',
    'no es una url',
  ])('rechaza %s', (url) => {
    expect(hostPermitido(url)).toBe(false);
  });
});

// Bytes iniciales de cada formato (T055).
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 1, 2];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1];
const bytes = (b: number[]) => new Uint8Array(b);

describe('FotosGoogle.descargar', () => {
  const URL_OK = 'https://lh3.googleusercontent.com/a/abc';
  const responder = (
    cuerpo: Uint8Array<ArrayBuffer>,
    tipo = 'image/jpeg',
    status = 200,
  ) =>
    vi.fn(
      async () =>
        new Response(cuerpo, { status, headers: { 'content-type': tipo } }),
    );

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('descarga una imagen válida', async () => {
    const fetch = responder(bytes(JPEG));
    vi.stubGlobal('fetch', fetch);
    const r = await new FotosGoogle().descargar(URL_OK);
    expect(r).toEqual({
      contenido: Buffer.from(JPEG),
      tipo: 'image/jpeg',
    });
    expect(fetch).toHaveBeenCalledWith(
      URL_OK,
      expect.objectContaining({ redirect: 'error' }),
    );
  });

  it('no pide nada a un host no permitido', async () => {
    const fetch = responder(new Uint8Array([1]));
    vi.stubGlobal('fetch', fetch);
    expect(
      await new FotosGoogle().descargar('https://evil.com/x.jpg'),
    ).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rechaza lo que no es imagen', async () => {
    vi.stubGlobal('fetch', responder(new Uint8Array([1]), 'text/html'));
    expect(await new FotosGoogle().descargar(URL_OK)).toBeNull();
  });

  it('rechaza más de 2 MB', async () => {
    const grande = new Uint8Array(2 * 1024 * 1024 + 1);
    grande.set(JPEG);
    vi.stubGlobal('fetch', responder(grande));
    expect(await new FotosGoogle().descargar(URL_OK)).toBeNull();
  });

  // T055: sin content-length, corta la lectura al pasar los 2 MB.
  it('sin content-length deja de leer al pasar los 2 MB', async () => {
    const trozo = new Uint8Array(256 * 1024);
    trozo.set(JPEG);
    let leidos = 0;
    const infinito = new ReadableStream<Uint8Array>({
      pull(c) {
        leidos += trozo.length;
        c.enqueue(trozo);
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(infinito, {
            headers: { 'content-type': 'image/jpeg' },
          }),
      ),
    );
    expect(await new FotosGoogle().descargar(URL_OK)).toBeNull();
    expect(leidos).toBeLessThanOrEqual(2 * 1024 * 1024 + 2 * trozo.length);
  });

  it.each([
    ['image/png', PNG],
    ['image/webp', WEBP],
  ])('acepta %s con sus bytes iniciales', async (tipo, b) => {
    vi.stubGlobal('fetch', responder(bytes(b), tipo));
    expect(await new FotosGoogle().descargar(URL_OK)).toMatchObject({ tipo });
  });

  it.each([
    ['texto con tipo de imagen', [0x3c, 0x68, 0x74, 0x6d, 0x6c], 'image/jpeg'],
    ['un PNG declarado como JPEG', PNG, 'image/jpeg'],
    [
      'un RIFF que no es WebP',
      [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20],
      'image/webp',
    ],
  ])('rechaza %s', async (_n, b, tipo) => {
    vi.stubGlobal('fetch', responder(bytes(b), tipo));
    expect(await new FotosGoogle().descargar(URL_OK)).toBeNull();
  });

  it('una respuesta de error o una falla de red da null', async () => {
    vi.stubGlobal('fetch', responder(new Uint8Array([1]), 'image/png', 404));
    expect(await new FotosGoogle().descargar(URL_OK)).toBeNull();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('red');
      }),
    );
    expect(await new FotosGoogle().descargar(URL_OK)).toBeNull();
  });

  // T058 · N11: si descarta la respuesta sin leerla, cancela el cuerpo.
  it.each([
    ['un status de error', 404, 'image/jpeg', undefined],
    ['un tipo no permitido', 200, 'text/html', undefined],
    [
      'un content-length mayor al tope',
      200,
      'image/jpeg',
      String(3 * 1024 * 1024),
    ],
  ])('cancela el cuerpo ante %s', async (_n, status, tipo, largo) => {
    let cancelado = false;
    const cuerpo = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(bytes(JPEG));
      },
      cancel() {
        cancelado = true;
      },
    });
    const headers: Record<string, string> = { 'content-type': tipo };
    if (largo) headers['content-length'] = largo;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(cuerpo, { status, headers })),
    );
    expect(await new FotosGoogle().descargar(URL_OK)).toBeNull();
    expect(cancelado).toBe(true);
  });
});
