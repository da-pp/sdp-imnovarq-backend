import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import type { ContextoPeticion } from '../../common/contexto.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';

/** Acciones registradas (plan §6.1). */
export type AccionAuditoria =
  | 'LOGIN'
  | 'LOGIN_FALLIDO'
  | 'LOGOUT'
  | 'DOSFA_CONFIGURADO'
  | 'DOSFA_RESETEADO'
  | 'USUARIO_ALTA'
  | 'USUARIO_BLOQUEO'
  | 'USUARIO_DESBLOQUEO'
  | 'USUARIO_BAJA'
  | 'PERMISO_CAMBIADO'
  | 'SOPORTE_ACCESO'
  | 'SOPORTE_SOLICITADA'
  | 'SOPORTE_ACEPTADA'
  | 'SOPORTE_EXPIRADA'
  | 'SOPORTE_RECHAZADA'
  | 'CLIENTE_ALTA'
  | 'GOOGLE_VINCULADO'
  | 'GOOGLE_DESVINCULADO'
  | 'DOSFA_DESACTIVADO'
  | 'DOSFA_FALLIDO'
  | 'CONTRASENA_RESTABLECIDA'
  | 'ARQUITECTA_TRANSFERIDA'
  // Spec 002 (plan §4.1)
  | 'CLIENTE_EDITADO'
  | 'CLIENTE_INACTIVADO'
  | 'CLIENTE_REACTIVADO'
  | 'CLIENTE_VINCULADO'
  | 'CLIENTE_VINCULACION_PENDIENTE'
  | 'CONTACTO_ADICIONAL_ALTA'
  | 'CONTACTO_ADICIONAL_PERMISO'
  | 'CONTACTO_ADICIONAL_REVOCADO'
  | 'CITA_AGENDADA'
  | 'CITA_REALIZADA'
  | 'CITA_CANCELADA'
  | 'CITA_REPROGRAMADA'
  | 'GOOGLE_CALENDAR_CONECTADO'
  | 'GOOGLE_CALENDAR_DESCONECTADO'
  // Spec 003 (plan §4.6)
  | 'RUBRO_CREADO'
  | 'RUBRO_EDITADO'
  | 'ITEM_CATALOGO_CREADO'
  | 'ITEM_CATALOGO_EDITADO'
  | 'ITEM_CATALOGO_INACTIVADO'
  | 'ITEM_CATALOGO_REACTIVADO'
  | 'AUMENTO_MASIVO_APLICADO'
  | 'PLANTILLA_CREADA'
  | 'PLANTILLA_EDITADA'
  | 'CLAUSULA_CREADA'
  | 'CLAUSULA_EDITADA'
  | 'PRESUPUESTO_CREADO'
  | 'PRESUPUESTO_PRECIOS_ACTUALIZADOS'
  | 'PRESUPUESTO_ENVIADO'
  | 'PRESUPUESTO_ACEPTADO'
  | 'PRESUPUESTO_CAMBIOS_SOLICITADOS'
  | 'PRESUPUESTO_VERSION_NUEVA'
  | 'PRESUPUESTO_REGENERADO'
  | 'PRESUPUESTO_ANULADO'
  | 'PRESUPUESTO_VENCIDO'
  | 'PLAN_CONFIRMADO'
  // Spec 004
  | 'PAGO_VALIDADO'
  | 'COMPROBANTE_RECHAZADO'
  | 'PAGO_MANUAL'
  | 'RECIBO_ANULADO'
  | 'HITO_CUMPLIDO'
  | 'PLAN_MODIFICADO'
  | 'CUENTA_BANCARIA_CREADA'
  | 'CUENTA_BANCARIA_EDITADA'
  // Spec 005 (N-017)
  | 'CUOTAS_ANULADAS'
  | 'DEVOLUCION_REGISTRADA'
  // Spec 006
  | 'FERIADO_CREADO'
  | 'FERIADO_EDITADO'
  | 'FERIADO_ELIMINADO'
  | 'HITO_APROBADO'
  | 'LINEA_BASE_CREADA'
  | 'CRONOGRAMA_GENERADO'
  // Spec 007
  | 'TAREA_ASIGNACION_ENVIADA'
  | 'TAREA_REASIGNADA'
  | 'TAREA_APROBADA'
  | 'TAREA_CORRECCIONES'
  | 'TAREA_BLOQUEADA'
  | 'TAREA_DESBLOQUEADA'
  | 'TAREA_MONTO_EDITADO'
  | 'TAREAS_UNIDAS'
  | 'TAREA_DIVIDIDA'
  // Spec 008
  | 'DISENO_V1_LIBERADA'
  | 'DISENO_V1_DEVUELTA'
  | 'DISENO_AMBIENTE_APROBADO'
  | 'DISENO_AMBIENTE_EXCLUIDO'
  | 'DISENO_AMBIENTE_INCLUIDO'
  | 'DISENO_AMBIENTE_REABIERTO'
  // N-009
  // Spec 009
  | 'MATERIALES_CANTIDAD_EDITADA'
  | 'MATERIALES_PEDIDO_APROBADO'
  | 'MATERIALES_PEDIDO_RECHAZADO'
  | 'MATERIALES_COMPRA_REGISTRADA'
  | 'MATERIALES_COMPROBANTE_CAMBIADO'
  | 'MATERIALES_ENTREGA_REPROGRAMADA'
  | 'MATERIALES_ENTREGA_FUERA_REGLAMENTO'
  | 'MATERIALES_ENTREGA_RECIBIDA'
  | 'MATERIALES_INICIO_HABILITADO'
  | 'MATERIALES_ENTREGA_CANCELADA'
  // Spec 010
  | 'LEGAJO_EDITADO'
  | 'LEGAJO_DOCUMENTO_CARGADO'
  | 'AYUDANTE_ALTA'
  | 'AYUDANTE_EDITADO'
  | 'AYUDANTE_BAJA'
  | 'CBU_EDITADO'
  | 'CBU_CAMBIO_SOLICITADO'
  | 'CBU_CAMBIO_CONFIRMADO'
  | 'CBU_CAMBIO_RECHAZADO'
  | 'CREDENCIAL_EMITIDA'
  | 'CREDENCIAL_REVOCADA'
  | 'PAGO_CONTRATISTA_REGISTRADO'
  | 'ANTICIPO_REGISTRADO'
  // Spec 011
  | 'CAJA_CHICA_FONDO_ASIGNADO'
  | 'CAJA_CHICA_FONDO_AMPLIADO'
  | 'CAJA_CHICA_RESPONSABLE_CAMBIADO'
  | 'CAJA_CHICA_GASTO_CARGADO'
  | 'CAJA_CHICA_GASTO_APROBADO'
  | 'CAJA_CHICA_GASTO_RECHAZADO'
  | 'CAJA_CHICA_REINTEGRO_REGISTRADO'
  | 'EVENTO_DESCARTADO';

export type Registro = {
  accion: AccionAuditoria;
  usuarioId?: string | null;
  contexto?: ContextoPeticion;
  entidad?: string;
  entidadId?: string;
  obraId?: string;
  detalle?: Prisma.InputJsonValue;
};

type Cliente =
  Pick<PrismaService, 'registroAuditoria'> | Prisma.TransactionClient;

/** Escritura append-only en registro_auditoria (RF-10). */
@Injectable()
export class AuditoriaService {
  constructor(private readonly prisma: PrismaService) {}

  /** Registra una acción; dentro de una transacción, pasarla como `tx`. */
  async registrar(r: Registro, tx: Cliente = this.prisma): Promise<void> {
    await tx.registroAuditoria.create({
      data: {
        accion: r.accion,
        usuarioId: r.usuarioId ?? null,
        ip: r.contexto?.ip ?? null,
        userAgent: r.contexto?.userAgent ?? null,
        entidad: r.entidad,
        entidadId: r.entidadId,
        obraId: r.obraId,
        detalle: r.detalle,
      },
    });
  }
}
