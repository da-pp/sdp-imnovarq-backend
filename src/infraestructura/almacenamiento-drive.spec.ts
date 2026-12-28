// T039 · Constitución IX: adaptador de Google Drive con un doble de googleapis.
import type { ConfigService } from '@nestjs/config';
import { ArchivoAusente } from '../common/puertos.js';
import { AlmacenamientoDrive } from './almacenamiento.js';

const files = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('google-auth-library', () => ({ GoogleAuth: class {} }));
vi.mock('@googleapis/drive', () => ({ drive: () => ({ files }) }));

const RAIZ = 'raiz-id';
const config = {
  get: (clave: string) =>
    ({
      GOOGLE_DRIVE_CARPETA: RAIZ,
      GOOGLE_DRIVE_CREDENCIALES: '/credenciales.json',
    })[clave],
} as unknown as ConfigService;

describe('AlmacenamientoDrive', () => {
  let drive: AlmacenamientoDrive;
  let creados: number;

  beforeEach(() => {
    vi.resetAllMocks();
    creados = 0;
    drive = new AlmacenamientoDrive(config);
    files.list.mockResolvedValue({ data: { files: [] } });
    files.create.mockImplementation(async (p: { requestBody: object }) => ({
      data: { id: `id-${++creados}`, ...p.requestBody },
    }));
  });

  const guardar = (carpeta?: string, nombre = 'foto.PNG') =>
    drive.guardar({
      nombre,
      tipo: 'image/png',
      contenido: Buffer.from('hola'),
      carpeta,
    });
  /** Llamadas a files.create que suben archivos (no carpetas). */
  const subidas = () =>
    files.create.mock.calls
      .map(([p]) => p)
      .filter((p) => p.media)
      .map((p) => ({
        nombre: p.requestBody.name as string,
        padres: p.requestBody.parents as string[],
        tipo: p.media.mimeType as string,
      }));

  it('sin carpeta guarda en la raíz y la key es el id de Drive', async () => {
    const { key } = await guardar();
    expect(key).toBe('id-1');
    expect(subidas()).toEqual([
      {
        nombre: expect.stringMatching(/^[0-9a-f-]{36}\.png$/),
        padres: [RAIZ],
        tipo: 'image/png',
      },
    ]);
    expect(files.list).not.toHaveBeenCalled();
  });

  it('crea la subcarpeta una sola vez, debajo de la raíz, y guarda adentro', async () => {
    await guardar('cliente-1');
    await guardar('cliente-1');
    const carpetas = files.create.mock.calls
      .map(([p]) => p)
      .filter((p) => !p.media);
    expect(carpetas).toEqual([
      expect.objectContaining({
        requestBody: {
          name: 'cliente-1',
          mimeType: 'application/vnd.google-apps.folder',
          parents: [RAIZ],
        },
      }),
    ]);
    expect(files.list).toHaveBeenCalledTimes(1);
    expect(files.list.mock.calls[0][0].q).toContain(`'${RAIZ}' in parents`);
    expect(subidas().map((s) => s.padres)).toEqual([['id-1'], ['id-1']]);
  });

  it('reusa la subcarpeta existente y no deja nombres manipulados en la consulta', async () => {
    files.list.mockResolvedValue({ data: { files: [{ id: 'existente' }] } });
    await guardar("x' or name = 'y");
    expect(files.list.mock.calls[0][0].q).toContain("name = 'x__or_name____y'");
    expect(subidas().map((s) => s.padres)).toEqual([['existente']]);
  });

  it('si falla buscar la carpeta, el próximo intento vuelve a buscarla', async () => {
    files.list.mockRejectedValueOnce(new Error('Drive no responde'));
    await expect(guardar('cliente-1')).rejects.toThrow('Drive no responde');
    await guardar('cliente-1');
    expect(files.list).toHaveBeenCalledTimes(2);
  });

  it('descarga el contenido por la API', async () => {
    files.get.mockResolvedValue({
      data: new TextEncoder().encode('hola').buffer,
    });
    expect((await drive.descargar('id-9')).toString()).toBe('hola');
    expect(files.get).toHaveBeenCalledWith(
      { fileId: 'id-9', alt: 'media', supportsAllDrives: true },
      { responseType: 'arraybuffer' },
    );
  });

  it('un archivo que ya no está da ArchivoAusente; otras fallas se propagan (N-041)', async () => {
    files.get.mockRejectedValueOnce(
      Object.assign(new Error('no'), { code: 404 }),
    );
    await expect(drive.descargar('id-9')).rejects.toBeInstanceOf(
      ArchivoAusente,
    );
    files.get.mockRejectedValueOnce(
      Object.assign(new Error('no'), { status: 404 }),
    );
    await expect(drive.abrir('id-9')).rejects.toBeInstanceOf(ArchivoAusente);
    files.get.mockRejectedValueOnce(
      Object.assign(new Error('cuota'), { code: 403 }),
    );
    await expect(drive.descargar('id-9')).rejects.toThrow('cuota');
  });

  it('borrar ignora lo que ya no existe y propaga otras fallas', async () => {
    files.delete.mockRejectedValueOnce(
      Object.assign(new Error('no'), { code: 404 }),
    );
    await expect(drive.borrar('id-9')).resolves.toBeUndefined();
    files.delete.mockRejectedValueOnce(
      Object.assign(new Error('cuota'), { code: 403 }),
    );
    await expect(drive.borrar('id-9')).rejects.toThrow('cuota');
  });

  it('mover cambia de carpeta y conserva la key', async () => {
    files.get.mockResolvedValue({ data: { parents: ['vieja'] } });
    files.list.mockResolvedValue({ data: { files: [{ id: 'obra-id' }] } });
    expect(await drive.mover('id-9', 'obra-2')).toEqual({ key: 'id-9' });
    expect(files.update).toHaveBeenCalledWith({
      fileId: 'id-9',
      addParents: 'obra-id',
      removeParents: 'vieja',
      supportsAllDrives: true,
    });
  });
});
