import { Inject, Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import {
  ALMACENAMIENTO,
  type AlmacenamientoPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { GeneradorPdf } from '../../../workers/pdf/generador-pdf.js';
import { plantillaOscura } from '../../../workers/pdf/plantillas/oscura.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { cargar, codigoDe } from '../carga.js';
import { vistaCliente } from '../vistas/cliente.js';
import { paraPdf } from './pdf.js';

/** PDF de la versión enviada (CA-12.1, CA-12.4): plantilla Oscura, vista Cliente. */
@Injectable()
export class DocumentoService {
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
      select: { nombre: true, apellido: true, email: true },
    });
    return a;
  }

  /** Renderiza el PDF de un presupuesto ya enviado. */
  async renderizar(presupuestoId: string): Promise<Buffer> {
    const p = await cargar(this.prisma, presupuestoId);
    if (!p.enviadoEn || !p.venceEn) throw new ErrorNegocio('NO_ENCONTRADO');
    const cliente = await this.prisma.cliente.findUniqueOrThrow({
      where: { id: p.clienteId },
      select: { nombre: true, apellido: true, razonSocial: true },
    });
    const a = await this.firma();
    const html = plantillaOscura(
      paraPdf(vistaCliente(p, { ahora: this.reloj.ahora() }), {
        cliente:
          cliente.razonSocial ?? `${cliente.nombre} ${cliente.apellido}`.trim(),
        firma: a ? `Arq. ${a.nombre} ${a.apellido}`.trim() : 'Innovarq',
        emitidoEn: p.enviadoEn,
        venceEn: p.venceEn,
      }),
    );
    return Buffer.from(await this.generador.generar(html));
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

  /** El PDF archivado; 404 mientras se genera. */
  async descargar(presupuestoId: string) {
    const p = await this.prisma.presupuesto.findUnique({
      where: { id: presupuestoId },
      select: { pdfKey: true, numero: true, version: true },
    });
    if (!p?.pdfKey) throw new ErrorNegocio('NO_ENCONTRADO');
    return {
      nombre: `${codigoDe(p)}.pdf`,
      contenido: await this.almacenamiento.descargar(p.pdfKey),
    };
  }
}
