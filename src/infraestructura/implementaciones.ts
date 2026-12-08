import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import type {
  AlmacenamientoPort,
  HitoDeCliente,
  LegajosPort,
  ObrasDeClientePort,
  PresupuestosDeClientePort,
  PerfilGoogle,
  PresupuestoAceptadoPort,
  RelojPort,
  TareaAbierta,
  TareasAbiertasPort,
  VerificadorGooglePort,
} from '../common/puertos.js';
import { tipar } from '../config/configuracion.module.js';

@Injectable()
export class RelojSistema implements RelojPort {
  ahora(): Date {
    return new Date();
  }
}

/** Verifica el id_token contra el client id del estudio (D-006). */
@Injectable()
export class VerificadorGoogle implements VerificadorGooglePort {
  private readonly cliente = new OAuth2Client();
  private readonly audiencia: string | undefined;

  constructor(config: ConfigService) {
    this.audiencia = tipar(config).get('GOOGLE_CLIENT_ID', {
      infer: true,
    });
  }

  async verificar(idToken: string): Promise<PerfilGoogle> {
    if (!this.audiencia) throw new Error('GOOGLE_CLIENT_ID no configurado');
    const ticket = await this.cliente.verifyIdToken({
      idToken,
      audience: this.audiencia,
    });
    const p = ticket.getPayload();
    if (!p?.sub || !p.email) throw new Error('id_token sin datos');
    return {
      sub: p.sub,
      email: p.email,
      emailVerificado: p.email_verified === true,
      nombre: p.given_name ?? p.name ?? '',
      apellido: p.family_name ?? '',
      foto: p.picture,
    };
  }
}

/** Hasta la spec 003 no hay links de presupuesto: ninguno resuelve. */
@Injectable()
export class PresupuestosNulos implements PresupuestoAceptadoPort {
  async resolver(): Promise<null> {
    return null;
  }
  async vincularCuenta(): Promise<void> {}
}

/** Hasta las specs 003 y 005 un cliente no tiene presupuestos ni obras. */
@Injectable()
export class SinHitosDeCliente
  implements PresupuestosDeClientePort, ObrasDeClientePort
{
  async deCliente(): Promise<HitoDeCliente[]> {
    return [];
  }
}

/** Hasta la spec 010 no hay legajos. */
@Injectable()
export class LegajosNulos implements LegajosPort {
  async crearVacio(): Promise<void> {}
}

/** Hasta la spec 007 no hay tareas. */
@Injectable()
export class SinTareasAbiertas implements TareasAbiertasPort {
  async deContratista(): Promise<TareaAbierta[]> {
    return [];
  }
}

/** Disco local (VPS) hasta el módulo común de la spec 002. */
@Injectable()
export class AlmacenamientoLocal implements AlmacenamientoPort {
  private readonly raiz: string;

  constructor(config: ConfigService) {
    this.raiz = tipar(config).get('ALMACENAMIENTO_DIR', { infer: true });
  }

  async guardar(archivo: {
    nombre: string;
    contenido: Buffer;
  }): Promise<{ key: string }> {
    const extension = archivo.nombre.includes('.')
      ? archivo.nombre.split('.').pop()
      : 'bin';
    const key = `${randomUUID()}.${extension}`;
    await mkdir(this.raiz, { recursive: true });
    await writeFile(join(this.raiz, key), archivo.contenido);
    return { key };
  }
}
