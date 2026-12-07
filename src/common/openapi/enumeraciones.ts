import { z } from 'zod';
import {
  AccionPermiso,
  EstadoSolicitudSoporte,
  EstadoUsuario,
  MetodoDosFa,
  Perfil,
} from '../../generated/prisma/enums.js';
import { esquema } from './documentar.js';

/** Enumeraciones del dominio, con nombre en el contrato (la web las recibe como tipos). */
export const perfil = esquema('Perfil', z.enum(Perfil));
export const estadoUsuario = esquema('EstadoUsuario', z.enum(EstadoUsuario));
export const metodoDosFa = esquema('MetodoDosFa', z.enum(MetodoDosFa));
export const accionPermiso = esquema('AccionPermiso', z.enum(AccionPermiso));
export const estadoSolicitud = esquema(
  'EstadoSolicitudSoporte',
  z.enum(EstadoSolicitudSoporte),
);

/** Fecha y hora ISO 8601 en UTC, como la serializa la API. */
export const fecha = () => z.iso.datetime();
