import { Inject, Injectable, Logger } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import {
  ALMACENAMIENTO,
  type AlmacenamientoPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { GeneradorPdf } from '../../../workers/pdf/generador-pdf.js';
import {
  type PresupuestoParaPdf,
  plantillaOscura,
} from '../../../workers/pdf/plantillas/oscura.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { cargar, codigoDe } from '../carga.js';
import { vistaCliente } from '../vistas/cliente.js';
import { paraPdf } from './pdf.js';

/** Cabeceras de PNG y JPG: la firma solo se acepta así (la 001 valida igual al subirla). */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG = Buffer.from([0xff, 0xd8, 0xff]);

/** PDF de la versión enviada (CA-12.1, CA-12.4): plantilla Oscura, vista Cliente. */
@Injectable()
export class DocumentoService {
  private readonly log = new Logger(DocumentoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly generador: GeneradorPdf,
    private readonly archivos: ArchivosService,
    @Inject(ALMACENAMIENTO) private readonly almacenamiento: AlmacenamientoPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Firma de la Arquitecta activa (MVP §16.5). */
  async firma() {
    const a = await this.prisma.usuario.findFirst({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      select: { nombre: true, apellido: true, email: true, firmaKey: true },
    });
    return a;
  }

  /** Nombre e imagen de la firma para cualquier PDF del estudio (también el recibo, 004). */
  async firmante(): Promise<{ firma: string; firmaImagen?: string }> {
    const a = await this.firma();
    return {
      firma: a ? `Arq. ${a.nombre} ${a.apellido}`.trim() : 'Innovarq',
      firmaImagen: await this.firmaImagen(a?.firmaKey),
    };
  }

  /** T043: la imagen de la firma como data URI; si no se puede leer, el PDF lleva solo el nombre. */
  private async firmaImagen(key: string | null | undefined) {
    if (!key) return undefined;
    try {
      const b = await this.almacenamiento.descargar(key);
      const tipo = b.subarray(0, 8).equals(PNG)
        ? 'png'
        : b.subarray(0, 3).equals(JPG)
          ? 'jpeg'
          : null;
      return tipo
        ? `data:image/${tipo};base64,${b.toString('base64')}`
        : undefined;
    } catch (e) {
      this.log.warn(`No se pudo leer la firma de la Arquitecta: ${String(e)}`);
      return undefined;
    }
  }

  /** Renderiza el PDF de un presupuesto ya enviado (con la constancia, si se pide). */
  async renderizar(
    presupuestoId: string,
    aceptacion?: PresupuestoParaPdf['aceptacion'],
  ): Promise<Buffer> {
    const p = await cargar(this.prisma, presupuestoId);
    if (!p.enviadoEn || !p.venceEn) throw new ErrorNegocio('NO_ENCONTRADO');
    const cliente = await this.prisma.cliente.findUniqueOrThrow({
      where: { id: p.clienteId },
      select: { nombre: true, apellido: true, razonSocial: true },
    });
    const a = await this.firma();
    const html = plantillaOscura(
      paraPdf(vistaCliente(p, { ahora: this.reloj.ahora() }), {
        aceptacion,
        cliente:
          cliente.razonSocial ?? `${cliente.nombre} ${cliente.apellido}`.trim(),
        firma: a ? `Arq. ${a.nombre} ${a.apellido}`.trim() : 'Innovarq',
        firmaImagen: await this.firmaImagen(a?.firmaKey),
        emitidoEn: p.enviadoEn,
        venceEn: p.venceEn,
      }),
    );
    return Buffer.from(await this.generador.generar(html));
  }

  /** CA-15.3: constancia de la aceptación, archivada con el presupuesto; idempotente. */
  async constancia(aceptacionId: string): Promise<void> {
    const a = await this.prisma.aceptacion.findUnique({
      where: { id: aceptacionId },
      include: {
        presupuesto: {
          select: { numero: true, version: true, partidas: true },
        },
      },
    });
    if (!a || a.pdfKey) return;
    const titulos = a.presupuesto.partidas
      .filter((x) => a.partidaIds.includes(x.id))
      .sort((x, y) => x.numero - y.numero)
      .map((x) => x.titulo);
    const archivo = await this.archivos.registrar({
      entidad: 'presupuesto',
      entidadId: a.presupuestoId,
      nombre: `Constancia ${codigoDe(a.presupuesto)}.pdf`,
      mime: 'application/pdf',
      contenido: await this.renderizar(a.presupuestoId, {
        fecha: a.createdAt,
        ip: a.ip,
        userAgent: a.userAgent,
        partidas: titulos,
      }),
      subidoPorId: a.usuarioId ?? (await this.firmaId()),
    });
    await this.prisma.aceptacion.update({
      where: { id: aceptacionId },
      data: { pdfKey: archivo.storageKey },
    });
  }

  /** Quien sube la constancia de una aceptación anónima: la Arquitecta. */
  private async firmaId() {
    const a = await this.prisma.usuario.findFirstOrThrow({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      select: { id: true },
    });
    return a.id;
  }

  /** Genera y archiva el PDF en la carpeta del cliente; idempotente. */
  async archivar(presupuestoId: string, usuarioId: string): Promise<void> {
    const p = await this.prisma.presupuesto.findUnique({
      where: { id: presupuestoId },
      select: { pdfKey: true, numero: true, version: true },
    });
    if (!p || p.pdfKey) return;
    const archivo = await this.archivos.registrar({
      entidad: 'presupuesto',
      entidadId: presupuestoId,
      nombre: `${codigoDe(p)}.pdf`,
      mime: 'application/pdf',
      contenido: await this.renderizar(presupuestoId),
      subidoPorId: usuarioId,
    });
    await this.prisma.presupuesto.update({
      where: { id: presupuestoId },
      data: { pdfKey: archivo.storageKey },
    });
  }

  /**
   * El PDF archivado. Mientras el trabajo lo genera se renderiza en el momento,
   * sin archivarlo (el archivo lo deja el trabajo, una sola vez).
   */
  async descargar(presupuestoId: string) {
    const p = await this.prisma.presupuesto.findUnique({
      where: { id: presupuestoId },
      select: { pdfKey: true, numero: true, version: true, enviadoEn: true },
    });
    if (!p?.enviadoEn) throw new ErrorNegocio('NO_ENCONTRADO');
    return {
      nombre: `${codigoDe(p)}.pdf`,
      contenido: p.pdfKey
        ? await this.almacenamiento.descargar(p.pdfKey)
        : await this.renderizar(presupuestoId),
    };
  }
}
