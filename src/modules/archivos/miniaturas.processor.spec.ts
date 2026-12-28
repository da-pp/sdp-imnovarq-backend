// T039 (H9): la miniatura va a la carpeta de la entidad, también en Drive, donde
// la key del original es un id sin carpeta.
import type { Job } from 'bullmq';
import sharp from 'sharp';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { AlmacenamientoPort } from '../../common/puertos.js';
import type { PrismaService } from '../../infraestructura/prisma.service.js';
import type { ArchivosService } from './archivos.service.js';
import { ArchivosProcesador } from './miniaturas.processor.js';
import type { SubidasTus } from './subidas.js';

describe('ArchivosProcesador · miniaturas', () => {
  let png: Buffer;
  const archivo = {
    id: 'archivo-1',
    entidad: 'ambiente',
    entidadId: 'ambiente-1',
    storageKey: 'id-de-drive',
    miniaturaKey: null as string | null,
  };
  const prisma = {
    archivo: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
  };
  const almacenamiento = {
    guardar: vi.fn(),
    descargar: vi.fn(),
    borrar: vi.fn(),
    mover: vi.fn(),
  };
  const archivos = { carpetaDe: vi.fn() };
  const procesador = () =>
    new ArchivosProcesador(
      prisma as unknown as PrismaService,
      almacenamiento as unknown as AlmacenamientoPort,
      {} as SubidasTus,
      archivos as unknown as ArchivosService,
    );
  const miniatura = (id = 'archivo-1') =>
    procesador().process({
      name: 'miniatura',
      data: { archivoId: id },
    } as Job<{ archivoId?: string }>);

  beforeAll(async () => {
    png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: '#82866F' },
    })
      .png()
      .toBuffer();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    prisma.archivo.findUnique.mockResolvedValue({ ...archivo });
    prisma.archivo.updateMany.mockResolvedValue({ count: 1 });
    almacenamiento.descargar.mockResolvedValue(png);
    almacenamiento.guardar.mockResolvedValue({ key: 'miniatura-id' });
    archivos.carpetaDe.mockResolvedValue('cliente-7');
  });

  it('guarda la miniatura en la carpeta de la entidad (la del cliente por defecto)', async () => {
    await miniatura();
    expect(archivos.carpetaDe).toHaveBeenCalledWith('ambiente', 'ambiente-1');
    expect(almacenamiento.guardar).toHaveBeenCalledWith(
      expect.objectContaining({
        nombre: 'miniatura.webp',
        tipo: 'image/webp',
        carpeta: 'cliente-7',
      }),
    );
    expect(prisma.archivo.updateMany).toHaveBeenCalledWith({
      where: { id: 'archivo-1', miniaturaKey: null },
      data: { miniaturaKey: 'miniatura-id' },
    });
  });

  it('con carpeta propia de la entidad (010, H22), la miniatura va ahí', async () => {
    archivos.carpetaDe.mockResolvedValue('legajo-9');
    await miniatura();
    expect(almacenamiento.guardar).toHaveBeenCalledWith(
      expect.objectContaining({ carpeta: 'legajo-9' }),
    );
  });

  it('si otro worker ya la registró, borra la suya', async () => {
    prisma.archivo.updateMany.mockResolvedValue({ count: 0 });
    await miniatura();
    expect(almacenamiento.borrar).toHaveBeenCalledWith('miniatura-id');
  });

  it('una falla al buscar la entidad se reintenta', async () => {
    archivos.carpetaDe.mockRejectedValue(new Error('base caída'));
    await expect(miniatura()).rejects.toThrow('base caída');
  });

  it('sin la entidad no genera nada', async () => {
    archivos.carpetaDe.mockRejectedValue(new ErrorNegocio('NO_ENCONTRADO'));
    await miniatura();
    expect(almacenamiento.guardar).not.toHaveBeenCalled();
  });
});
