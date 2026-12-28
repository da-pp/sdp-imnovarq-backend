// Spec 014 (H14): CUIT del proveedor, 11 dígitos sin guiones con dígito
// verificador módulo 11 (Constitución VII). Puro.

/** Quita espacios, guiones y puntos; null si no quedan exactamente 11 dígitos. */
export function normalizarCuit(texto: string): string | null {
  const s = texto.replace(/[\s.-]/g, '');
  return /^\d{11}$/.test(s) ? s : null;
}

const PESOS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];

/** 11 dígitos (ya normalizado) con el verificador correcto; resto 10 no tiene dígito válido. */
export function cuitValido(cuit: string): boolean {
  if (!/^\d{11}$/.test(cuit)) return false;
  const suma = PESOS.reduce((s, p, i) => s + p * Number(cuit[i]), 0);
  const resto = 11 - (suma % 11);
  const verificador = resto === 11 ? 0 : resto;
  return verificador !== 10 && verificador === Number(cuit[10]);
}
