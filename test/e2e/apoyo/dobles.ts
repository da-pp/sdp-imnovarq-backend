// Dobles de los puertos de la spec 001 (plan §6.1). El token de inyección de
// cada puerto es su nombre; la implementación real se registra con ese token.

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
} as const;

export type TipoMensaje =
  | 'INVITACION' // datos.token: activación (72 h)
  | 'RECUPERACION' // datos.token: restablecer (1 h)
  | 'CODIGO_DOSFA' // datos.codigo
  | 'DOSFA_RESETEADO'
  | 'PERMISO_CAMBIADO' // datos.cambios: [{ perfil, recurso, accion, antes, despues }], datos.por
  | 'SOLICITUD_SOPORTE' // datos.solicitudId, datos.motivo
  | 'ARQUITECTA_TRANSFERIDA'; // datos.rol: ENTRANTE | SALIENTE, datos.nueva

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
 * PresupuestoAceptadoPort (spec 003): `resolver(token)` → `{ presupuestoId }` o null;
 * `vincularCuenta(presupuestoId, usuarioId)`.
 */
export class PresupuestosFalsos {
  private tokens = new Map<string, string>();
  vinculos: { presupuestoId: string; usuarioId: string }[] = [];

  aceptado(token: string, presupuestoId: string): void {
    this.tokens.set(token, presupuestoId);
  }

  async resolver(token: string): Promise<{ presupuestoId: string } | null> {
    const presupuestoId = this.tokens.get(token);
    return presupuestoId ? { presupuestoId } : null;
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

/** LegajosPort (spec 010): `crearVacio(usuarioId)`. */
export class LegajosFalsos {
  creados: string[] = [];

  async crearVacio(usuarioId: string): Promise<void> {
    this.creados.push(usuarioId);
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

/** AlmacenamientoPort (spec 002): `guardar({ nombre, tipo, contenido })` → `{ key }`. */
export class AlmacenamientoEnMemoria {
  guardados: ArchivoGuardado[] = [];

  async guardar(archivo: {
    nombre: string;
    tipo: string;
    contenido: Buffer;
  }): Promise<{ key: string }> {
    const key = `memoria/${this.guardados.length + 1}-${archivo.nombre}`;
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
  };
}

export type Dobles = ReturnType<typeof crearDobles>;
