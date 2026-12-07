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
    const fetch = responder(new Uint8Array([1, 2, 3]));
    vi.stubGlobal('fetch', fetch);
    const r = await new FotosGoogle().descargar(URL_OK);
    expect(r).toEqual({
      contenido: Buffer.from([1, 2, 3]),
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
    vi.stubGlobal('fetch', responder(new Uint8Array(2 * 1024 * 1024 + 1)));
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
});
