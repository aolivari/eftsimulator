// Dividendos de los ETF de distribución del simulador con dinero ficticio (SBX-06).
//
// Convierte eventos de dividendo (ticker, fecha ex-dividendo e importe bruto por participación) en
// operaciones `dividend` del libro. Funciones puras, sin React ni red; el llamador (SBX-11) decide
// de dónde salen los eventos y cuándo registrarlos.
//
// REGLAS:
//  - Cobra solo quien tenía participaciones ANTES de la fecha ex-dividendo: cuentan las operaciones con
//    `executedAt` estrictamente anterior a `exDate`. Una compra hecha el mismo día ex o después no cobra.
//  - Retención del 19 % (`DIVIDEND_WITHHOLDING`) guardada en la propia operación (`withholding`, `amount`
//    bruto y `netAmount` neto): es el dato que SBX-05 usa para los impuestos.
//  - Idempotencia: el evento se identifica por ticker + `exDate`. Aplicarlo dos veces no duplica el cobro
//    (se omite si el libro ya lo tiene) y la clave de idempotencia es determinista.
import type { DividendOperation, EUR, IsoDateTime, LedgerOperation, Shares } from '../../types/sandbox';
import { roundEur, roundShares } from './ledger.js';

/** Retención en origen sobre dividendos, como fracción (0.19 = 19 %). */
export const DIVIDEND_WITHHOLDING = 0.19;

/** Evento de dividendo de un ETF (dato de mercado, no del usuario). */
export interface DividendEvent {
  ticker: string;
  /** Fecha ex-dividendo (ISO 8601). */
  exDate: IsoDateTime;
  /** Dividendo bruto por participación, en EUR (> 0). */
  amountPerShare: EUR;
  /** Fecha de pago; si falta, la operación se fecha en `exDate`. */
  payDate?: IsoDateTime;
}

export interface DividendContext {
  portfolioId: string;
  /** Si se indica, solo cobran los tickers que devuelvan `true` (p. ej. política `dist` del catálogo). */
  isDistributing?: (ticker: string) => boolean;
}

export type DividendSkipReason =
  | 'invalid_event'
  | 'not_distributing'
  | 'no_shares'
  | 'zero_amount'
  | 'already_registered';

export interface SkippedDividend {
  event: DividendEvent;
  reason: DividendSkipReason;
  /** Motivo en español. */
  message: string;
}

export type DividendOutcome =
  | { kind: 'payable'; operation: DividendOperation }
  | ({ kind: 'skipped' } & SkippedDividend);

/** Fecha en ms o `NaN` si no es una fecha ISO válida. */
function toMs(value: string): number {
  return typeof value === 'string' ? Date.parse(value) : Number.NaN;
}

/** Clave de idempotencia determinista de un evento: ticker + fecha ex normalizada a ISO UTC. */
export function dividendIdempotencyKey(ticker: string, exDate: IsoDateTime): string {
  return `dividend:${ticker}|${new Date(toMs(exDate)).toISOString()}`;
}

/**
 * Participaciones de `ticker` que se tenían antes de `exDate` (operaciones con `executedAt` < `exDate`).
 * Las ventas anteriores restan; el resultado nunca es negativo.
 */
export function sharesHeldBefore(
  operations: readonly LedgerOperation[],
  ticker: string,
  exDate: IsoDateTime,
): Shares {
  const limit = toMs(exDate);
  let held = 0;
  for (const op of operations) {
    if (op.type !== 'buy' && op.type !== 'sell') continue;
    if (op.ticker !== ticker) continue;
    if (!(toMs(op.executedAt) < limit)) continue;
    held = roundShares(held + (op.type === 'buy' ? op.shares : -op.shares));
  }
  return Math.max(0, held);
}

function skip(event: DividendEvent, reason: DividendSkipReason, message: string): DividendOutcome {
  return { kind: 'skipped', event, reason, message };
}

/** Evalúa un evento contra el libro: devuelve la operación a registrar o el motivo de omisión. */
export function resolveDividend(
  operations: readonly LedgerOperation[],
  event: DividendEvent,
  context: DividendContext,
): DividendOutcome {
  if (
    !event ||
    typeof event.ticker !== 'string' ||
    event.ticker.trim() === '' ||
    !Number.isFinite(toMs(event.exDate)) ||
    (event.payDate !== undefined && !Number.isFinite(toMs(event.payDate))) ||
    typeof event.amountPerShare !== 'number' ||
    !Number.isFinite(event.amountPerShare) ||
    event.amountPerShare <= 0
  ) {
    return skip(event, 'invalid_event', 'El evento de dividendo no es válido: faltan ticker, fecha ex o un importe positivo.');
  }
  if (context.isDistributing && !context.isDistributing(event.ticker)) {
    return skip(event, 'not_distributing', `${event.ticker} no reparte dividendos: no corresponde cobro.`);
  }
  const exMs = toMs(event.exDate);
  const alreadyRegistered = operations.some(
    (op) => op.type === 'dividend' && op.ticker === event.ticker && toMs(op.exDate) === exMs,
  );
  if (alreadyRegistered) {
    return skip(event, 'already_registered', `El dividendo de ${event.ticker} con fecha ex ${event.exDate} ya está registrado.`);
  }
  const shares = sharesHeldBefore(operations, event.ticker, event.exDate);
  if (shares <= 0) {
    return skip(
      event,
      'no_shares',
      `No tenías participaciones de ${event.ticker} antes de la fecha ex-dividendo: no corresponde cobro.`,
    );
  }
  const gross = roundEur(shares * event.amountPerShare);
  if (gross <= 0) {
    return skip(event, 'zero_amount', `El dividendo de ${event.ticker} sale a 0,00 €: no se registra.`);
  }
  const key = dividendIdempotencyKey(event.ticker, event.exDate);
  return {
    kind: 'payable',
    operation: {
      id: key,
      portfolioId: context.portfolioId,
      executedAt: event.payDate ?? event.exDate,
      idempotencyKey: key,
      type: 'dividend',
      ticker: event.ticker,
      amount: gross,
      withholding: DIVIDEND_WITHHOLDING,
      netAmount: roundEur(gross * (1 - DIVIDEND_WITHHOLDING)),
      exDate: new Date(exMs).toISOString(),
    },
  };
}

export interface DividendPlan {
  /** Operaciones `dividend` nuevas, por orden de fecha ex, listas para `appendOperation`. */
  operations: DividendOperation[];
  skipped: SkippedDividend[];
}

/**
 * Evalúa varios eventos a la vez. Es idempotente: pasar de nuevo los mismos eventos con el libro ya
 * actualizado no devuelve nada que cobrar, y un evento repetido dentro de la misma lista cuenta una vez.
 */
export function planDividends(
  operations: readonly LedgerOperation[],
  events: readonly DividendEvent[],
  context: DividendContext,
): DividendPlan {
  const sorted = [...events].sort((a, b) => toMs(a.exDate) - toMs(b.exDate));
  const planned: DividendOperation[] = [];
  const skipped: SkippedDividend[] = [];
  for (const event of sorted) {
    // El libro de trabajo incluye lo ya planificado para detectar repeticiones dentro de la misma lista.
    const outcome = resolveDividend([...operations, ...planned], event, context);
    if (outcome.kind === 'payable') planned.push(outcome.operation);
    else skipped.push({ event: outcome.event, reason: outcome.reason, message: outcome.message });
  }
  return { operations: planned, skipped };
}

export interface DividendTaxSummary {
  /** Dividendos brutos. */
  gross: EUR;
  /** Retención total practicada (bruto − neto). */
  withheld: EUR;
  /** Dividendos netos cobrados. */
  net: EUR;
}

function buildSummary(grossCents: number, netCents: number): DividendTaxSummary {
  return { gross: grossCents / 100, withheld: (grossCents - netCents) / 100, net: netCents / 100 };
}

/**
 * Totales de dividendos y retención del libro, dato de entrada para los impuestos (SBX-05).
 * El año natural es el UTC de `executedAt` (fecha de cobro).
 */
export function summarizeDividendWithholding(operations: readonly LedgerOperation[]): {
  total: DividendTaxSummary;
  byYear: Record<number, DividendTaxSummary>;
} {
  const cents = (v: number): number => Math.round(v * 100);
  const years: Record<number, { gross: number; net: number }> = {};
  let totalGross = 0;
  let totalNet = 0;
  for (const op of operations) {
    if (op.type !== 'dividend') continue;
    const year = new Date(op.executedAt).getUTCFullYear();
    const entry = (years[year] ??= { gross: 0, net: 0 });
    entry.gross += cents(op.amount);
    entry.net += cents(op.netAmount);
    totalGross += cents(op.amount);
    totalNet += cents(op.netAmount);
  }
  const byYear: Record<number, DividendTaxSummary> = {};
  for (const [year, v] of Object.entries(years)) byYear[Number(year)] = buildSummary(v.gross, v.net);
  return { total: buildSummary(totalGross, totalNet), byYear };
}
