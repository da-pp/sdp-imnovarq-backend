import { z } from 'zod';
import {
  CondicionIva,
  EstadoCliente,
  TipoCliente,
  TipoDocumento,
} from '../../generated/prisma/enums.js';
import { cuitValido, soloDigitos } from '../../common/validacion/documento.js';
import { idDelCliente } from '../../common/idempotencia.js';
import { telefonoE164 } from '../../common/validacion/telefono.js';

const texto = (max: number) => z.string().trim().min(1).max(max);

/** Campos editables de la ficha (CA-1.1, CA-1.3). */
const campos = {
  tipo: z.enum(TipoCliente),
  nombre: texto(100),
  apellido: texto(100),
  razonSocial: texto(200).nullable(),
  tipoDocumento: z.enum(TipoDocumento).nullable(),
  documento: z.string().trim().max(20).transform(soloDigitos).nullable(),
  condicionIva: z.enum(CondicionIva).nullable(),
  email: z.email().max(254).nullable(),
  telefono: telefonoE164.nullable(),
  comoConocio: texto(200).nullable(),
  canalPreferido: texto(100).nullable(),
  horarioContacto: texto(200).nullable(),
};

/** Los campos del alta que se comparan en un reintento con el mismo id (T033). */
export const CAMPOS_FICHA = Object.keys(campos) as (keyof typeof campos)[];

type Documento = {
  tipoDocumento?: TipoDocumento | null;
  documento?: string | null;
};

/** Con número de documento viene su tipo y es válido (como en la 001). */
function validarDocumento(d: Documento, ctx: z.RefinementCtx) {
  if (!d.documento) return;
  if (!d.tipoDocumento) {
    ctx.addIssue({
      code: 'custom',
      path: ['tipoDocumento'],
      message: 'falta el tipo',
    });
    return;
  }
  const valido =
    d.tipoDocumento === 'DNI'
      ? /^\d{7,8}$/.test(d.documento)
      : cuitValido(d.documento);
  if (!valido)
    ctx.addIssue({
      code: 'custom',
      path: ['documento'],
      message:
        d.tipoDocumento === 'DNI'
          ? 'el DNI tiene 7 u 8 dígitos'
          : 'el CUIT no es válido',
    });
}

export const alta = z
  .strictObject({
    id: idDelCliente,
    ...campos,
    tipo: campos.tipo.default('PERSONA'),
    razonSocial: campos.razonSocial.optional(),
    tipoDocumento: campos.tipoDocumento.optional(),
    documento: campos.documento.optional(),
    condicionIva: campos.condicionIva.optional(),
    email: campos.email.optional(),
    telefono: campos.telefono.optional(),
    comoConocio: campos.comoConocio.optional(),
    canalPreferido: campos.canalPreferido.optional(),
    horarioContacto: campos.horarioContacto.optional(),
  })
  .superRefine((d, ctx) => {
    if (!d.email && !d.telefono)
      ctx.addIssue({
        code: 'custom',
        path: ['email'],
        message: 'hace falta un email o un teléfono',
      });
    validarDocumento(d, ctx);
  });
export type Alta = z.output<typeof alta>;

export const edicion = z
  .strictObject(campos)
  .partial()
  .superRefine(validarDocumento);
export type Edicion = z.output<typeof edicion>;

export const inactivar = z.strictObject({
  motivo: z.string().trim().min(1).max(500).optional(),
});

export const duplicados = z
  .object({
    email: z.email().max(254).optional(),
    telefono: telefonoE164.optional(),
  })
  .refine((d) => d.email || d.telefono, 'hace falta un email o un teléfono');

export const listado = z.object({
  q: z.string().trim().max(200).optional(),
  estado: z.enum(EstadoCliente).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.uuid().optional(),
});
