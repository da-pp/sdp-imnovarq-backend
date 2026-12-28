import { StreamableFile } from '@nestjs/common';
import type { Readable } from 'node:stream';

/** Archivo para mostrar en línea (foto, documento), con su tipo y tamaño. */
export const archivoEnLinea = (a: {
  stream: NodeJS.ReadableStream;
  mime: string;
  archivo: { bytes: number };
}) =>
  new StreamableFile(a.stream as Readable, {
    type: a.mime,
    length: a.archivo.bytes,
    disposition: 'inline',
  });
