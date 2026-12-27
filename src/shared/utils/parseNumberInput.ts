/** Motivo por el que un campo numérico no admite lo que se ha escrito. */
export type NumberInputIssue = 'not_a_number' | 'below_min' | 'above_max';

export type ParsedNumberInput =
  | { ok: true; value: number }
  | { ok: false; issue: NumberInputIssue };

export interface ParseNumberInputOptions {
  min?: number;
  max?: number;
  /** Decimales a los que se redondea antes de comprobar el rango. */
  decimals?: number;
}

/** `1234`, `1234,56` y `1234.56`. */
const PLAIN_NUMBER = /^-?\d+(?:[.,]\d+)?$/;
/** Miles con punto y decimales con coma: `10.000`, `1.234,56`. */
const GROUPED_NUMBER = /^-?[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/;

/**
 * Lee la cantidad de una orden (euros o participaciones) mientras se teclea, con las reglas de
 * `parseNumberInput`. `null` si no es un número mayor que 0.
 *
 * `1.250` son 1250 también en participaciones, aunque admitan 4 decimales. A quien quería 1,25 casi
 * siempre le faltará efectivo o participaciones, y la orden se rechaza. Al revés, saldría mil veces
 * más pequeña sin avisar, y el libro de operaciones no se puede corregir.
 */
export function parseOrderAmount(raw: string): number | null {
  // Los espacios también separan miles: `1 000`.
  const parsed = parseNumberInput(raw.replace(/\s+/g, ''));
  return parsed.ok && parsed.value > 0 ? parsed.value : null;
}

/**
 * Lee un número escrito a mano en formato español sin corregirlo en silencio: lo que no es un
 * número o se sale del rango se rechaza con su motivo. Un campo vacío cuenta como 0.
 */
export function parseNumberInput(
  raw: string,
  { min, max, decimals }: ParseNumberInputOptions = {},
): ParsedNumberInput {
  const text = raw.trim();

  let value: number;
  if (text === '') {
    value = 0;
  } else if (GROUPED_NUMBER.test(text)) {
    value = Number(text.replace(/\./g, '').replace(',', '.'));
  } else if (PLAIN_NUMBER.test(text)) {
    value = Number(text.replace(',', '.'));
  } else {
    return { ok: false, issue: 'not_a_number' };
  }

  if (decimals !== undefined) value = Number(value.toFixed(decimals));
  if (min !== undefined && value < min) return { ok: false, issue: 'below_min' };
  if (max !== undefined && value > max) return { ok: false, issue: 'above_max' };
  if (!Number.isFinite(value)) return { ok: false, issue: 'not_a_number' };
  return { ok: true, value };
}
