// Métricas de la cartera del simulador con dinero ficticio (SBX-08).
//
// Funciones PURAS (sin React, sin red, sin fechas del sistema). Reciben las operaciones del libro y
// una serie de valoraciones de la cartera (efectivo + posiciones a mercado) y calculan:
//  - Rentabilidad ponderada por tiempo (TWR): encadena la rentabilidad de cada tramo entre dos
//    valoraciones descontando lo ingresado en ese tramo, de modo que una aportación NO cuenta como
//    ganancia.
//  - Máxima caída, calculada sobre esa serie (no sobre el saldo, que sube con las aportaciones).
//  - Costes acumulados: comisiones, custodia e impuestos estimados.
//
// Unidades: rentabilidades y caídas son FRACCIONES (0.07 = 7 %); importes en EUR con 2 decimales.
import type { EUR, IsoDateTime, LedgerOperation } from '../../types/sandbox.js';
import { roundEur } from './ledger.js';

/**
 * Valor total de la cartera (efectivo + posiciones a precio de mercado) en un instante, DESPUÉS de
 * aplicar todas las operaciones con `executedAt` menor o igual que `date`.
 */
export interface ValuationPoint {
  date: IsoDateTime;
  value: EUR;
}

/** Punto de la serie de rentabilidad ponderada por tiempo. */
export interface ReturnPoint {
  date: IsoDateTime;
  /** Índice base 100 en la primera valoración con saldo. */
  index: number;
  /** Rentabilidad acumulada hasta esta fecha (fracción): `index / 100 - 1`. */
  cumulativeReturn: number;
}

export interface MaxDrawdown {
  /** Profundidad de la caída como fracción positiva (0.25 = −25 % desde el máximo). 0 si no hubo caída. */
  depth: number;
  peakDate: IsoDateTime | null;
  troughDate: IsoDateTime | null;
  /** Primera fecha posterior en que el índice vuelve al máximo previo; `null` si aún no se ha recuperado. */
  recoveryDate: IsoDateTime | null;
}

export interface TimeWeightedReturn {
  /** Serie de índices (vacía si no hay ninguna valoración con saldo). */
  series: ReturnPoint[];
  /** Rentabilidad acumulada total (fracción). 0 si no hay serie. */
  totalReturn: number;
}

export interface CostSummary {
  /** Comisiones de compras y ventas más comisiones sueltas. */
  fees: EUR;
  custody: EUR;
  /** Provisión de impuestos estimada (la calcula SBX-05); no sale del efectivo. */
  estimatedTaxes: EUR;
  /** `fees + custody + estimatedTaxes`. */
  total: EUR;
  /** Retención ya practicada en los dividendos (dato informativo; no se suma al total). */
  dividendWithholding: EUR;
}

export interface PortfolioMetrics {
  returns: TimeWeightedReturn;
  maxDrawdown: MaxDrawdown;
  costs: CostSummary;
  /** Total ingresado (capital inicial y aportaciones). */
  totalDeposited: EUR;
  /** Valor de la última valoración menos lo ingresado; `null` sin valoraciones. */
  gain: EUR | null;
}

// ─── Utilidades ──────────────────────────────────────────────────────────────

function timeOf(date: IsoDateTime): number {
  const time = Date.parse(date);
  if (!Number.isFinite(time)) throw new Error(`metrics: fecha no válida: ${date}`);
  return time;
}

const toCents = (value: number): number => Math.round(value * 100);

// ─── Rentabilidad ponderada por tiempo ───────────────────────────────────────

/**
 * Rentabilidad ponderada por tiempo (TWR).
 *
 * Para cada tramo entre dos valoraciones consecutivas, con `F` lo ingresado en el tramo
 * (depósitos con `prev.date < executedAt <= cur.date`), el factor del tramo es
 * `(valor_final − F) / valor_inicial` (las aportaciones se consideran al final del tramo) y el
 * índice los encadena. Comisiones y custodia bajan el valor y, por tanto, la rentabilidad;
 * los dividendos netos la suben.
 *
 * - El índice arranca en 100 en la primera valoración con saldo.
 * - Las valoraciones se ordenan por fecha; con la misma fecha manda la última recibida.
 * - Lanza un error si un valor es negativo o no finito, o una fecha no es válida.
 */
export function timeWeightedReturn(
  operations: readonly LedgerOperation[],
  valuations: readonly ValuationPoint[],
): TimeWeightedReturn {
  const deposits = operations
    .filter((op) => op.type === 'deposit')
    .map((op) => ({ time: timeOf(op.executedAt), cents: toCents(op.amount) }));

  const byTime = new Map<number, ValuationPoint>();
  for (const point of valuations) {
    if (typeof point.value !== 'number' || !Number.isFinite(point.value) || point.value < 0) {
      throw new Error(`metrics: valor de cartera no válido (${String(point.value)}) en ${point.date}.`);
    }
    byTime.set(timeOf(point.date), point);
  }
  const points = [...byTime.entries()].sort((a, b) => a[0] - b[0]);

  const series: ReturnPoint[] = [];
  let previous: { time: number; cents: number } | null = null;
  let index = 100;
  for (const [time, point] of points) {
    const valueCents = toCents(point.value);
    if (previous === null) {
      if (valueCents <= 0) continue; // todavía sin saldo
      series.push({ date: point.date, index, cumulativeReturn: 0 });
    } else {
      const { time: prevTime, cents: prevCents } = previous;
      const flowCents = deposits
        .filter((d) => d.time > prevTime && d.time <= time)
        .reduce((sum, d) => sum + d.cents, 0);
      if (prevCents > 0) index *= (valueCents - flowCents) / prevCents;
      series.push({ date: point.date, index, cumulativeReturn: index / 100 - 1 });
    }
    previous = { time, cents: valueCents };
  }
  const last = series[series.length - 1];
  return { series, totalReturn: last ? last.cumulativeReturn : 0 };
}

// ─── Máxima caída ────────────────────────────────────────────────────────────

/** Máxima caída (de máximo a mínimo posterior) de una serie de índices, p. ej. la del TWR. */
export function maxDrawdown(series: readonly ReturnPoint[]): MaxDrawdown {
  let peak: ReturnPoint | null = null;
  let best: { depth: number; peak: ReturnPoint; troughAt: number } | null = null;
  series.forEach((point, position) => {
    if (peak === null || point.index > peak.index) peak = point;
    const depth = peak.index > 0 ? 1 - point.index / peak.index : 0;
    if (depth > 0 && (best === null || depth > best.depth)) best = { depth, peak, troughAt: position };
  });
  if (best === null) return { depth: 0, peakDate: null, troughDate: null, recoveryDate: null };

  const found: { depth: number; peak: ReturnPoint; troughAt: number } = best;
  const recovery = series.slice(found.troughAt + 1).find((point) => point.index >= found.peak.index);
  return {
    depth: found.depth,
    peakDate: found.peak.date,
    troughDate: series[found.troughAt].date,
    recoveryDate: recovery ? recovery.date : null,
  };
}

// ─── Costes ──────────────────────────────────────────────────────────────────

/**
 * Costes acumulados del libro. `estimatedTaxes` es la provisión que calcula SBX-05 (se pasa ya
 * calculada para que este módulo no dependa de ella); si no se indica, cuenta como 0.
 */
export function summarizeCosts(operations: readonly LedgerOperation[], estimatedTaxes: EUR = 0): CostSummary {
  if (!Number.isFinite(estimatedTaxes) || estimatedTaxes < 0) {
    throw new Error(`metrics: impuestos estimados no válidos (${String(estimatedTaxes)}).`);
  }
  let feesCents = 0;
  let custodyCents = 0;
  let withholdingCents = 0;
  for (const op of operations) {
    if (op.type === 'buy' || op.type === 'sell') feesCents += toCents(op.fee);
    else if (op.type === 'fee') feesCents += toCents(op.amount);
    else if (op.type === 'custody') custodyCents += toCents(op.amount);
    else if (op.type === 'dividend') withholdingCents += toCents(op.amount) - toCents(op.netAmount);
  }
  const taxCents = toCents(roundEur(estimatedTaxes));
  return {
    fees: feesCents / 100,
    custody: custodyCents / 100,
    estimatedTaxes: taxCents / 100,
    total: (feesCents + custodyCents + taxCents) / 100,
    dividendWithholding: withholdingCents / 100,
  };
}

// ─── Todo junto ──────────────────────────────────────────────────────────────

export interface MetricsOptions {
  /** Provisión de impuestos estimada (SBX-05), en EUR. */
  estimatedTaxes?: EUR;
}

/** Calcula rentabilidad ponderada por tiempo, máxima caída y costes de una cartera. */
export function computePortfolioMetrics(
  operations: readonly LedgerOperation[],
  valuations: readonly ValuationPoint[],
  options: MetricsOptions = {},
): PortfolioMetrics {
  const returns = timeWeightedReturn(operations, valuations);
  const totalDeposited =
    operations.filter((op) => op.type === 'deposit').reduce((sum, op) => sum + toCents(op.amount), 0) / 100;
  const lastValuation = [...valuations].sort((a, b) => timeOf(a.date) - timeOf(b.date)).pop();
  return {
    returns,
    maxDrawdown: maxDrawdown(returns.series),
    costs: summarizeCosts(operations, options.estimatedTaxes ?? 0),
    totalDeposited,
    gain: lastValuation ? roundEur(lastValuation.value - totalDeposited) : null,
  };
}
