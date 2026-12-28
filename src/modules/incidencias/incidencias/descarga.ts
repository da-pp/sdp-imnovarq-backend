import { StreamableFile } from '@nestjs/common';
import type { Readable } from 'node:stream';
import { archivoEnLinea } from '../../legajos/descarga.js';

/** Foto en línea; la miniatura no mide lo que el original: va sin Content-Length. */
export const fotoEnLinea = (
  a: {
    stream: NodeJS.ReadableStream;
    mime: string;
    archivo: { bytes: number };
  },
  miniatura: boolean,
) =>
  miniatura
    ? new StreamableFile(a.stream as Readable, {
        type: a.mime,
        disposition: 'inline',
      })
    : archivoEnLinea(a);
