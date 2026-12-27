// es-ES no agrupa los miles en cifras de 4 dígitos ("8000 €" junto a "12.439 €").
// de-DE usa los mismos separadores (punto de miles, coma decimal) y agrupa siempre,
// así todas las cifras de la web se leen igual.
export const NUMBER_LOCALE = 'de-DE';

const dateFmt = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

export function formatCurrency(value: number, digits = 0): string {
  return value.toLocaleString(NUMBER_LOCALE, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatPercent(value: number, digits = 1): string {
  return value.toLocaleString(NUMBER_LOCALE, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/** Variación con signo: `+116,8 %`, `-53 %`, `0 %`. `maxDigits` son los decimales como mucho. El espacio no se parte. */
export function formatSignedPercent(value: number, maxDigits = 1): string {
  const figure = value.toLocaleString(NUMBER_LOCALE, {
    signDisplay: 'exceptZero',
    maximumFractionDigits: maxDigits,
  });
  return `${figure}\u00a0%`;
}

export function formatDateShort(date: Date | string): string {
  const parsed = typeof date === 'string' ? new Date(date) : date;
  return dateFmt.format(parsed);
}

export { accountScopeKey, createRequestGuard, type RequestGuard } from './accountScope';

export {
  clampNumberInput,
  parseNumberInput,
  parseOrderAmount,
  type NumberInputIssue,
  type ParsedNumberInput,
  type ParseNumberInputOptions,
} from './parseNumberInput';
