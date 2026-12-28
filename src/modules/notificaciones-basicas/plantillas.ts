import type { Mensaje } from '../../common/puertos.js';

export type Email = { asunto: string; html: string; texto: string };

/** Texto de un dato del mensaje: solo strings y números. */
const txt = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : '';

const escapar = (v: unknown) =>
  txt(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

function email(
  asunto: string,
  parrafos: string[],
  link?: { texto: string; url: string },
): Email {
  const html = [
    ...parrafos.map((p) => `<p>${escapar(p)}</p>`),
    link
      ? `<p><a href="${escapar(link.url)}">${escapar(link.texto)}</a></p>`
      : '',
    '<p>Innovarq</p>',
  ].join('\n');
  const texto = [
    ...parrafos,
    link ? `${link.texto}: ${link.url}` : '',
    'Innovarq',
  ]
    .filter(Boolean)
    .join('\n\n');
  return { asunto, html, texto };
}

/** "2031-03-01" → "01/03/2031" (fechas sin hora, como los vencimientos). */
const fechaDia = (v: unknown) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(txt(v));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};

/** "1250000.50" en ARS → "$ 1.250.000,50"; en USD, "US$". */
const monto = (v: unknown, moneda: unknown) => {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(txt(v));
  if (!m) return txt(v);
  const entero = m[1].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const signo = moneda === 'USD' ? 'US$' : '$';
  return `${signo} ${entero},${(m[2] ?? '').padEnd(2, '0')}`;
};

/** Fecha y hora del estudio (Argentina), por ejemplo 07/12/2026 12:30. */
const fechaHora = (v: unknown) => {
  const d = new Date(txt(v));
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
};

/** Spec 014: el cliente va al portal, el contratista a sus tareas y el estudio a la obra. */
const enlaceEncargo = (d: Record<string, unknown>, webUrl: string) =>
  d.destino === 'CLIENTE'
    ? { texto: 'Ver mis encargos', url: `${webUrl}/mi-obra/encargos` }
    : d.destino === 'CONTRATISTA'
      ? { texto: 'Ver mis tareas', url: `${webUrl}/mis-tareas` }
      : {
          texto: 'Ver el encargo',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/encargos`,
        };

/** Spec 015: textos de los tipos de incidencia (CA-1.2). */
const TIPOS_INCIDENCIA: Record<string, string> = {
  BLOQUEO_TAREA: 'Bloqueo de tarea',
  PROBLEMA_TECNICO: 'Problema técnico',
  RECLAMO_CLIENTE: 'Reclamo del cliente',
  SEGURIDAD_VECINOS: 'Seguridad / vecinos',
};

/** Spec 015: descripción corta para el email (hasta 200 caracteres). */
const corta = (v: unknown) => {
  const s = txt(v);
  return s.length > 200 ? `${s.slice(0, 199)}…` : s;
};

/** Spec 015: detalle de la incidencia en la obra (enlace autenticado, H13). */
const urlIncidencia = (d: Record<string, unknown>, webUrl: string) =>
  `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/incidencias/${encodeURIComponent(txt(d.incidenciaId))}`;

const resumenIncidencia = (d: Record<string, unknown>) =>
  `${TIPOS_INCIDENCIA[txt(d.tipo)] ?? txt(d.tipo)}: ${corta(d.descripcion)}`;

/** Emails mínimos hasta la spec 018 (plan §4, notificación mínima). */
export function plantilla(m: Mensaje, webUrl: string): Email {
  const d = m.datos;
  const enlace = (ruta: string, token: unknown) =>
    `${webUrl}${ruta}?token=${encodeURIComponent(txt(token))}`;
  switch (m.tipo) {
    case 'INVITACION':
      return email(
        'Te invitaron a Innovarq',
        [
          `Hola ${txt(d.nombre)}, el estudio te creó una cuenta.`,
          'El link vence en 72 horas.',
        ],
        { texto: 'Elegir mi contraseña', url: enlace('/activar', d.token) },
      );
    case 'RECUPERACION':
      return email(
        'Recuperar tu contraseña',
        [
          'Pediste cambiar tu contraseña. El link vence en 1 hora.',
          'Si no fuiste vos, ignorá este email.',
        ],
        {
          texto: 'Elegir una contraseña nueva',
          url: enlace('/restablecer', d.token),
        },
      );
    case 'CODIGO_DOSFA':
      return email('Tu código de ingreso', [
        `Tu código es ${txt(d.codigo)}.`,
        'Vence en 5 minutos.',
      ]);
    case 'DOSFA_RESETEADO':
      return email('Se reseteó tu doble factor', [
        'El administrador del sistema reseteó tu doble factor.',
        'En tu próximo ingreso vas a tener que configurarlo de nuevo. Si no lo pediste, avisá al estudio.',
      ]);
    case 'PERMISO_CAMBIADO': {
      const cambios =
        (d.cambios as {
          perfil: string;
          recurso: string;
          accion: string;
          antes: boolean;
          despues: boolean;
        }[]) ?? [];
      const si = (v: boolean) => (v ? 'permitido' : 'denegado');
      return email(
        'Cambiaron permisos de la matriz',
        [
          `Cambio hecho por ${txt(d.porNombre) || 'el administrador del sistema'} el ${fechaHora(d.fecha)}.`,
          ...cambios.map(
            (c) =>
              `${c.perfil} · ${c.recurso} · ${c.accion}: ${si(c.antes)} → ${si(c.despues)}`,
          ),
        ],
        {
          texto: 'Ver en la auditoría',
          url: `${webUrl}/sistema/auditoria?accion=PERMISO_CAMBIADO`,
        },
      );
    }
    case 'ARQUITECTA_TRANSFERIDA':
      return d.rol === 'ENTRANTE'
        ? email(
            'Ahora sos la Arquitecta del estudio en Innovarq',
            [
              'El administrador del sistema te transfirió el rol de Arquitecta.',
              'Cerramos tus sesiones: al volver a entrar vas a configurar el doble factor si todavía no lo tenés.',
            ],
            { texto: 'Ingresar', url: `${webUrl}/login` },
          )
        : email('Transfirieron tu rol de Arquitecta', [
            `El administrador del sistema transfirió el rol de Arquitecta a ${txt(d.nueva)}.`,
            'Tu cuenta ya no tiene acceso. Si no lo esperabas, avisá al estudio.',
          ]);
    case 'CITA_CONFIRMACION':
    case 'CITA_RECORDATORIO': {
      const donde = txt(d.lugar)
        ? `Lugar: ${txt(d.lugar)}`
        : `Es virtual: ${txt(d.link)}`;
      return m.tipo === 'CITA_CONFIRMACION'
        ? email('Tu cita con el estudio', [
            `Hola ${txt(d.nombre)}, te confirmamos la cita del ${fechaHora(d.inicio)}.`,
            donde,
            'Si no podés asistir, avisanos para reprogramarla.',
          ])
        : email('Mañana tenés cita con el estudio', [
            `Hola ${txt(d.nombre)}, te recordamos la cita del ${fechaHora(d.inicio)}.`,
            donde,
          ]);
    }
    case 'GOOGLE_CALENDAR_RECONECTAR':
      return email(
        'Reconectá tu Google Calendar',
        [
          'No pudimos actualizar tu Google Calendar: la conexión falló o se revocó.',
          'La agenda de Innovarq sigue funcionando; reconectá para volver a sincronizar.',
        ],
        { texto: 'Ir a Mi perfil', url: `${webUrl}/perfil` },
      );
    case 'SOLICITUD_SOPORTE':
      return email(
        'Pedido de acceso de soporte',
        [
          `El administrador del sistema pide ver tu cuenta durante 60 minutos, en solo lectura.`,
          `Motivo: ${txt(d.motivo)}`,
        ],
        {
          texto: 'Aceptar o rechazar',
          url: `${webUrl}/soporte/${encodeURIComponent(txt(d.solicitudId))}`,
        },
      );
    // Spec 003: al cliente, con el link del presupuesto.
    case 'PRESUPUESTO_ENVIADO':
      return email(
        `Tu presupuesto ${txt(d.codigo)}`,
        [
          `Hola ${txt(d.nombre)}, te enviamos el presupuesto ${txt(d.codigo)}.`,
          `Es válido hasta el ${fechaHora(d.venceEn)}. Desde el link lo podés ver, descargar, aceptar o pedir cambios.`,
        ],
        { texto: 'Ver el presupuesto', url: txt(d.link) },
      );
    case 'PRESUPUESTO_RECORDATORIO':
      return email(
        `Tu presupuesto ${txt(d.codigo)} vence pronto`,
        [
          `Hola ${txt(d.nombre)}, el presupuesto ${txt(d.codigo)} vence el ${fechaHora(d.venceEn)}.`,
        ],
        { texto: 'Ver el presupuesto', url: txt(d.link) },
      );
    // Spec 003: a la Arquitecta.
    case 'PRESUPUESTO_NO_ABIERTO':
    case 'PRESUPUESTO_ACEPTADO':
    case 'PRESUPUESTO_CAMBIOS_SOLICITADOS':
    case 'PRESUPUESTO_PEDIDO_ACTUALIZACION':
    case 'PRESUPUESTO_VENCIDO': {
      const que = {
        PRESUPUESTO_NO_ABIERTO:
          'todavía no fue abierto por el cliente y vence en 2 días',
        PRESUPUESTO_ACEPTADO: 'fue aceptado',
        PRESUPUESTO_CAMBIOS_SOLICITADOS:
          'tiene un pedido de cambios del cliente',
        PRESUPUESTO_PEDIDO_ACTUALIZACION:
          'venció y el cliente pide una versión actualizada',
        PRESUPUESTO_VENCIDO: 'venció sin respuesta',
      }[m.tipo];
      return email(
        `Presupuesto ${txt(d.codigo)}: ${que}`,
        [
          `El presupuesto ${txt(d.codigo)} ${que}.`,
          ...(txt(d.comentario) ? [`Comentario: ${txt(d.comentario)}`] : []),
        ],
        {
          texto: 'Abrir el presupuesto',
          url: `${webUrl}/presupuestos/${encodeURIComponent(txt(d.presupuestoId))}`,
        },
      );
    }
    // Spec 004: al cliente.
    case 'CUOTA_HABILITADA':
      return email(
        `Cuota ${txt(d.numero)} habilitada para pagar`,
        [
          `Hola ${txt(d.nombre)}, la cuota ${txt(d.numero)} (${txt(d.concepto)}) de «${txt(d.objeto)}» ya se puede pagar: ${monto(d.monto, d.moneda)}.`,
          ...(txt(d.venceEn) ? [`Vence el ${fechaDia(d.venceEn)}.`] : []),
          'Desde tu portal ves los datos para transferir y subís el comprobante.',
        ],
        { texto: 'Ver mis pagos', url: `${webUrl}/mi-obra/pagos` },
      );
    // Spec 004: a Administración.
    case 'COMPROBANTE_SUBIDO':
      return email(
        `Comprobante de ${txt(d.cliente)} para validar`,
        [
          `${txt(d.cliente)} subió un comprobante por ${monto(d.monto, d.moneda)} para la cuota ${txt(d.numero)} de «${txt(d.objeto)}».`,
          'Revisalo y validalo cuando lo recibido cubra el total de la cuota, o rechazalo con un motivo.',
        ],
        { texto: 'Ver comprobantes', url: `${webUrl}/administracion/cobros` },
      );
    case 'COMPROBANTE_RECHAZADO':
      return email(
        `Tu comprobante de la cuota ${txt(d.numero)} fue rechazado`,
        [
          `Hola ${txt(d.nombre)}, el comprobante por ${monto(d.monto, d.moneda)} de la cuota ${txt(d.numero)} de «${txt(d.objeto)}» no se pudo validar.`,
          `Motivo: ${txt(d.motivo)}`,
          'Podés subir otro comprobante desde tu portal.',
        ],
        { texto: 'Ver mis pagos', url: `${webUrl}/mi-obra/pagos` },
      );
    case 'PAGO_VALIDADO':
      return email(
        `Pago recibido: cuota ${txt(d.numero)} de «${txt(d.objeto)}»`,
        [
          `Se registró el pago de la cuota ${txt(d.numero)} (${txt(d.concepto)}) de ${txt(d.cliente)}: ${monto(d.monto, d.moneda)}.`,
          ...(txt(d.recibo)
            ? [`Recibo interno ${txt(d.recibo)} (no válido como factura).`]
            : []),
        ],
        { texto: 'Ver pagos', url: `${webUrl}/mi-obra/pagos` },
      );
    case 'PLAN_MODIFICADO': {
      const detalle = Array.isArray(d.detalle) ? d.detalle.map(txt) : [];
      return email(
        `Cambió el plan de cuotas de «${txt(d.objeto)}»`,
        [
          `La arquitecta actualizó el plan de cuotas (versión ${txt(d.version)}); el total no cambia. Montos en ${txt(d.moneda)}:`,
          ...detalle,
        ],
        { texto: 'Ver el plan', url: `${webUrl}/mi-obra/pagos` },
      );
    }
    case 'CUOTA_RECORDATORIO': {
      const vence = txt(d.venceEn) ? fechaDia(d.venceEn) : '';
      const cuando =
        d.estado === 'VENCIDA'
          ? `venció el ${vence}`
          : d.cuando === 'DIA'
            ? 'vence hoy'
            : vence
              ? `vence el ${vence}`
              : 'está pendiente de pago';
      return email(
        `Recordatorio: cuota ${txt(d.numero)} de «${txt(d.objeto)}»`,
        [
          `Hola ${txt(d.nombre)}, la cuota ${txt(d.numero)} (${txt(d.concepto)}) por ${monto(d.monto, d.moneda)} ${cuando}.`,
          'Desde tu portal ves los datos para transferir y subís el comprobante. Si ya pagaste, no hace falta que hagas nada más.',
        ],
        { texto: 'Ver mis pagos', url: `${webUrl}/mi-obra/pagos` },
      );
    }
    case 'CUOTA_VENCIDA':
      return email(
        `Cuota vencida: ${txt(d.cliente)}`,
        [
          `La cuota ${txt(d.numero)} de «${txt(d.objeto)}» (${txt(d.cliente)}) por ${monto(d.monto, d.moneda)} venció el ${fechaDia(d.venceEn)} sin pago.`,
          'Figura en la lista de morosos, desde donde podés mandarle un recordatorio.',
        ],
        { texto: 'Ver morosos', url: `${webUrl}/administracion/cobros` },
      );
    case 'ALERTA_EJECUTADO':
      return email(
        `Lo pagado se adelantó a lo ejecutado en «${txt(d.objeto)}»`,
        [
          `El cliente lleva pagado el ${txt(d.pagadoPct)} % y la obra tiene certificado el ${txt(d.ejecutadoPct)} %: más de ${txt(d.umbralPct)} puntos de diferencia.`,
        ],
        {
          texto: 'Abrir el presupuesto',
          url: `${webUrl}/presupuestos/${encodeURIComponent(txt(d.presupuestoId))}`,
        },
      );
    case 'CHECKLIST_RECORDATORIO': {
      const items = (Array.isArray(d.items) ? d.items : []) as {
        ambiente?: unknown;
        concepto?: unknown;
      }[];
      const cuando =
        d.cuando === 'DIA'
          ? 'vence hoy'
          : `vence el ${fechaDia(d.fechaLimite)}`;
      return email(
        `Faltan datos de tu obra «${txt(d.nombre)}»`,
        [
          `Hola ${txt(d.destinatario)}, para avanzar con el diseño necesitamos estos datos, y el plazo ${cuando}:`,
          ...items.map(
            (i) =>
              `• ${txt(i.ambiente)}: ${txt(i.concepto)} (medidas y modelo)`,
          ),
          'Los cargás desde tu portal; si tenés una foto, sumala.',
        ],
        { texto: 'Completar los datos', url: `${webUrl}/mi-obra/checklist` },
      );
    }
    case 'OBRA_INICIADA':
      return email(
        `Arrancó la obra «${txt(d.nombre)}»`,
        [
          `Hola ${txt(d.destinatario)}, la obra «${txt(d.nombre)}» ya está en curso.`,
          'Desde la app seguís el avance, el cronograma y lo que te toca.',
        ],
        { texto: 'Abrir la obra', url: `${webUrl}${txt(d.ruta)}` },
      );
    case 'OBRA_SUSPENDIDA':
      return email(
        `Obra suspendida: «${txt(d.nombre)}»`,
        [
          `Hola ${txt(d.destinatario)}, la obra «${txt(d.nombre)}» quedó suspendida${d.motivo ? `: ${txt(d.motivo)}` : '.'}`,
          'Las tareas en curso se pausan hasta que se reanude. Te avisamos cuando eso pase.',
        ],
        { texto: 'Abrir la obra', url: `${webUrl}${txt(d.ruta)}` },
      );
    case 'OBRA_REANUDADA':
      return email(
        `Se reanudó la obra «${txt(d.nombre)}»`,
        [
          `Hola ${txt(d.destinatario)}, la obra «${txt(d.nombre)}» vuelve a estar en curso. El cronograma se recalculó.`,
        ],
        { texto: 'Abrir la obra', url: `${webUrl}${txt(d.ruta)}` },
      );
    case 'OBRA_CANCELADA':
      return email(
        `Obra cancelada: «${txt(d.nombre)}»`,
        [
          `Hola ${txt(d.destinatario)}, la obra «${txt(d.nombre)}» se canceló${d.motivo ? `: ${txt(d.motivo)}` : '.'}`,
          'Las tareas abiertas se cerraron. Administración se va a comunicar para cerrar las cuentas.',
        ],
        { texto: 'Abrir la obra', url: `${webUrl}${txt(d.ruta)}` },
      );
    case 'EVENTO_DESCARTADO':
      return email(
        `Un evento no se pudo procesar: ${txt(d.topico)}`,
        [
          `El evento ${txt(d.topico)} (${txt(d.id)}) agotó sus reintentos y quedó descartado. Mientras no se reprocese, lo que dispara no ocurre (por ejemplo, una seña validada no crea la obra).`,
          `Último error: ${txt(d.error)}`,
          `Para reprocesarlo, en el servidor del backend: ${txt(d.comando)}`,
        ],
        {
          texto: 'Ver en la auditoría',
          url: `${webUrl}/sistema/auditoria?accion=EVENTO_DESCARTADO`,
        },
      );
    case 'LIQUIDACION_CANCELACION':
      return email(
        `Saldo a confirmar: «${txt(d.nombre)}» se canceló`,
        [
          `La obra «${txt(d.nombre)}» se canceló. El sistema calculó el saldo con el cliente por moneda: revisalo, confirmalo y registrá la devolución o el cobro final.`,
        ],
        {
          texto: 'Revisar el saldo',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}`,
        },
      );
    case 'DEVOLUCION_REGISTRADA':
      return email(
        `Te devolvimos el saldo de «${txt(d.nombre)}»`,
        [
          `Registramos la devolución del saldo a tu favor por la cancelación de la obra «${txt(d.nombre)}»: ${monto(d.monto, d.moneda)}. Constancia ${txt(d.numero)} (comprobante interno, no válido como factura).`,
        ],
        { texto: 'Ver mis pagos', url: `${webUrl}/mi-obra/pagos` },
      );
    case 'TAREA_POR_INICIAR':
      return email(
        `Mañana arrancás «${txt(d.tarea)}»`,
        [
          `Hola ${txt(d.destinatario)}, el ${fechaDia(d.fecha)} empieza tu tarea «${txt(d.tarea)}» en la obra «${txt(d.obra)}», ${txt(d.turno)}.`,
        ],
        { texto: 'Ver mi agenda', url: `${webUrl}/mi-agenda` },
      );
    case 'TAREA_ATRASADA':
      return email(
        `Tarea sin iniciar: «${txt(d.tarea)}»`,
        [
          `La tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}» tenía que empezar el ${fechaDia(d.fecha)} y todavía no arrancó.`,
        ],
        {
          texto: 'Abrir el cronograma',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}`,
        },
      );
    case 'TAREA_POR_VENCER':
      return email(
        `Tarea por vencer: «${txt(d.tarea)}»`,
        [
          `La tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}» tiene que terminar el ${fechaDia(d.fecha)}.`,
        ],
        {
          texto: 'Abrir el cronograma',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}`,
        },
      );
    case 'TAREAS_REPROGRAMADAS': {
      const tareas = Array.isArray(d.tareas)
        ? (d.tareas as Record<string, unknown>[]).map(
            (t) =>
              `«${txt(t.titulo)}»: del ${fechaDia(t.inicio)} al ${fechaDia(t.fin)}`,
          )
        : [];
      return email(
        `Cambió tu agenda en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, se movieron tus tareas en la obra «${txt(d.obra)}»:`,
          ...tareas,
        ],
        { texto: 'Ver mi agenda', url: `${webUrl}/mi-agenda` },
      );
    }
    case 'FIN_ESTIMADO_CAMBIADO':
      return email(
        `Nueva fecha estimada para «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, la fecha estimada de fin de tu obra pasó del ${fechaDia(d.finAnterior)} al ${fechaDia(d.finNuevo)}. ${txt(d.motivo)}`.trim(),
        ],
        { texto: 'Ver mi obra', url: `${webUrl}/mi-obra` },
      );
    case 'CONFLICTO_CRONOGRAMA': {
      const conflictos = Array.isArray(d.conflictos)
        ? (d.conflictos as Record<string, unknown>[]).map(
            (c) =>
              `${fechaDia(c.fecha)}, ${txt(c.turno)}: «${txt(c.tarea)}» choca con la obra «${txt(c.obra)}».`,
          )
        : [];
      return email(
        `Conflicto de contratistas en «${txt(d.obra)}»`,
        [
          `Un recálculo del cronograma de «${txt(d.obra)}» dejó a un contratista en dos obras a la vez:`,
          ...conflictos,
        ],
        {
          texto: 'Abrir el cronograma',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}`,
        },
      );
    }
    // Spec 007: enlaces del contratista a /mis-tareas, de la Arquitecta a la obra.
    case 'TAREA_ASIGNADA': {
      const tareas = Array.isArray(d.tareas)
        ? (d.tareas as Record<string, unknown>[]).map((t) =>
            t.inicio
              ? `«${txt(t.titulo)}»: del ${fechaDia(t.inicio)} al ${fechaDia(t.fin)}`
              : `«${txt(t.titulo)}»`,
          )
        : [];
      return email(
        `Tenés tareas nuevas en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, te asignaron estas tareas en la obra «${txt(d.obra)}». Revisalas y aceptalas o rechazalas:`,
          ...tareas,
        ],
        { texto: 'Ver mis tareas', url: `${webUrl}/mis-tareas` },
      );
    }
    case 'TAREA_RECORDATORIO':
      return email(
        `Te falta responder «${txt(d.tarea)}»`,
        [
          `Hola ${txt(d.destinatario)}, todavía no aceptaste ni rechazaste la tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}».`,
        ],
        {
          texto: 'Responder',
          url: `${webUrl}/mis-tareas/${encodeURIComponent(txt(d.tareaId))}`,
        },
      );
    case 'TAREA_SIN_RESPUESTA':
      return email(
        `Sin respuesta: «${txt(d.tarea)}»`,
        [
          `${txt(d.contratista)} no respondió la tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}». Le mandamos un recordatorio.`,
        ],
        {
          texto: 'Ver la tarea',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/tareas/${encodeURIComponent(txt(d.tareaId))}`,
        },
      );
    case 'TAREA_ACEPTADA':
      return email(
        `${txt(d.contratista)} aceptó «${txt(d.tarea)}»`,
        [
          `${txt(d.contratista)} aceptó la tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}».`,
        ],
        {
          texto: 'Ver la tarea',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/tareas/${encodeURIComponent(txt(d.tareaId))}`,
        },
      );
    case 'TAREA_RECHAZADA':
      return email(
        `${txt(d.contratista)} rechazó «${txt(d.tarea)}»`,
        [
          `${txt(d.contratista)} rechazó la tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}». Motivo: ${txt(d.motivo)}`,
          'Reasignala a otro contratista o volvé a enviársela.',
        ],
        {
          texto: 'Reasignar',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/tareas/${encodeURIComponent(txt(d.tareaId))}`,
        },
      );
    case 'TAREA_EN_REVISION':
      return email(
        `Para revisar: «${txt(d.tarea)}»`,
        [
          `${txt(d.contratista)} entregó la tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}» con fotos. Revisala para aprobarla o pedir correcciones.`,
        ],
        {
          texto: 'Revisar',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/tareas/${encodeURIComponent(txt(d.tareaId))}`,
        },
      );
    case 'TAREA_APROBADA':
      return email(
        `Aprobaron «${txt(d.tarea)}»`,
        [
          `Hola ${txt(d.destinatario)}, la Arquitecta aprobó tu tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}». Queda para pagar.`,
        ],
        { texto: 'Ver mis tareas', url: `${webUrl}/mis-tareas` },
      );
    case 'TAREA_A_PAGAR':
      return email(
        `Tarea a pagar: «${txt(d.tarea)}»`,
        [
          `Se aprobó la tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}», de ${txt(d.contratista)}: ${monto(d.monto, 'ARS')} a pagar.`,
        ],
        {
          texto: 'Ver tareas a pagar',
          url: `${webUrl}/administracion/a-pagar`,
        },
      );
    case 'AVANCE_OBRA':
      return email(
        `Avanza tu obra «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, tu obra «${txt(d.obra)}» avanzó${d.avance ? ` y ya está al ${txt(d.avance)} %` : ''}. Subimos ${txt(d.fotos)} foto(s) nueva(s) a la galería.`,
        ],
        { texto: 'Ver la galería', url: `${webUrl}/mi-obra/galeria` },
      );
    case 'TAREA_CON_CORRECCIONES':
      return email(
        `Hay correcciones en «${txt(d.tarea)}»`,
        [
          `Hola ${txt(d.destinatario)}, la Arquitecta pidió correcciones en «${txt(d.tarea)}» (obra «${txt(d.obra)}»): ${txt(d.comentario)}`,
          'Corregí y volvé a subir las fotos.',
        ],
        {
          texto: 'Ver la tarea',
          url: `${webUrl}/mis-tareas/${encodeURIComponent(txt(d.tareaId))}`,
        },
      );
    case 'TAREA_BLOQUEADA':
      return email(
        `Tarea bloqueada: «${txt(d.tarea)}»`,
        [
          `La tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}» quedó bloqueada. Motivo: ${txt(d.motivo)}`,
          'Mientras siga bloqueada, el cronograma se corre. Desbloqueala cuando se resuelva.',
        ],
        {
          texto: 'Ver la tarea',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/tareas/${encodeURIComponent(txt(d.tareaId))}`,
        },
      );
    case 'TAREA_DESBLOQUEADA':
      return email(
        `Podés seguir con «${txt(d.tarea)}»`,
        [
          `Hola ${txt(d.destinatario)}, la Arquitecta desbloqueó la tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}».`,
        ],
        {
          texto: 'Ver la tarea',
          url: `${webUrl}/mis-tareas/${encodeURIComponent(txt(d.tareaId))}`,
        },
      );
    case 'TAREA_REASIGNADA':
      return email(
        `Tenés una tarea nueva: «${txt(d.tarea)}»`,
        [
          `Hola ${txt(d.destinatario)}, te asignaron la tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}». Revisala y aceptala o rechazala.`,
        ],
        {
          texto: 'Responder',
          url: `${webUrl}/mis-tareas/${encodeURIComponent(txt(d.tareaId))}`,
        },
      );
    case 'TAREA_RETIRADA':
      return email(
        `Ya no tenés «${txt(d.tarea)}»`,
        [
          `Hola ${txt(d.destinatario)}, la tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}» se asignó a otra persona. Motivo: ${txt(d.motivo)}`,
        ],
        { texto: 'Ver mis tareas', url: `${webUrl}/mis-tareas` },
      );
    case 'DISENO_POR_LIBERAR':
      return email(
        `Diseño para revisar: «${txt(d.ambiente)}» v1`,
        [
          `Hola ${txt(d.destinatario)}, el Diseñador publicó la primera versión de «${txt(d.ambiente)}» en la obra «${txt(d.obra)}». Revisala y liberala al cliente o devolvela con un comentario.`,
        ],
        {
          texto: 'Revisar el diseño',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}?pestana=DISENO`,
        },
      );
    case 'DISENO_DEVUELTO':
      return email(
        `La Arquitecta devolvió «${txt(d.ambiente)}» v1`,
        [
          `Hola ${txt(d.destinatario)}, la Arquitecta devolvió la primera versión de «${txt(d.ambiente)}» en la obra «${txt(d.obra)}». Comentario: ${txt(d.comentario)}`,
        ],
        {
          texto: 'Ver el diseño',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}?pestana=DISENO`,
        },
      );
    case 'DISENO_PUBLICADO':
      return email(
        `Hay una versión nueva del diseño: «${txt(d.ambiente)}» v${txt(d.numero)}`,
        [
          `Hola ${txt(d.destinatario)}, ya podés ver la versión ${txt(d.numero)} del diseño de «${txt(d.ambiente)}». Marcá en la imagen lo que quieras cambiar.`,
        ],
        { texto: 'Ver el diseño', url: `${webUrl}/mi-obra/diseno` },
      );
    case 'DISENO_LISTO_PARA_APROBAR':
      return email(
        `«${txt(d.ambiente)}» está listo para que lo apruebes`,
        [
          `Hola ${txt(d.destinatario)}, la versión ${txt(d.numero)} del diseño de «${txt(d.ambiente)}» está lista para aprobar. Si te gusta, aprobala; si no, dejá tus comentarios.`,
        ],
        { texto: 'Revisar y aprobar', url: `${webUrl}/mi-obra/diseno` },
      );
    case 'DISENO_OBSERVACION':
      return email(
        `Comentario nuevo en «${txt(d.ambiente)}» v${txt(d.numero)}`,
        [
          `Hola ${txt(d.destinatario)}, hay un comentario nuevo (marcador ${txt(d.marcador)}) en el diseño de «${txt(d.ambiente)}» de la obra «${txt(d.obra)}».`,
        ],
        {
          texto: 'Ver el comentario',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}?pestana=DISENO`,
        },
      );
    case 'DISENO_OBSERVACION_DEVUELTA':
      return email(
        `Una corrección de «${txt(d.ambiente)}» volvió a pendiente`,
        [
          `Hola ${txt(d.destinatario)}, el marcador ${txt(d.marcador)} de «${txt(d.ambiente)}» en la obra «${txt(d.obra)}» volvió a pendiente. Comentario: ${txt(d.comentario)}`,
        ],
        {
          texto: 'Ver el comentario',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}?pestana=DISENO`,
        },
      );
    case 'DISENO_AMBIENTE_APROBADO':
      return email(
        `Diseño aprobado: «${txt(d.ambiente)}»`,
        [
          `Hola ${txt(d.destinatario)}, el cliente aprobó la versión ${txt(d.numero)} de «${txt(d.ambiente)}» en la obra «${txt(d.obra)}».`,
        ],
        {
          texto: 'Ver el diseño',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}?pestana=DISENO`,
        },
      );
    case 'DISENO_REABIERTO':
      return email(
        `Se reabrió el diseño de «${txt(d.ambiente)}»`,
        [
          `Hola ${txt(d.destinatario)}, el diseño de «${txt(d.ambiente)}» de la obra «${txt(d.obra)}» se reabrió por un cambio acordado. Va a haber una versión nueva.`,
        ],
        {
          texto: 'Ver el diseño',
          url: d.paraCliente
            ? `${webUrl}/mi-obra/diseno`
            : `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}?pestana=DISENO`,
        },
      );
    case 'DISENO_CERRADO':
      return email(
        `El diseño de «${txt(d.obra)}» está aprobado`,
        [
          `Hola ${txt(d.destinatario)}, el cliente aprobó todos los ambientes: el diseño de la obra «${txt(d.obra)}» quedó cerrado.`,
        ],
        {
          texto: 'Ver la obra',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}?pestana=DISENO`,
        },
      );
    case 'DISENO_RECORDATORIO':
      return email(
        `Te esperamos: «${txt(d.ambiente)}» v${txt(d.numero)}`,
        [
          `Hola ${txt(d.destinatario)}, hace unos días publicamos la versión ${txt(d.numero)} del diseño de «${txt(d.ambiente)}». Cuando puedas, revisala y contanos qué te parece.`,
        ],
        { texto: 'Ver el diseño', url: `${webUrl}/mi-obra/diseno` },
      );
    case 'DISENO_SIN_RESPUESTA':
      return email(
        `El cliente no respondió «${txt(d.ambiente)}» v${txt(d.numero)}`,
        [
          `Hola ${txt(d.destinatario)}, el cliente de la obra «${txt(d.obra)}» todavía no respondió la versión ${txt(d.numero)} de «${txt(d.ambiente)}». Ya le mandamos un recordatorio.`,
        ],
        {
          texto: 'Ver el diseño',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}?pestana=DISENO`,
        },
      );
    case 'PEDIDOS_MATERIAL_NUEVOS':
      return email(
        `Pedidos de material nuevos en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, hay ${txt(d.cantidad)} pedido(s) de material nuevos para la tarea «${txt(d.tarea)}» de la obra «${txt(d.obra)}». Revisalos y aprobalos o rechazalos.`,
        ],
        {
          texto: 'Revisar los pedidos',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/materiales`,
        },
      );
    case 'PEDIDO_MATERIAL_RECHAZADO':
      return email(
        `No se aprobó tu pedido de «${txt(d.material)}»`,
        [
          `Hola ${txt(d.destinatario)}, la Arquitecta rechazó tu pedido de «${txt(d.material)}» para la obra «${txt(d.obra)}». Motivo: ${txt(d.motivo)}`,
        ],
        {
          texto: 'Ver la tarea',
          url: `${webUrl}/mis-tareas/${encodeURIComponent(txt(d.tareaId))}`,
        },
      );
    case 'ENTREGA_PROGRAMADA':
    case 'ENTREGA_REPROGRAMADA':
      return email(
        m.tipo === 'ENTREGA_PROGRAMADA'
          ? `Entrega de materiales el ${fechaDia(d.fecha)}`
          : `Cambió la entrega de materiales: ahora el ${fechaDia(d.fecha)}`,
        [
          `Hola ${txt(d.destinatario)}, los materiales de la obra «${txt(d.obra)}» (${txt(d.descripcion)}) llegan el ${fechaDia(d.fecha)}, de ${txt(d.desde)} a ${txt(d.hasta)}.`,
          'Cuando lleguen, marcá la entrega como recibida con una foto.',
        ],
        { texto: 'Ver la entrega', url: `${webUrl}${txt(d.url)}` },
      );
    case 'ENTREGA_CON_FALTANTES':
      return email(
        `Entrega con faltantes en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, una entrega de la obra «${txt(d.obra)}» llegó con faltantes: ${txt(d.faltantes)}.`,
          'Programá la reposición o habilitá el inicio de la tarea con un motivo.',
        ],
        {
          texto: 'Ver la entrega',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/materiales`,
        },
      );
    case 'ENTREGA_CANCELADA':
      return email(
        `Se canceló la entrega del ${fechaDia(d.fecha)}`,
        [
          `Hola ${txt(d.destinatario)}, se canceló la entrega de materiales de la obra «${txt(d.obra)}» prevista para el ${fechaDia(d.fecha)}. Motivo: ${txt(d.motivo)}`,
        ],
        { texto: 'Ver más', url: `${webUrl}${txt(d.url)}` },
      );
    case 'COMPRA_DIRECTA_REGISTRADA':
      return email(
        `El cliente registró una compra en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, el cliente de la obra «${txt(d.obra)}» compró materiales en ${txt(d.proveedor)}. La entrega es el ${fechaDia(d.fecha)}, de ${txt(d.desde)} a ${txt(d.hasta)}.`,
        ],
        {
          texto: 'Ver la entrega',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/materiales`,
        },
      );
    // Spec 010: sin datos sensibles (regla 5); el CBU llega ya enmascarado.
    case 'DOCUMENTO_POR_VENCER':
      return email(
        `${txt(d.documento)} de ${txt(d.persona)} vence en ${txt(d.dias)} días`,
        [
          `Hola ${txt(d.destinatario)}, el documento «${txt(d.documento)}» de ${txt(d.persona)} vence el ${fechaDia(d.vencimiento)}. Cargá el nuevo antes de esa fecha para que siga habilitado.`,
        ],
        {
          texto: 'Abrir el legajo',
          url: `${webUrl}/legajos/${encodeURIComponent(txt(d.legajoId))}`,
        },
      );
    case 'DOCUMENTO_VENCE_HOY':
      return email(
        `${txt(d.documento)} de ${txt(d.persona)} vence hoy`,
        [
          `Hola ${txt(d.destinatario)}, el documento «${txt(d.documento)}» de ${txt(d.persona)} vence hoy. Desde mañana no se le pueden asignar tareas hasta que se cargue el nuevo.`,
        ],
        {
          texto: 'Abrir el legajo',
          url: `${webUrl}/legajos/${encodeURIComponent(txt(d.legajoId))}`,
        },
      );
    case 'CONTRATISTA_NO_HABILITADO': {
      const tareas = (
        Array.isArray(d.tareas)
          ? (d.tareas as {
              obra?: unknown;
              tarea?: unknown;
              inicio?: unknown;
            }[])
          : []
      ).map(
        (t) =>
          `«${txt(t.tarea)}» en «${txt(t.obra)}», desde el ${fechaDia(t.inicio)}`,
      );
      return email(
        `${txt(d.contratista)} no está habilitado`,
        [
          `Hola ${txt(d.destinatario)}, venció el documento «${txt(d.documento)}» de ${txt(d.contratista)} y quedó no habilitado. Tiene tareas por delante:`,
          ...tareas,
          'Podés reasignarlas o esperar a que renueve la documentación. El sistema no cambia nada solo.',
        ],
        {
          texto: 'Abrir el legajo',
          url: `${webUrl}/legajos/${encodeURIComponent(txt(d.legajoId))}`,
        },
      );
    }
    case 'CAMBIO_CBU_PENDIENTE':
      return email(
        `${txt(d.titular)} pidió cambiar su cuenta bancaria`,
        [
          `Hola ${txt(d.destinatario)}, ${txt(d.titular)} pidió cambiar su CBU o alias por la cuenta terminada en ${txt(d.cuentaNueva)}. Hasta que lo confirmes, los pagos van a la cuenta anterior.`,
        ],
        {
          texto: 'Revisar el pedido',
          url: `${webUrl}/legajos/${encodeURIComponent(txt(d.legajoId))}`,
        },
      );
    case 'CAMBIO_CBU_CONFIRMADO':
      return email(
        'Se confirmó el cambio de tu cuenta bancaria',
        [
          `Hola ${txt(d.destinatario)}, Administración confirmó tu nuevo CBU o alias. Los próximos pagos van a esa cuenta.`,
        ],
        { texto: 'Ver mi legajo', url: `${webUrl}/mi-legajo` },
      );
    case 'CAMBIO_CBU_RECHAZADO':
      return email(
        'No se aceptó el cambio de tu cuenta bancaria',
        [
          `Hola ${txt(d.destinatario)}, Administración rechazó el cambio de CBU o alias. Motivo: ${txt(d.motivo)}`,
          'Los pagos siguen yendo a tu cuenta anterior.',
        ],
        { texto: 'Ver mi legajo', url: `${webUrl}/mi-legajo` },
      );
    case 'PAGO_CONTRATISTA_REGISTRADO': {
      const tareas = Array.isArray(d.tareas) ? d.tareas.map(txt) : [];
      const medio = d.medio === 'EFECTIVO' ? 'efectivo' : 'transferencia';
      return email(
        `Te pagamos ${monto(d.monto, 'ARS')}`,
        [
          `Hola ${txt(d.destinatario)}, se registró un pago de ${monto(d.monto, 'ARS')} por ${medio} el ${fechaDia(d.fecha)}.`,
          `Tareas: ${tareas.join(', ')}.`,
        ],
        { texto: 'Ver mis cobros', url: `${webUrl}/mis-cobros` },
      );
    }
    case 'GASTO_CAJA_CHICA_RECHAZADO':
      return email(
        `Se rechazó un gasto de caja chica de «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, la Arquitecta rechazó el gasto «${txt(d.concepto)}» de ${monto(d.monto, 'ARS')} en la caja chica de «${txt(d.obra)}». Motivo: ${txt(d.motivo)}`,
          'El gasto no se reintegra y sigue descontado del fondo.',
        ],
        {
          texto: 'Ver la caja chica',
          url: `${webUrl}/caja-chica/${encodeURIComponent(txt(d.obraId))}`,
        },
      );
    case 'REINTEGRO_CAJA_CHICA_REGISTRADO': {
      const medio = d.medio === 'EFECTIVO' ? 'efectivo' : 'transferencia';
      const gastos =
        Number(d.gastos) === 1 ? '1 gasto' : `${txt(d.gastos)} gastos`;
      return email(
        `Te reintegramos ${monto(d.monto, 'ARS')} de caja chica`,
        [
          `Hola ${txt(d.destinatario)}, Administración reintegró ${monto(d.monto, 'ARS')} por ${medio} el ${fechaDia(d.fecha)} al fondo de caja chica de «${txt(d.obra)}», por ${gastos}.`,
        ],
        {
          texto: 'Ver la caja chica',
          url: `${webUrl}/caja-chica/${encodeURIComponent(txt(d.obraId))}`,
        },
      );
    }
    // Spec 012 (plan §6.8): avisos de la cuenta del cliente.
    case 'SOLICITUD_GASTO_CLIENTE': {
      const proveedor = txt(d.proveedor) ? ` en ${txt(d.proveedor)}` : '';
      return email(
        `Aprobación pedida: «${txt(d.concepto)}» en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, la Arquitecta pide tu aprobación para comprar «${txt(d.concepto)}»${proveedor} por ${monto(d.montoEstimado, d.moneda)} (monto estimado) para «${txt(d.obra)}».`,
          'Supera el umbral de la cuenta de gastos: sin tu aprobación no se compra.',
        ],
        { texto: 'Revisar', url: `${webUrl}/mi-obra/gastos` },
      );
    }
    case 'GASTO_CLIENTE_POR_ACEPTAR':
      return email(
        `Un gasto sin ticket para revisar en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, la Arquitecta cargó el gasto «${txt(d.concepto)}» de ${txt(d.proveedor)} por ${monto(d.monto, d.moneda)} en «${txt(d.obra)}», sin ticket.`,
          'No se descuenta de tu cuenta hasta que lo aceptes.',
        ],
        { texto: 'Revisar', url: `${webUrl}/mi-obra/gastos` },
      );
    case 'RESPUESTA_GASTO_CLIENTE': {
      const verbo = {
        APROBADA: 'aprobó la solicitud',
        RECHAZADA: 'rechazó la solicitud',
        ACEPTADO: 'aceptó el gasto',
        RECHAZADO: 'rechazó el gasto',
      }[txt(d.resultado)];
      return email(
        `${txt(d.cliente)} ${verbo ?? 'respondió'} «${txt(d.concepto)}»`,
        [
          `${txt(d.cliente)} ${verbo ?? 'respondió'} «${txt(d.concepto)}» de ${monto(d.monto, d.moneda)} en «${txt(d.obra)}».`,
          ...(txt(d.motivo) ? [`Motivo: ${txt(d.motivo)}`] : []),
        ],
        {
          texto: 'Ver los gastos de la obra',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/gastos`,
        },
      );
    }
    case 'COMPROBANTE_CUENTA_SUBIDO': {
      const que = d.tipo === 'DEPOSITO' ? 'un depósito al fondo' : 'un pago';
      return email(
        `Comprobante de ${txt(d.cliente)} para validar (gastos del cliente)`,
        [
          `${txt(d.cliente)} subió el comprobante de ${que} por ${monto(d.monto, d.moneda)} en la cuenta de gastos de «${txt(d.obra)}».`,
          'Validalo con el monto acreditado o rechazalo con un motivo.',
        ],
        { texto: 'Ver comprobantes', url: `${webUrl}/administracion/cobros` },
      );
    }
    case 'COMPROBANTE_CUENTA_RECHAZADO':
      return email(
        `Tu comprobante de gastos de «${txt(d.obra)}» fue rechazado`,
        [
          `Hola ${txt(d.destinatario)}, el comprobante por ${monto(d.monto, d.moneda)} de la cuenta de gastos de «${txt(d.obra)}» no se pudo validar.`,
          `Motivo: ${txt(d.motivo)}`,
          'Podés subir otro comprobante desde tu portal.',
        ],
        { texto: 'Ver mis gastos', url: `${webUrl}/mi-obra/gastos` },
      );
    case 'PAGO_CUENTA_VALIDADO': {
      const que = d.tipo === 'DEPOSITO' ? 'depósito al fondo' : 'pago';
      return email(
        `Recibimos tu ${que} de ${monto(d.monto, d.moneda)}`,
        [
          `Hola ${txt(d.destinatario)}, se acreditó tu ${que} de ${monto(d.monto, d.moneda)} en la cuenta de gastos de «${txt(d.obra)}» (Gastos del cliente).`,
          ...(txt(d.recibo)
            ? [`Recibo interno ${txt(d.recibo)} (no válido como factura).`]
            : []),
        ],
        { texto: 'Ver mis gastos', url: `${webUrl}/mi-obra/gastos` },
      );
    }
    case 'DEVOLUCION_CUENTA_REGISTRADA': {
      const medio = d.medio === 'EFECTIVO' ? 'efectivo' : 'transferencia';
      return email(
        `Te devolvimos ${monto(d.monto, d.moneda)} de la cuenta de gastos`,
        [
          `Hola ${txt(d.destinatario)}, el estudio te devolvió ${monto(d.monto, d.moneda)} por ${medio} el ${fechaDia(d.fecha)}: era saldo a tu favor en la cuenta de gastos de «${txt(d.obra)}».`,
        ],
        { texto: 'Ver mis gastos', url: `${webUrl}/mi-obra/gastos` },
      );
    }
    case 'REPOSICION_FONDO_CLIENTE': {
      const saldo = txt(d.saldo);
      const estado = saldo.startsWith('-')
        ? `está en descubierto por ${monto(saldo.slice(1), d.moneda)}`
        : `quedó en ${monto(saldo, d.moneda)}`;
      return email(
        `Hay que reponer el fondo de gastos de «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, el fondo para gastos de «${txt(d.obra)}» ${estado}, por debajo del mínimo de ${monto(d.minimo, d.moneda)}.`,
          'Podés depositar desde tu portal.',
        ],
        { texto: 'Depositar', url: `${webUrl}/mi-obra/gastos` },
      );
    }
    // Spec 013 (plan §6.8): terminaciones, visitas de compras y ventas del catálogo.
    case 'SELECCION_ENVIADA':
      return email(
        `Elegí «${txt(d.titulo)}» antes del ${fechaDia(d.fechaLimite)}`,
        [
          `Hola ${txt(d.destinatario)}, la Arquitecta te mandó opciones para «${txt(d.titulo)}» (${txt(d.ubicacion)}) en «${txt(d.obra)}».`,
          `Elegí una antes del ${fechaDia(d.fechaLimite)} o dejale un comentario.`,
        ],
        { texto: 'Ver las opciones', url: `${webUrl}/mi-obra/terminaciones` },
      );
    case 'SELECCION_RECORDATORIO':
      return email(
        `Recordatorio: elegí «${txt(d.titulo)}» antes del ${fechaDia(d.fechaLimite)}`,
        [
          `Hola ${txt(d.destinatario)}, todavía no elegiste «${txt(d.titulo)}» para «${txt(d.obra)}». La fecha límite es el ${fechaDia(d.fechaLimite)}.`,
        ],
        { texto: 'Elegir', url: `${webUrl}/mi-obra/terminaciones` },
      );
    case 'SELECCION_VENCIDA':
      return email(
        `Venció «${txt(d.titulo)}» sin elección en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, la selección «${txt(d.titulo)}» de «${txt(d.obra)}» venció el ${fechaDia(d.fechaLimite)} sin respuesta del cliente.`,
          'Podés prorrogarla o cancelarla. El cliente todavía puede elegir mientras siga abierta.',
        ],
        {
          texto: 'Ver las terminaciones',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/terminaciones`,
        },
      );
    case 'SELECCION_ELEGIDA':
      return email(
        `${txt(d.cliente)} eligió «${txt(d.titulo)}»`,
        [
          `${txt(d.cliente)} eligió «${txt(d.opcion)}» para «${txt(d.titulo)}» en «${txt(d.obra)}».`,
        ],
        {
          texto: 'Ver las terminaciones',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/terminaciones`,
        },
      );
    case 'SELECCION_REABIERTA':
      return email(
        `Podés volver a elegir «${txt(d.titulo)}»`,
        [
          `Hola ${txt(d.destinatario)}, la Arquitecta reabrió «${txt(d.titulo)}» en «${txt(d.obra)}».`,
          `Motivo: ${txt(d.motivo)}`,
        ],
        { texto: 'Ver las opciones', url: `${webUrl}/mi-obra/terminaciones` },
      );
    case 'COMENTARIO_SELECCION':
      return email(
        `Comentario sobre «${txt(d.titulo)}»`,
        [
          `Hola ${txt(d.destinatario)}, ${txt(d.autor)} comentó «${txt(d.titulo)}» en «${txt(d.obra)}»:`,
          txt(d.texto),
        ],
        d.destino === 'CLIENTE'
          ? { texto: 'Responder', url: `${webUrl}/mi-obra/terminaciones` }
          : {
              texto: 'Responder',
              url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}/terminaciones`,
            },
      );
    case 'VISITA_COMPRAS_AGENDADA':
    case 'VISITA_COMPRAS_MODIFICADA':
    case 'VISITA_COMPRAS_RECORDATORIO': {
      const lista = Array.isArray(d.lista)
        ? d.lista.map(txt).filter(Boolean)
        : [];
      const asunto = {
        VISITA_COMPRAS_AGENDADA: `Visita de compras el ${fechaHora(d.inicio)}`,
        VISITA_COMPRAS_MODIFICADA: `Cambió la visita de compras: ahora el ${fechaHora(d.inicio)}`,
        VISITA_COMPRAS_RECORDATORIO: `Mañana: visita de compras el ${fechaHora(d.inicio)}`,
      }[m.tipo];
      return email(
        asunto,
        [
          `Hola ${txt(d.destinatario)}, la visita de compras de «${txt(d.obra)}» es el ${fechaHora(d.inicio)} en ${txt(d.lugar)}.`,
          ...(lista.length ? [`Para comprar: ${lista.join('; ')}.`] : []),
        ],
        { texto: 'Ver la visita', url: `${webUrl}/mi-obra/terminaciones` },
      );
    }
    case 'VISITA_COMPRAS_CANCELADA':
      return email(
        `Se canceló la visita de compras del ${fechaHora(d.inicio)}`,
        [
          `Hola ${txt(d.destinatario)}, se canceló la visita de compras de «${txt(d.obra)}» prevista para el ${fechaHora(d.inicio)} en ${txt(d.lugar)}.`,
          `Motivo: ${txt(d.motivo)}`,
        ],
        {
          texto: 'Ver mis terminaciones',
          url: `${webUrl}/mi-obra/terminaciones`,
        },
      );
    case 'VENTA_PARA_PAGAR':
      return email(
        `Para pagar: ${monto(d.total, 'ARS')} por «${txt(d.descripcion)}»`,
        [
          `Hola ${txt(d.destinatario)}, elegiste «${txt(d.descripcion)}» del catálogo del estudio para «${txt(d.obra)}».`,
          `El total es ${monto(d.total, 'ARS')}. Pagalo por transferencia y subí el comprobante desde tu portal.`,
        ],
        { texto: 'Pagar', url: `${webUrl}/mi-obra/terminaciones` },
      );
    case 'COMPROBANTE_VENTA_SUBIDO':
      return email(
        `Comprobante de ${txt(d.cliente)} para validar (catálogo del estudio)`,
        [
          `${txt(d.cliente)} subió el comprobante de «${txt(d.descripcion)}» por ${monto(d.total, 'ARS')} en «${txt(d.obra)}».`,
          'Validalo con la fecha de acreditación o rechazalo con un motivo.',
        ],
        { texto: 'Ver comprobantes', url: `${webUrl}/administracion/cobros` },
      );
    case 'COMPROBANTE_VENTA_RECHAZADO':
      return email(
        `Tu comprobante de «${txt(d.descripcion)}» fue rechazado`,
        [
          `Hola ${txt(d.destinatario)}, el comprobante por ${monto(d.total, 'ARS')} de «${txt(d.descripcion)}» en «${txt(d.obra)}» no se pudo validar.`,
          `Motivo: ${txt(d.motivo)}`,
          'Podés subir otro comprobante desde tu portal.',
        ],
        { texto: 'Pagar', url: `${webUrl}/mi-obra/terminaciones` },
      );
    case 'PAGO_VENTA_VALIDADO':
      return email(
        `Recibimos tu pago de ${monto(d.total, 'ARS')}`,
        [
          `Hola ${txt(d.destinatario)}, se acreditó tu pago de ${monto(d.total, 'ARS')} por «${txt(d.descripcion)}» en «${txt(d.obra)}» (Venta del estudio).`,
          ...(txt(d.recibo)
            ? [`Recibo interno ${txt(d.recibo)} (no válido como factura).`]
            : []),
        ],
        {
          texto: 'Ver mis terminaciones',
          url: `${webUrl}/mi-obra/terminaciones`,
        },
      );
    // Spec 014 (plan §6.9): encargos a terceros. Nunca proveedor, costo ni margen (regla 3).
    case 'ENCARGO_EN_FABRICACION':
      return email(
        `Tu encargo «${txt(d.titulo)}» está en fabricación`,
        [
          `Hola ${txt(d.destinatario)}, se acreditó el anticipo y el encargo «${txt(d.titulo)}» de «${txt(d.obra)}» ya está en fabricación.`,
          fechaDia(d.fechaEstimada)
            ? `Fecha estimada de entrega: ${fechaDia(d.fechaEstimada)}.`
            : 'La fecha de entrega está a confirmar: te avisamos cuando se programe.',
        ],
        { texto: 'Ver mis encargos', url: `${webUrl}/mi-obra/encargos` },
      );
    case 'ENTREGA_ENCARGO_REPROGRAMADA':
      return email(
        `Entrega de «${txt(d.titulo)}»: ahora el ${fechaDia(d.fechaNueva)}`,
        [
          `Hola ${txt(d.destinatario)}, la entrega del encargo «${txt(d.titulo)}» de «${txt(d.obra)}» quedó para el ${fechaDia(d.fechaNueva)}${
            fechaDia(d.fechaAnterior)
              ? ` (antes era el ${fechaDia(d.fechaAnterior)})`
              : ''
          }.`,
          `Motivo: ${txt(d.motivo)}`,
        ],
        enlaceEncargo(d, webUrl),
      );
    case 'ENCARGO_ENTREGADO':
      return email(
        `Llegó el encargo «${txt(d.titulo)}»`,
        [
          `Hola ${txt(d.destinatario)}, el encargo «${txt(d.titulo)}» de «${txt(d.obra)}» se recibió el ${fechaDia(d.fecha)}.`,
          d.destino === 'CONTRATISTA'
            ? 'Ya podés instalar desde el día de obra siguiente.'
            : 'La instalación ya puede programarse desde el día de obra siguiente.',
        ],
        enlaceEncargo(d, webUrl),
      );
    // Spec 015 (plan §6.7): incidencias. Hasta la 018 solo email (regla 6).
    case 'INCIDENCIA_CRITICA':
      return email(
        `Incidencia crítica en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, se abrió una incidencia crítica en la obra «${txt(d.obra)}».`,
          resumenIncidencia(d),
          ...(d.suspender === true
            ? [
                `Si hace falta, suspendé la obra en un paso: ${urlIncidencia(d, webUrl)}?suspender=1`,
              ]
            : []),
        ],
        { texto: 'Ver la incidencia', url: urlIncidencia(d, webUrl) },
      );
    case 'INCIDENCIA_ALTA':
      return email(
        `Incidencia de criticidad alta en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, se abrió una incidencia de criticidad alta en la obra «${txt(d.obra)}».`,
          resumenIncidencia(d),
        ],
        { texto: 'Ver la incidencia', url: urlIncidencia(d, webUrl) },
      );
    case 'INCIDENCIA_ASIGNADA':
      return email(
        `Te asignaron una incidencia en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, quedaste a cargo de una incidencia de la obra «${txt(d.obra)}».`,
          resumenIncidencia(d),
          ...(txt(d.comentario) ? [`Comentario: ${txt(d.comentario)}`] : []),
          'Cuando la resuelvas, marcala resuelta con una foto y un comentario.',
        ],
        { texto: 'Ver la incidencia', url: urlIncidencia(d, webUrl) },
      );
    case 'INCIDENCIA_RESUELTA':
      return email(
        `Incidencia resuelta en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, ${txt(d.responsable)} marcó resuelta una incidencia de la obra «${txt(d.obra)}».`,
          resumenIncidencia(d),
          `Comentario: ${txt(d.comentario)}`,
          'Revisala y cerrala, o reabrila si sigue el problema.',
        ],
        { texto: 'Ver la incidencia', url: urlIncidencia(d, webUrl) },
      );
    case 'INCIDENCIA_REABIERTA':
      return email(
        `Se reabrió una incidencia en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, la Arquitecta reabrió una incidencia de la obra «${txt(d.obra)}» que tenés a cargo.`,
          resumenIncidencia(d),
          `Motivo: ${txt(d.motivo)}`,
        ],
        { texto: 'Ver la incidencia', url: urlIncidencia(d, webUrl) },
      );
    case 'RECLAMO_CERRADO':
      // CA-6.5: nunca responsable, criticidad, tarea ni comentarios internos.
      return email(
        `Cerramos tu reclamo en «${txt(d.obra)}»`,
        [
          `Hola ${txt(d.destinatario)}, cerramos el reclamo de la obra «${txt(d.obra)}»: ${corta(d.descripcion)}`,
          ...(txt(d.comentario) ? [txt(d.comentario)] : []),
        ],
        { texto: 'Ver mis reclamos', url: `${webUrl}/mi-obra/reclamos` },
      );
    case 'OBRA_ASIGNADA':
      return email(
        `Te sumaron a la obra «${txt(d.nombre)}»`,
        [
          `Hola ${txt(d.destinatario)}, te asignaron como diseñador de la obra «${txt(d.nombre)}». Ya la ves en tu lista de obras, con su ficha técnica.`,
        ],
        {
          texto: 'Abrir la obra',
          url: `${webUrl}/obras/${encodeURIComponent(txt(d.obraId))}`,
        },
      );
  }
}
