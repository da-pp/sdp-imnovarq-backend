import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
// Dobles de los puertos de la spec 001 (plan §6.1). El token de inyección de
// cada puerto es su nombre; la implementación real se registra con ese token.

import { randomUUID } from 'node:crypto';
import { ArchivoAusente } from '../../../src/common/puertos.js';
export const PUERTOS = {
  notificador: 'NotificadorPort',
  reloj: 'RelojPort',
  google: 'VerificadorGooglePort',
  presupuestos: 'PresupuestoAceptadoPort',
  clientes: 'ClientesPort',
  legajos: 'LegajosPort',
  tareasAbiertas: 'TareasAbiertasPort',
  almacenamiento: 'AlmacenamientoPort',
  fotos: 'FotosExternasPort',
  calendario: 'CalendarioGooglePort',
} as const;

export type TipoMensaje =
  | 'INVITACION' // datos.token: activación (72 h)
  | 'RECUPERACION' // datos.token: restablecer (1 h)
  | 'CODIGO_DOSFA' // datos.codigo
  | 'DOSFA_RESETEADO'
  | 'PERMISO_CAMBIADO' // datos.cambios: [{ perfil, recurso, accion, antes, despues }], datos.por
  | 'SOLICITUD_SOPORTE' // datos.solicitudId, datos.motivo
  | 'ARQUITECTA_TRANSFERIDA' // datos.rol: ENTRANTE | SALIENTE, datos.nueva
  | 'CITA_CONFIRMACION' // spec 002: datos.citaId, datos.inicio, datos.lugar
  | 'CITA_RECORDATORIO' // spec 002: datos.citaId, datos.inicio, datos.lugar
  | 'GOOGLE_CALENDAR_RECONECTAR' // spec 002 (CA-4.8)
  // Spec 003 (plan §6)
  | 'PRESUPUESTO_ENVIADO' // al cliente: datos.link, datos.codigo, datos.venceEn
  | 'PRESUPUESTO_RECORDATORIO' // al cliente, 2 días antes de vencer: datos.link
  | 'PRESUPUESTO_NO_ABIERTO' // a la Arquitecta, 2 días antes: datos.presupuestoId
  | 'PRESUPUESTO_ACEPTADO' // a la Arquitecta: datos.presupuestoId, datos.codigo
  | 'PRESUPUESTO_CAMBIOS_SOLICITADOS' // a la Arquitecta: datos.comentario
  | 'PRESUPUESTO_PEDIDO_ACTUALIZACION' // a la Arquitecta, desde un link vencido
  | 'PRESUPUESTO_VENCIDO' // a la Arquitecta: datos.presupuestoId
  // Spec 004
  | 'CUOTA_HABILITADA' // al cliente: datos.cuotaId
  | 'COMPROBANTE_SUBIDO' // a Administración: datos.comprobanteId
  | 'COMPROBANTE_RECHAZADO' // a quien lo subió: datos.comprobanteId, motivo
  | 'PAGO_VALIDADO' // al cliente y a la Arquitecta: datos.cuotaId
  | 'PLAN_MODIFICADO' // al cliente y a Administración: datos.presupuestoId, version, detalle
  | 'CUOTA_RECORDATORIO' // al cliente: datos.cuotaId, cuando (PREVIO, DIA o MANUAL)
  | 'CUOTA_VENCIDA' // a Administración: datos.cuotaId
  | 'ALERTA_EJECUTADO' // a la Arquitecta: datos.presupuestoId, pagadoPct, ejecutadoPct
  | 'OBRA_ASIGNADA' // a quien se suma al equipo: datos.obraId, nombre, rol
  | 'CHECKLIST_RECORDATORIO' // al cliente: datos.obraId, cuando (PREVIO o DIA), items
  | 'OBRA_INICIADA' // a cliente, diseñador y contratistas: datos.obraId
  | 'OBRA_SUSPENDIDA' // a todos; al cliente, el motivo solo si es visible
  | 'OBRA_REANUDADA' // a todos: datos.obraId
  | 'OBRA_CANCELADA' // a todos: datos.obraId, motivo (al cliente)
  | 'LIQUIDACION_CANCELACION' // a Administración: datos.obraId
  | 'DEVOLUCION_REGISTRADA' // al titular: datos.devolucionId, numero, monto, moneda, nombre
  | 'TAREA_POR_INICIAR' // al contratista: datos.tareaId, tarea, obra, fecha, turno
  | 'TAREA_ATRASADA' // a la Arquitecta: datos.tareaId, tarea, obra, obraId, fecha
  | 'TAREA_POR_VENCER' // a la Arquitecta: datos.tareaId, tarea, obra, obraId, fecha
  | 'TAREAS_REPROGRAMADAS' // al contratista: datos.obra, tareas[{titulo, inicio, fin}]
  | 'FIN_ESTIMADO_CAMBIADO' // al cliente: datos.obra, finAnterior, finNuevo, motivo
  | 'CONFLICTO_CRONOGRAMA' // a la Arquitecta: datos.obra, obraId, conflictos[]
  // Spec 007
  | 'TAREA_ASIGNADA' // al contratista: datos.obra, obraId, tareas[{tareaId, titulo, inicio, fin}]
  | 'TAREA_RECORDATORIO' // al contratista, a las 24 h sin respuesta: datos.tareaId, tarea, obra
  | 'TAREA_SIN_RESPUESTA' // a la Arquitecta: datos.tareaId, tarea, obra, obraId, contratista
  | 'TAREA_ACEPTADA' // a la Arquitecta: datos.tareaId, tarea, obra, obraId, contratista
  | 'TAREA_RECHAZADA' // a la Arquitecta: datos.tareaId, tarea, obra, obraId, contratista, motivo
  | 'TAREA_EN_REVISION' // a la Arquitecta: datos.tareaId, tarea, obra, obraId, contratista
  | 'TAREA_APROBADA' // al contratista: datos.tareaId, tarea, obra
  | 'TAREA_A_PAGAR' // a Administración: datos.tareaId, tarea, obra, contratista, monto
  | 'AVANCE_OBRA' // al cliente: datos.obra, obraId, avance, fotos (sin tarea ni monto)
  | 'TAREA_CON_CORRECCIONES' // al contratista: datos.tareaId, tarea, obra, comentario
  | 'TAREA_BLOQUEADA' // a la Arquitecta: datos.tareaId, tarea, obra, obraId, motivo
  | 'TAREA_DESBLOQUEADA' // al contratista: datos.tareaId, tarea, obra
  | 'TAREA_REASIGNADA' // al nuevo contratista: datos.tareaId, tarea, obra
  | 'TAREA_RETIRADA' // al anterior: datos.tarea, obra, motivo
  // Spec 008: datos.obra, obraId, ambiente, numero (y marcador o comentario)
  | 'DISENO_POR_LIBERAR' // a la Arquitecta
  | 'DISENO_DEVUELTO' // al Diseñador, con comentario
  | 'DISENO_PUBLICADO' // al cliente
  | 'DISENO_LISTO_PARA_APROBAR' // al cliente
  | 'DISENO_OBSERVACION' // al Diseñador, con marcador
  | 'DISENO_OBSERVACION_DEVUELTA' // al Diseñador, con marcador y comentario
  | 'DISENO_AMBIENTE_APROBADO' // a Arq y Dis
  | 'DISENO_REABIERTO' // al Diseñador y al cliente (paraCliente)
  | 'DISENO_CERRADO' // a Arq y Dis
  | 'DISENO_RECORDATORIO' // al cliente
  | 'DISENO_SIN_RESPUESTA' // a la Arquitecta
  // Spec 009
  | 'PEDIDOS_MATERIAL_NUEVOS' // a la Arquitecta, uno por lote
  | 'PEDIDO_MATERIAL_RECHAZADO' // al contratista
  | 'ENTREGA_PROGRAMADA' // al receptor y a los contratistas de los pedidos
  | 'ENTREGA_REPROGRAMADA'
  | 'ENTREGA_CON_FALTANTES' // a la Arquitecta
  | 'ENTREGA_CANCELADA'
  | 'COMPRA_DIRECTA_REGISTRADA' // a la Arquitecta
  // Spec 010 (datos sin DNI, CUIT ni CBU; el CBU nuevo, enmascarado)
  | 'DOCUMENTO_POR_VENCER' // a Adm y Arq: documento, persona, vencimiento, dias, legajoId
  | 'DOCUMENTO_VENCE_HOY' // a Adm y Arq: documento, persona, vencimiento, legajoId
  | 'CONTRATISTA_NO_HABILITADO' // a la Arquitecta: contratista, documento, legajoId, tareas[{obra, tarea, inicio}]
  | 'CAMBIO_CBU_PENDIENTE' // a Adm: titular, cuentaNueva (enmascarada), legajoId, cambioId
  | 'CAMBIO_CBU_CONFIRMADO' // al titular: legajoId, cambioId
  | 'CAMBIO_CBU_RECHAZADO' // al titular: legajoId, cambioId, motivo
  | 'PAGO_CONTRATISTA_REGISTRADO' // al contratista: pagoId, monto, medio, fecha, tareas (sin CBU)
  | 'GASTO_CAJA_CHICA_RECHAZADO' // al que lo cargó: gastoId, obraId, obra, concepto, monto, motivo
  | 'REINTEGRO_CAJA_CHICA_REGISTRADO' // al responsable: reintegroId, obraId, obra, monto, medio, fecha, gastos
  | 'SOLICITUD_GASTO_CLIENTE' // al titular: solicitudId, obraId, obra, concepto, proveedor?, montoEstimado, moneda
  | 'GASTO_CLIENTE_POR_ACEPTAR' // al titular: gastoId, obraId, obra, concepto, proveedor, monto, moneda
  | 'RESPUESTA_GASTO_CLIENTE' // a la Arquitecta: tipo, id, obraId, obra, cliente, resultado, concepto, monto, moneda, motivo?
  | 'COMPROBANTE_CUENTA_SUBIDO' // a Administración: movimientoId, obraId, obra, cliente, tipo, monto, moneda
  | 'COMPROBANTE_CUENTA_RECHAZADO' // a quien lo subió y al titular: movimientoId, obraId, obra, tipo, monto, moneda, motivo
  | 'PAGO_CUENTA_VALIDADO' // a quien lo subió y al titular: movimientoId, obraId, obra, tipo, monto, moneda, recibo
  | 'DEVOLUCION_CUENTA_REGISTRADA' // al titular: movimientoId, obraId, obra, monto, moneda, medio, fecha
  | 'REPOSICION_FONDO_CLIENTE' // al titular: cuentaId, obraId, obra, saldo, minimo, moneda
  | 'SELECCION_ENVIADA' // al titular: seleccionId, obraId, obra, titulo, ubicacion, fechaLimite
  | 'SELECCION_RECORDATORIO' // al titular: seleccionId, obraId, obra, titulo, fechaLimite
  | 'SELECCION_VENCIDA' // a la Arquitecta: seleccionId, obraId, obra, titulo, fechaLimite
  | 'SELECCION_ELEGIDA' // a la Arquitecta: seleccionId, obraId, obra, cliente, titulo, opcion
  | 'SELECCION_REABIERTA' // al titular: seleccionId, obraId, obra, titulo, motivo
  | 'COMENTARIO_SELECCION' // a la otra parte: seleccionId, obraId, obra, titulo, autor, texto, destino (CLIENTE | ESTUDIO)
  | 'VISITA_COMPRAS_AGENDADA' // al titular: visitaId, obraId, obra, inicio, lugar, lista
  | 'VISITA_COMPRAS_MODIFICADA' // al titular: visitaId, obraId, obra, inicio, lugar, lista
  | 'VISITA_COMPRAS_CANCELADA' // al titular: visitaId, obraId, obra, inicio, lugar, motivo
  | 'VISITA_COMPRAS_RECORDATORIO' // al titular: visitaId, obraId, obra, inicio, lugar, lista
  | 'VENTA_PARA_PAGAR' // al titular: ventaId, obraId, obra, descripcion, total
  | 'COMPROBANTE_VENTA_SUBIDO' // a Administración: pagoId, ventaId, obraId, obra, cliente, descripcion, total
  | 'COMPROBANTE_VENTA_RECHAZADO' // a quien lo subió y al titular: pagoId, ventaId, obraId, obra, descripcion, total, motivo
  | 'PAGO_VENTA_VALIDADO' // a quien lo subió y al titular: pagoId, ventaId, obraId, obra, descripcion, total, recibo
  | 'ENCARGO_EN_FABRICACION' // al titular: encargoId, obraId, obra, titulo, fechaEstimada (null = a confirmar)
  | 'ENTREGA_ENCARGO_REPROGRAMADA' // al titular, contratistas de la instalación, Arquitecta y Administración: encargoId, obraId, obra, titulo, fechaAnterior, fechaNueva, motivo, destino (CLIENTE | ESTUDIO | CONTRATISTA)
  | 'ENCARGO_ENTREGADO' // a la Arquitecta y contratistas de la instalación: encargoId, obraId, obra, titulo, fecha, destino (ESTUDIO | CONTRATISTA)
  | 'INCIDENCIA_CRITICA' // a cada Arquitecta activa: incidenciaId, obraId, obra, tipo, descripcion, suspender (obra EN_CURSO: enlace ?suspender=1)
  | 'INCIDENCIA_ALTA' // a cada Arquitecta activa: incidenciaId, obraId, obra, tipo, descripcion
  | 'INCIDENCIA_ASIGNADA' // al responsable: incidenciaId, obraId, obra, tipo, descripcion, comentario
  | 'INCIDENCIA_RESUELTA' // a la Arquitecta: incidenciaId, obraId, obra, tipo, descripcion, responsable, comentario
  | 'INCIDENCIA_REABIERTA' // al responsable: incidenciaId, obraId, obra, tipo, descripcion, motivo
  | 'RECLAMO_CERRADO' // al titular: incidenciaId, obraId, obra, descripcion, comentario (solo el visible)
  | 'EVENTO_DESCARTADO'; // a Sistema: datos.id, topico, clave, error, comando

export type Mensaje = {
  tipo: TipoMensaje;
  para: string;
  datos: Record<string, unknown>;
};

/** NotificadorPort: `enviar(mensaje)`. */
export class NotificadorEnMemoria {
  enviados: Mensaje[] = [];

  async enviar(mensaje: Mensaje): Promise<void> {
    this.enviados.push(mensaje);
  }

  de(para: string, tipo?: TipoMensaje): Mensaje[] {
    return this.enviados.filter(
      (m) =>
        m.para.toLowerCase() === para.toLowerCase() &&
        (!tipo || m.tipo === tipo),
    );
  }

  ultimo(para: string, tipo: TipoMensaje): Mensaje {
    const m = this.de(para, tipo).at(-1);
    if (!m) throw new Error(`No hay mensaje ${tipo} para ${para}`);
    return m;
  }
}

/** RelojPort: `ahora()`. */
export class RelojFalso {
  private desfaseMs = 0;

  ahora(): Date {
    return new Date(Date.now() + this.desfaseMs);
  }

  avanzar(ms: number): void {
    this.desfaseMs += ms;
  }
}

export type PerfilGoogle = {
  sub: string;
  email: string;
  emailVerificado: boolean;
  nombre: string;
  apellido: string;
  foto?: string;
};

/** VerificadorGooglePort: `verificar(idToken)`; rechaza tokens desconocidos. */
export class VerificadorGoogleFalso {
  private tokens = new Map<string, PerfilGoogle>();

  registrar(idToken: string, perfil: PerfilGoogle): void {
    this.tokens.set(idToken, perfil);
  }

  async verificar(idToken: string): Promise<PerfilGoogle> {
    const perfil = this.tokens.get(idToken);
    if (!perfil) throw new Error('id_token inválido');
    return perfil;
  }
}

/**
 * PresupuestoAceptadoPort (spec 003): `resolver(token)` → `{ presupuestoId, clienteId? }`
 * o null; `vincularCuenta(presupuestoId, usuarioId)`. Desde la 002 el presupuesto
 * dice de qué ficha es (`clienteId`), para vincular la cuenta a ella (CA-1.4).
 */
export class PresupuestosFalsos {
  private tokens = new Map<
    string,
    { presupuestoId: string; clienteId?: string }
  >();
  vinculos: { presupuestoId: string; usuarioId: string }[] = [];

  aceptado(token: string, presupuestoId: string, clienteId?: string): void {
    this.tokens.set(token, { presupuestoId, clienteId });
  }

  async resolver(
    token: string,
  ): Promise<{ presupuestoId: string; clienteId?: string } | null> {
    return this.tokens.get(token) ?? null;
  }

  async vincularCuenta(
    presupuestoId: string,
    usuarioId: string,
  ): Promise<void> {
    this.vinculos.push({ presupuestoId, usuarioId });
  }
}

/** ClientesPort (spec 002): `crearOVincular(datos)` → `{ clienteId }`. */
export class ClientesFalsos {
  llamadas: {
    usuarioId: string;
    presupuestoId: string;
    telefono?: string;
    datosFiscales?: Record<string, unknown>;
  }[] = [];

  async crearOVincular(
    datos: ClientesFalsos['llamadas'][number],
  ): Promise<{ clienteId: string }> {
    this.llamadas.push(datos);
    return { clienteId: `cliente-de-${datos.usuarioId}` };
  }
}

/** LegajosPort (spec 010): `crearVacio(usuarioId)` y `alDarDeBaja(usuarioId, tx)`. */
export class LegajosFalsos {
  creados: string[] = [];
  bajas: string[] = [];

  async crearVacio(usuarioId: string): Promise<void> {
    this.creados.push(usuarioId);
  }

  async alDarDeBaja(usuarioId: string): Promise<void> {
    this.bajas.push(usuarioId);
  }
}

export type TareaAbierta = { id: string; titulo: string; estado: string };

/** TareasAbiertasPort (spec 007): `deContratista(usuarioId)`. */
export class TareasAbiertasFalsas {
  private porContratista = new Map<string, TareaAbierta[]>();

  fijar(usuarioId: string, tareas: TareaAbierta[]): void {
    this.porContratista.set(usuarioId, tareas);
  }

  async deContratista(usuarioId: string): Promise<TareaAbierta[]> {
    return this.porContratista.get(usuarioId) ?? [];
  }
}

export type ArchivoGuardado = {
  key: string;
  nombre: string;
  tipo: string;
  tamano: number;
};

/**
 * AlmacenamientoPort: `guardar({ nombre, tipo, contenido })` → `{ key }` (001);
 * `descargar(key)`, `borrar(key)` y `mover(key, destino)` (002, plan §4).
 */
export class AlmacenamientoEnMemoria {
  guardados: ArchivoGuardado[] = [];
  private contenidos = new Map<string, Buffer>();

  async descargar(key: string): Promise<Buffer> {
    const contenido = this.contenidos.get(key);
    if (!contenido) throw new ArchivoAusente();
    return contenido;
  }

  async borrar(key: string): Promise<void> {
    this.contenidos.delete(key);
    this.guardados = this.guardados.filter((g) => g.key !== key);
  }

  async mover(key: string, destino: string): Promise<{ key: string }> {
    const contenido = await this.descargar(key);
    this.contenidos.delete(key);
    this.contenidos.set(destino, contenido);
    for (const g of this.guardados) if (g.key === key) g.key = destino;
    return { key: destino };
  }

  /** 008: como guardar, leyendo el archivo del disco. */
  async guardarDesdeRuta(archivo: {
    nombre: string;
    tipo: string;
    ruta: string;
  }): Promise<{ key: string }> {
    return this.guardar({
      ...archivo,
      contenido: await readFile(archivo.ruta),
    });
  }

  /** 008: lectura en stream. */
  async abrir(key: string): Promise<NodeJS.ReadableStream> {
    return Readable.from([await this.descargar(key)]);
  }

  async guardar(archivo: {
    nombre: string;
    tipo: string;
    contenido: Buffer;
  }): Promise<{ key: string }> {
    // Único entre procesos: los archivos de e2e en paralelo comparten la base (storage_key único).
    const key = `memoria/${randomUUID()}-${archivo.nombre}`;
    this.contenidos.set(key, archivo.contenido);
    this.guardados.push({
      key,
      nombre: archivo.nombre,
      tipo: archivo.tipo,
      tamano: archivo.contenido.length,
    });
    return { key };
  }
}

/**
 * FotosExternasPort (T045): `descargar(url)` → `{ contenido, tipo }` o null.
 * Por defecto devuelve una imagen chica; `fallar(url)` simula una descarga caída.
 */
export class FotosExternasFalsas {
  pedidas: string[] = [];
  private caidas = new Set<string>();

  fallar(url: string): void {
    this.caidas.add(url);
  }

  async descargar(
    url: string,
  ): Promise<{ contenido: Buffer; tipo: string } | null> {
    this.pedidas.push(url);
    if (this.caidas.has(url)) return null;
    return { contenido: Buffer.from('jpeg-de-prueba'), tipo: 'image/jpeg' };
  }
}

export type EventoGoogle = {
  id: string;
  titulo: string;
  inicio: Date;
  fin: Date;
  cancelado: boolean;
};

/**
 * CalendarioGooglePort (spec 002): OAuth y eventos del Google Calendar de una persona.
 * `conectar(codigo)` → `{ refreshToken }`; `crearEvento`, `moverEvento`,
 * `cancelarEvento` y `ocupados` reciben el refresh token; `revocar` lo anota en
 * `revocados`. `caer()` simula Google caído o el acceso revocado: toda llamada lanza.
 */
export class CalendarioGoogleFalso {
  eventos = new Map<string, EventoGoogle & { refreshToken: string }>();
  revocados: string[] = [];
  private bloques: { refreshToken: string; inicio: Date; fin: Date }[] = [];
  private caido = false;

  caer(): void {
    this.caido = true;
  }

  levantar(): void {
    this.caido = false;
  }

  ocupado(refreshToken: string, inicio: Date, fin: Date): void {
    this.bloques.push({ refreshToken, inicio, fin });
  }

  private revisar(): void {
    if (this.caido) throw new Error('Google no responde');
  }

  async conectar(codigo: string): Promise<{ refreshToken: string }> {
    this.revisar();
    return { refreshToken: `refresh-${codigo}` };
  }

  async revocar(refreshToken: string): Promise<void> {
    this.revisar();
    this.revocados.push(refreshToken);
  }

  async crearEvento(
    refreshToken: string,
    evento: { titulo: string; inicio: Date; fin: Date },
  ): Promise<{ id: string }> {
    this.revisar();
    const id = `evento-${this.eventos.size + 1}`;
    this.eventos.set(id, { id, refreshToken, cancelado: false, ...evento });
    return { id };
  }

  async moverEvento(
    refreshToken: string,
    id: string,
    cambio: { inicio: Date; fin: Date },
  ): Promise<void> {
    this.revisar();
    const e = this.eventos.get(id);
    if (!e || e.refreshToken !== refreshToken) throw new Error('evento ajeno');
    Object.assign(e, cambio);
  }

  async cancelarEvento(refreshToken: string, id: string): Promise<void> {
    this.revisar();
    const e = this.eventos.get(id);
    if (!e || e.refreshToken !== refreshToken) throw new Error('evento ajeno');
    e.cancelado = true;
  }

  async ocupados(
    refreshToken: string,
    desde: Date,
    hasta: Date,
  ): Promise<{ inicio: Date; fin: Date }[]> {
    this.revisar();
    return this.bloques
      .filter(
        (b) =>
          b.refreshToken === refreshToken && b.inicio < hasta && b.fin > desde,
      )
      .map(({ inicio, fin }) => ({ inicio, fin }));
  }

  /** Eventos vigentes publicados con un refresh token. */
  de(refreshToken: string): EventoGoogle[] {
    return [...this.eventos.values()].filter(
      (e) => e.refreshToken === refreshToken && !e.cancelado,
    );
  }
}

export function crearDobles() {
  return {
    notificador: new NotificadorEnMemoria(),
    reloj: new RelojFalso(),
    google: new VerificadorGoogleFalso(),
    presupuestos: new PresupuestosFalsos(),
    clientes: new ClientesFalsos(),
    legajos: new LegajosFalsos(),
    tareasAbiertas: new TareasAbiertasFalsas(),
    almacenamiento: new AlmacenamientoEnMemoria(),
    fotos: new FotosExternasFalsas(),
    calendario: new CalendarioGoogleFalso(),
  };
}

export type Dobles = ReturnType<typeof crearDobles>;
