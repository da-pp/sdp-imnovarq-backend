// T003 · H22 (010): cada entidad puede declarar su carpeta; sin el hook, la de siempre (carpeta del cliente).
import type { Queue } from 'bullmq';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { AlmacenamientoPort } from '../../common/puertos.js';
import type { PrismaService } from '../../infraestructura/prisma.service.js';
import type { AlcanceClientes } from '../clientes/alcance.js';
import { ArchivosService } from './archivos.service.js';
import {
  type DefinicionEntidadArchivo,
  RegistroEntidadesArchivo,
} from './registro.js';

const RELEVAMIENTO = '0190a1b2-0000-7000-8000-000000000001';
const LEGAJO = '0190a1b2-0000-7000-8000-000000000002';

describe('ArchivosService · carpeta según la entidad', () => {
  const prisma = {
    relevamiento: { findUnique: vi.fn() },
    archivo: { create: vi.fn() },
  };
  const almacenamiento = {
    guardar: vi.fn(),
    descargar: vi.fn(),
    borrar: vi.fn(),
    mover: vi.fn(),
  };
  const cola = { add: vi.fn() };
  let registro: RegistroEntidadesArchivo;
  let servicio: ArchivosService;

  const definicion = (
    entidad: string,
    extra: Partial<DefinicionEntidadArchivo> = {},
  ): DefinicionEntidadArchivo => ({
    entidad,
    requiere: { recurso: 'legajos', accion: 'EDITAR' },
    tamanoMaximo: 1_000,
    tipos: ['application/pdf'],
    autorizar: vi.fn(),
    ...extra,
  });

  const subir = (entidad: string, entidadId: string) =>
    servicio.registrar({
      entidad,
      entidadId,
      nombre: 'doc.pdf',
      mime: 'application/pdf',
      contenido: Buffer.from('pdf'),
      subidoPorId: 'u-1',
    });

  beforeEach(() => {
    vi.resetAllMocks();
    registro = new RegistroEntidadesArchivo();
    servicio = new ArchivosService(
      prisma as unknown as PrismaService,
      {} as AlcanceClientes,
      almacenamiento as unknown as AlmacenamientoPort,
      cola as unknown as Queue,
      registro,
    );
    prisma.relevamiento.findUnique.mockResolvedValue({ clienteId: 'c-7' });
    prisma.archivo.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 'a-1', ...data }),
    );
    almacenamiento.guardar.mockResolvedValue({ key: 'k-1' });
  });

  it('sin definición registrada, va a la carpeta del cliente (002–009 sin cambios)', async () => {
    await subir('relevamiento', RELEVAMIENTO);
    expect(almacenamiento.guardar).toHaveBeenCalledWith(
      expect.objectContaining({ carpeta: 'cliente-c-7' }),
    );
  });

  it('con definición sin el hook, sigue en la carpeta del cliente', async () => {
    registro.registrar(definicion('relevamiento'));
    await expect(
      servicio.carpetaDe('relevamiento', RELEVAMIENTO),
    ).resolves.toBe('cliente-c-7');
    await subir('relevamiento', RELEVAMIENTO);
    expect(almacenamiento.guardar).toHaveBeenCalledWith(
      expect.objectContaining({ carpeta: 'cliente-c-7' }),
    );
  });

  it('con el hook, usa la carpeta de la entidad y no busca cliente', async () => {
    const carpeta = vi.fn((id: string) => Promise.resolve(`legajo-${id}`));
    registro.registrar(definicion('legajo-documento', { carpeta }));
    const archivo = await subir('legajo-documento', LEGAJO);
    expect(carpeta).toHaveBeenCalledWith(LEGAJO);
    expect(almacenamiento.guardar).toHaveBeenCalledWith(
      expect.objectContaining({ carpeta: `legajo-${LEGAJO}` }),
    );
    expect(prisma.relevamiento.findUnique).not.toHaveBeenCalled();
    expect(archivo.entidad).toBe('legajo-documento');
  });

  it('si el hook rechaza, no guarda nada', async () => {
    registro.registrar(
      definicion('legajo-foto', {
        carpeta: () => Promise.reject(new ErrorNegocio('NO_ENCONTRADO')),
      }),
    );
    await expect(subir('legajo-foto', LEGAJO)).rejects.toBeInstanceOf(
      ErrorNegocio,
    );
    expect(almacenamiento.guardar).not.toHaveBeenCalled();
  });

  it('una entidad desconocida sin hook sigue dando 404', async () => {
    await expect(
      servicio.carpetaDe('legajo-foto', LEGAJO),
    ).rejects.toBeInstanceOf(ErrorNegocio);
  });
});
