import type { Prisma } from '../generated/prisma/client.js';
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
export const PRESUPUESTOS_DE_CLIENTE = 'PresupuestosDeClientePort';
export const OBRAS_DE_CLIENTE = 'ObrasDeClientePort';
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
  | 'ARQUITECTA_TRANSFERIDA'
  // Spec 002
  | 'CITA_CONFIRMACION'
  | 'CITA_RECORDATORIO'
  | 'GOOGLE_CALENDAR_RECONECTAR'
  // Spec 003
  | 'PRESUPUESTO_ENVIADO'
  | 'PRESUPUESTO_RECORDATORIO'
  | 'PRESUPUESTO_NO_ABIERTO'
  | 'PRESUPUESTO_ACEPTADO'
  | 'PRESUPUESTO_CAMBIOS_SOLICITADOS'
  | 'PRESUPUESTO_PEDIDO_ACTUALIZACION'
  | 'PRESUPUESTO_VENCIDO'
  // Spec 004
  | 'CUOTA_HABILITADA'
  | 'COMPROBANTE_SUBIDO'
  | 'COMPROBANTE_RECHAZADO'
  | 'PAGO_VALIDADO'
  | 'PLAN_MODIFICADO'
  | 'CUOTA_RECORDATORIO'
  | 'CUOTA_VENCIDA'
  | 'ALERTA_EJECUTADO'
  // Spec 005
  | 'OBRA_ASIGNADA'
  | 'CHECKLIST_RECORDATORIO'
  | 'OBRA_INICIADA'
  | 'OBRA_SUSPENDIDA'
  | 'OBRA_REANUDADA'
  | 'OBRA_CANCELADA'
  | 'LIQUIDACION_CANCELACION'
  | 'DEVOLUCION_REGISTRADA'
  // Spec 006
  | 'TAREA_POR_INICIAR'
  | 'TAREA_ATRASADA'
  | 'TAREA_POR_VENCER'
  | 'TAREAS_REPROGRAMADAS'
  | 'FIN_ESTIMADO_CAMBIADO'
  | 'CONFLICTO_CRONOGRAMA'
  // Spec 007
  | 'TAREA_ASIGNADA'
  | 'TAREA_RECORDATORIO'
  | 'TAREA_SIN_RESPUESTA'
  | 'TAREA_ACEPTADA'
  | 'TAREA_RECHAZADA'
  | 'TAREA_EN_REVISION'
  | 'TAREA_APROBADA'
  | 'TAREA_A_PAGAR'
  | 'AVANCE_OBRA'
  | 'TAREA_CON_CORRECCIONES'
  | 'TAREA_BLOQUEADA'
  | 'TAREA_DESBLOQUEADA'
  | 'TAREA_REASIGNADA'
  | 'TAREA_RETIRADA'
  // Spec 008
  | 'DISENO_POR_LIBERAR'
  | 'DISENO_DEVUELTO'
  | 'DISENO_PUBLICADO'
  | 'DISENO_LISTO_PARA_APROBAR'
  | 'DISENO_OBSERVACION'
  | 'DISENO_OBSERVACION_DEVUELTA'
  | 'DISENO_AMBIENTE_APROBADO'
  | 'DISENO_REABIERTO'
  | 'DISENO_CERRADO'
  | 'DISENO_RECORDATORIO'
  | 'DISENO_SIN_RESPUESTA'
  // Spec 009
  | 'PEDIDOS_MATERIAL_NUEVOS'
  | 'PEDIDO_MATERIAL_RECHAZADO'
  | 'ENTREGA_PROGRAMADA'
  | 'ENTREGA_REPROGRAMADA'
  | 'ENTREGA_CON_FALTANTES'
  | 'ENTREGA_CANCELADA'
  | 'COMPRA_DIRECTA_REGISTRADA'
  // Spec 010
  | 'DOCUMENTO_POR_VENCER'
  | 'DOCUMENTO_VENCE_HOY'
  | 'CONTRATISTA_NO_HABILITADO'
  | 'CAMBIO_CBU_PENDIENTE'
  | 'CAMBIO_CBU_CONFIRMADO'
  | 'CAMBIO_CBU_RECHAZADO'
  | 'PAGO_CONTRATISTA_REGISTRADO'
  // Spec 011
  | 'GASTO_CAJA_CHICA_RECHAZADO'
  | 'REINTEGRO_CAJA_CHICA_REGISTRADO'
  // Spec 012
  | 'SOLICITUD_GASTO_CLIENTE'
  | 'GASTO_CLIENTE_POR_ACEPTAR'
  | 'RESPUESTA_GASTO_CLIENTE'
  | 'COMPROBANTE_CUENTA_SUBIDO'
  | 'COMPROBANTE_CUENTA_RECHAZADO'
  | 'PAGO_CUENTA_VALIDADO'
  | 'DEVOLUCION_CUENTA_REGISTRADA'
  | 'REPOSICION_FONDO_CLIENTE'
  // Spec 013
  | 'SELECCION_ENVIADA'
  | 'SELECCION_RECORDATORIO'
  | 'SELECCION_VENCIDA'
  | 'SELECCION_ELEGIDA'
  | 'SELECCION_REABIERTA'
  | 'COMENTARIO_SELECCION'
  | 'VISITA_COMPRAS_AGENDADA'
  | 'VISITA_COMPRAS_MODIFICADA'
  | 'VISITA_COMPRAS_CANCELADA'
  | 'VISITA_COMPRAS_RECORDATORIO'
  | 'VENTA_PARA_PAGAR'
  | 'COMPROBANTE_VENTA_SUBIDO'
  | 'COMPROBANTE_VENTA_RECHAZADO'
  | 'PAGO_VENTA_VALIDADO'
  // Spec 014
  | 'ENCARGO_EN_FABRICACION'
  | 'ENTREGA_ENCARGO_REPROGRAMADA'
  | 'ENCARGO_ENTREGADO'
  // Spec 015
  | 'INCIDENCIA_CRITICA'
  | 'INCIDENCIA_ALTA'
  | 'INCIDENCIA_ASIGNADA'
  | 'INCIDENCIA_RESUELTA'
  | 'INCIDENCIA_REABIERTA'
  | 'RECLAMO_CERRADO'
  // N-009: a Sistema
  | 'EVENTO_DESCARTADO';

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

export type PresupuestoResuelto = {
  presupuestoId: string;
  /** Ficha del cliente del presupuesto (spec 002, CA-1.4). */
  clienteId?: string;
};

/** Spec 003: link del presupuesto aceptado. */
export interface PresupuestoAceptadoPort {
  resolver(token: string): Promise<PresupuestoResuelto | null>;
  vincularCuenta(presupuestoId: string, usuarioId: string): Promise<void>;
}

export type Prellenado = {
  nombre?: string;
  apellido?: string;
  email?: string;
  telefono?: string;
  datosFiscales: Partial<DatosFiscales>;
};

/** Spec 002: ficha del cliente. */
export interface ClientesPort {
  /**
   * Vincula la cuenta a la ficha del presupuesto (o a una Potencial con su
   * email) y la pasa a Activo; si no hay, crea la ficha Activo (CA-1.4).
   */
  crearOVincular(datos: {
    usuarioId: string;
    presupuestoId: string;
    clienteId?: string;
    telefono?: string;
    datosFiscales?: DatosFiscales;
  }): Promise<{ clienteId: string }>;
  /** Datos de la ficha para que el cliente los confirme al crear la cuenta. */
  prellenado(clienteId: string): Promise<Prellenado>;
}

/** Presupuesto o obra en la ficha y la línea de tiempo del cliente (002/CA-2.1). */
export type HitoDeCliente = {
  id: string;
  fecha: Date;
  estado: string;
  /** Presupuestos: versión vigente. */
  version?: number;
  titulo: string;
};

/** Spec 003: presupuestos de un cliente. Hasta entonces, ninguno. */
export interface PresupuestosDeClientePort {
  deCliente(clienteId: string): Promise<HitoDeCliente[]>;
}

/** Spec 005: obras de un cliente. Hasta entonces, ninguna. */
export interface ObrasDeClientePort {
  deCliente(clienteId: string): Promise<HitoDeCliente[]>;
}

/** Spec 010: legajo del contratista o del diseñador (regla 4, CA-7.2). */
export interface LegajosPort {
  /** Legajo vacío al dar el alta (contratista y diseñador); idempotente. */
  crearVacio(usuarioId: string): Promise<void>;
  /**
   * En la transacción de la baja: revoca su credencial y las de sus ayudantes,
   * auditado a nombre de `autorId` (quien da la baja).
   */
  alDarDeBaja(
    usuarioId: string,
    tx: Prisma.TransactionClient,
    autorId?: string,
  ): Promise<void>;
}

export type TareaAbierta = { id: string; titulo: string; estado: string };

/** Spec 007: tareas en Asignada, Aceptada, En curso, Bloqueada, En revisión o Con correcciones. */
export interface TareasAbiertasPort {
  deContratista(usuarioId: string): Promise<TareaAbierta[]>;
}

/** N-041: `descargar` y `abrir` la tiran si la key ya no está en el almacenamiento. */
export class ArchivoAusente extends Error {
  constructor() {
    super('El archivo no está en el almacenamiento');
    this.name = 'ArchivoAusente';
  }
}

/** Spec 002 (módulo común `almacenamiento`), Constitución IX. */
export interface AlmacenamientoPort {
  /** `carpeta`: agrupa los archivos (en Drive, una carpeta por cliente u obra). */
  guardar(archivo: {
    nombre: string;
    tipo: string;
    contenido: Buffer;
    carpeta?: string;
  }): Promise<{ key: string }>;
  /** Tira `ArchivoAusente` si no existe. */
  descargar(key: string): Promise<Buffer>;
  /** 008: guarda un archivo del disco sin cargarlo en memoria (modelos de 200 MB). */
  guardarDesdeRuta(archivo: {
    nombre: string;
    tipo: string;
    ruta: string;
    carpeta?: string;
  }): Promise<{ key: string }>;
  /** 008: lectura en stream para las descargas grandes; `ArchivoAusente` si no existe. */
  abrir(key: string): Promise<NodeJS.ReadableStream>;
  /** No falla si ya no existe. */
  borrar(key: string): Promise<void>;
  /** Pasa el archivo a otra carpeta; la key puede cambiar. */
  mover(key: string, carpeta: string): Promise<{ key: string }>;
}

/** T045: descarga la foto de perfil de Google; null si no se pudo o no es válida. */
export interface FotosExternasPort {
  descargar(url: string): Promise<{ contenido: Buffer; tipo: string } | null>;
}
