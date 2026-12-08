import type { DatosFiscales } from './validacion/documento.js';
/**
 * Puertos de la spec 001 (plan §6.1). El token de inyección es el nombre del
 * puerto; las specs posteriores reemplazan las implementaciones por defecto.
 */

export const NOTIFICADOR = 'NotificadorPort';
export const RELOJ = 'RelojPort';
export const VERIFICADOR_GOOGLE = 'VerificadorGooglePort';
export const PRESUPUESTO_ACEPTADO = 'PresupuestoAceptadoPort';
export const CLIENTES = 'ClientesPort';
export const LEGAJOS = 'LegajosPort';
export const TAREAS_ABIERTAS = 'TareasAbiertasPort';
export const ALMACENAMIENTO = 'AlmacenamientoPort';
export const FOTOS_EXTERNAS = 'FotosExternasPort';

export type TipoMensaje =
  | 'INVITACION'
  | 'RECUPERACION'
  | 'CODIGO_DOSFA'
  | 'DOSFA_RESETEADO'
  | 'PERMISO_CAMBIADO'
  | 'SOLICITUD_SOPORTE'
  | 'ARQUITECTA_TRANSFERIDA';

export type Mensaje = {
  tipo: TipoMensaje;
  para: string;
  datos: Record<string, unknown>;
};

export interface NotificadorPort {
  enviar(mensaje: Mensaje): Promise<void>;
}

export interface RelojPort {
  ahora(): Date;
}

export type PerfilGoogle = {
  sub: string;
  email: string;
  emailVerificado: boolean;
  nombre: string;
  apellido: string;
  foto?: string;
};

export interface VerificadorGooglePort {
  /** Valida el id_token; lanza si es inválido. */
  verificar(idToken: string): Promise<PerfilGoogle>;
}

/** Spec 003: link del presupuesto aceptado. */
export interface PresupuestoAceptadoPort {
  resolver(token: string): Promise<{ presupuestoId: string } | null>;
  vincularCuenta(presupuestoId: string, usuarioId: string): Promise<void>;
}

/** Spec 002: ficha del cliente. */
export interface ClientesPort {
  crearOVincular(datos: {
    usuarioId: string;
    presupuestoId: string;
    telefono?: string;
    datosFiscales?: DatosFiscales;
  }): Promise<{ clienteId: string }>;
}

/** Spec 010: legajo del contratista. */
export interface LegajosPort {
  crearVacio(usuarioId: string): Promise<void>;
}

export type TareaAbierta = { id: string; titulo: string; estado: string };

/** Spec 007: tareas en Asignada, Aceptada, En curso, Bloqueada, En revisión o Con correcciones. */
export interface TareasAbiertasPort {
  deContratista(usuarioId: string): Promise<TareaAbierta[]>;
}

/** Spec 002 (módulo común `almacenamiento`), Constitución IX. */
export interface AlmacenamientoPort {
  guardar(archivo: {
    nombre: string;
    tipo: string;
    contenido: Buffer;
  }): Promise<{ key: string }>;
}

/** T045: descarga la foto de perfil de Google; null si no se pudo o no es válida. */
export interface FotosExternasPort {
  descargar(url: string): Promise<{ contenido: Buffer; tipo: string } | null>;
}
