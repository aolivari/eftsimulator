// Motor puro de devengo al abrir una cartera del sandbox (SBX-11).
//
// Funciones PURAS (sin React, sin red, sin reloj del sistema) que ponen al día una cartera
// `sandbox` activa hasta `now`:
//  1. Aportaciones mensuales vencidas (`planContributions`, SBX-07) con `executedAt` en su fecha
//     real de vencimiento y clave `contribution:YYYY-MM`.
//  2. Dividendos de ETFs de distribución (`dividendPolicy === 'dist'`) que hayan estado en cartera
//     (`planDividends`, SBX-06), fechados en `exDate` (`executedAt = exDate`) para evitar rechazos
//     si el usuario vende entre la fecha ex y la fecha de pago, con clave `dividend:<ticker>|<exDate>`.
//  3. Custodia al cierre de cada trimestre natural cerrado `< calendarQuarterOf(now)`
//     (`calculateCustodyForQuarter` + `limitCustodyToCash`, SBX-04), fechada en el último instante
//     del trimestre (`YYYY-MM-DDT23:59:59.999Z`), con clave `custody:YYYY-QN` y arrastre determinista
//     del importe aplazado (`deferred`) al trimestre siguiente.
//  4. Detección de splits ocurridos después de lotes abiertos (`SplitWarning`) y valoración ajustada
//     (`valuePositionsWithSplits`) para no valorar nunca mal en silencio un libro inmutable.
import { getSandboxEtf, isSandboxTicker } from '../../data/sandboxCatalog.js';
import type {
  CorporateSplitEvent,
  CustodyOperation,
  EUR,
  IsoDateTime,
  LedgerOperation,
  LedgerState,
  OperationType,
  Position,
  SandboxPortfolio,
  Shares,
  SplitWarning,
} from '../../types/sandbox.js';
import { createPriceResolver } from './benchmark.js';
import type { BenchmarkPricePoint, BenchmarkPriceResolver } from './benchmark.js';
import { planContributions, resolvePortfolioStartedAt } from './contributions.js';
import { planDividends } from './dividends.js';
import type { DividendEvent } from './dividends.js';
import {
  calculateCustodyForQuarter,
  calendarQuarter,
  calendarQuarterOf,
  limitCustodyToCash,
} from './fees.js';
import type { CalendarQuarter } from './fees.js';
import {
  appendOperation,
  applyOperation,
  createEmptyState,
  deriveLedgerState,
  orderAmount,
  roundEur,
  roundShares,
  valuePositions,
} from './ledger.js';
import type { ApplyOptions } from './ledger.js';

/** Prefijo de las claves de idempotencia de custodia trimestral (`custody:YYYY-QN`). */
export const CUSTODY_KEY_PREFIX = 'custody:';

/** Prioridad de desempate a igualdad exacta de milisegundo (idéntica a `sortOperationRows` en `mappers.ts`). */
const TYPE_TIE_PRIORITY: Record<OperationType, number> = {
  deposit: 0,
  dividend: 1,
  sell: 2,
  buy: 3,
  fee: 4,
  custody: 5,
};

const EUR_FORMAT = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const SHARES_FORMAT = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 4,
});

function fmtEur(value: number): string {
  return `${EUR_FORMAT.format(value)} €`;
}

function fmtShares(value: number): string {
  return SHARES_FORMAT.format(value);
}

function parseIsoMs(value: IsoDateTime, label: string): number {
  if (typeof value !== 'string') {
    throw new Error(`accrual: ${label} no es una fecha válida.`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new Error(`accrual: ${label} no es una fecha ISO válida (${value}).`);
  }
  return ms;
}

function nextQuarter(q: CalendarQuarter): CalendarQuarter {
  return q.quarter === 4
    ? calendarQuarter(q.year + 1, 1)
    : calendarQuarter(q.year, (q.quarter + 1) as 2 | 3 | 4);
}

/**
 * Predicado limpio de devengo automático al abrir: solo aplica a carteras `sandbox` activas.
 * La campaña histórica y los retos en vivo gestionan su avance temporal en SBX-21 y SBX-25.
 */
export function shouldAccruePortfolio(
  portfolio: Pick<SandboxPortfolio, 'mode' | 'status'>,
): boolean {
  return portfolio.mode === 'sandbox' && portfolio.status === 'active';
}

/** Clave de idempotencia determinista de la custodia de un trimestre natural (`custody:YYYY-QN`). */
export function custodyIdempotencyKey(quarter: Pick<CalendarQuarter, 'year' | 'quarter'>): string {
  return `${CUSTODY_KEY_PREFIX}${quarter.year}-Q${quarter.quarter}`;
}

/**
 * Último milisegundo UTC de un trimestre natural (`YYYY-MM-DDT23:59:59.999Z`), estrictamente
 * dentro del trimestre que cierra (`q.end - 1 ms`).
 */
export function quarterClosingIso(quarter: Pick<CalendarQuarter, 'end'>): IsoDateTime {
  return new Date(parseIsoMs(quarter.end, 'quarter.end') - 1).toISOString();
}

/**
 * Devuelve todos los trimestres naturales cerrados entre `startedAt` y `now`
 * (todos los trimestres `>= calendarQuarterOf(startedAt)` y estrictamente `< calendarQuarterOf(now)`).
 */
export function closedQuartersBetween(startedAt: IsoDateTime, now: IsoDateTime): CalendarQuarter[] {
  const startMs = parseIsoMs(startedAt, 'startedAt');
  const nowMs = parseIsoMs(now, 'now');
  if (nowMs <= startMs) return [];

  const currentQ = calendarQuarterOf(now);
  const currentQStartMs = parseIsoMs(currentQ.start, 'currentQ.start');

  const closed: CalendarQuarter[] = [];
  let q = calendarQuarterOf(startedAt);
  while (parseIsoMs(q.end, 'q.end') <= currentQStartMs) {
    closed.push(q);
    q = nextQuarter(q);
  }
  return closed;
}

/** Ordena operaciones cronológicamente con el mismo criterio de desempate que la base de datos. */
export function sortOperationsChronologically<T extends LedgerOperation>(
  operations: readonly T[],
): T[] {
  return operations
    .map((op, index) => ({
      op,
      index,
      ms: parseIsoMs(op.executedAt, 'op.executedAt'),
      prio: TYPE_TIE_PRIORITY[op.type],
    }))
    .sort((a, b) => {
      if (a.ms !== b.ms) return a.ms - b.ms;
      if (a.prio !== b.prio) return a.prio - b.prio;
      return a.index - b.index;
    })
    .map((entry) => entry.op);
}

function cashDeltaCents(op: LedgerOperation): number {
  const toCents = (eur: number): number => Math.round(eur * 100);
  switch (op.type) {
    case 'deposit':
      return toCents(op.amount);
    case 'dividend':
      return toCents(op.netAmount);
    case 'buy':
      return -toCents(op.amount) - toCents(op.fee);
    case 'sell':
      return toCents(op.amount) - toCents(op.fee);
    case 'fee':
    case 'custody':
      return -toCents(op.amount);
  }
}

// ─── Splits y valoración ajustada ────────────────────────────────────────────

/**
 * Detecta splits válidos (`numerator / denominator !== 1` y `date <= asOf`) ocurridos después de
 * la compra (`lot.acquiredAt < split.date`) de algún lote abierto en `positions`.
 */
export function detectPositionSplits(
  positions: readonly Position[],
  splitsByTicker: Readonly<Record<string, readonly CorporateSplitEvent[] | undefined>>,
  asOf: IsoDateTime,
): SplitWarning[] {
  const asOfMs = parseIsoMs(asOf, 'asOf');
  const warnings: SplitWarning[] = [];

  for (const pos of positions) {
    const rawSplits = splitsByTicker[pos.ticker];
    if (!rawSplits || rawSplits.length === 0 || pos.lots.length === 0) continue;

    const validSplits = rawSplits
      .filter(
        (s) =>
          Number.isFinite(s.numerator) &&
          Number.isFinite(s.denominator) &&
          s.numerator > 0 &&
          s.denominator > 0 &&
          Math.abs(s.numerator / s.denominator - 1) > 1e-9 &&
          Number.isFinite(Date.parse(s.date)) &&
          Date.parse(s.date) <= asOfMs,
      )
      .map((s) => ({
        date: new Date(Date.parse(s.date)).toISOString(),
        ms: Date.parse(s.date),
        numerator: s.numerator,
        denominator: s.denominator,
        ratio: s.numerator / s.denominator,
        splitRatio:
          typeof s.splitRatio === 'string' && s.splitRatio.trim() !== ''
            ? s.splitRatio.trim()
            : `${s.numerator}:${s.denominator}`,
      }))
      .sort((a, b) => a.ms - b.ms);

    if (validSplits.length === 0) continue;

    const appliedByKey = new Map<string, CorporateSplitEvent>();
    let adjustedSum = 0;
    let anyLotAffected = false;

    for (const lot of pos.lots) {
      const lotMs = parseIsoMs(lot.acquiredAt, 'lot.acquiredAt');
      let lotFactor = 1;
      for (const s of validSplits) {
        if (s.ms > lotMs) {
          lotFactor *= s.ratio;
          anyLotAffected = true;
          const dedupKey = `${s.date}|${s.numerator}:${s.denominator}`;
          if (!appliedByKey.has(dedupKey)) {
            appliedByKey.set(dedupKey, {
              date: s.date,
              numerator: s.numerator,
              denominator: s.denominator,
              ratio: s.ratio,
              splitRatio: s.splitRatio,
            });
          }
        }
      }
      adjustedSum += lot.shares * lotFactor;
    }

    if (!anyLotAffected) continue;

    const adjustedShares = roundShares(adjustedSum);
    if (adjustedShares <= 0) continue;

    const splits = [...appliedByKey.values()].sort(
      (a, b) => Date.parse(a.date) - Date.parse(b.date),
    );
    const factor = Number((adjustedShares / pos.shares).toFixed(6));
    const splitsDesc = splits
      .map((s) => `${s.splitRatio} (${s.date.slice(0, 10)})`)
      .join(', ');

    warnings.push({
      ticker: pos.ticker,
      recordedShares: pos.shares,
      adjustedShares,
      factor,
      splits,
      message: `Split ${splitsDesc} detectado en ${pos.ticker}: las ${fmtShares(pos.shares)} participaciones registradas en el libro equivalen a ${fmtShares(adjustedShares)} participaciones actuales para su valoración.`,
    });
  }

  return warnings;
}

/**
 * Valora las posiciones abiertas teniendo en cuenta los splits detectados sobre lotes abiertos.
 * Si no hay splits activos, delega de forma exacta en `valuePositions` de `ledger.ts`.
 */
export function valuePositionsWithSplits(
  state: LedgerState,
  prices: Readonly<Record<string, number | undefined>>,
  splitWarnings: readonly SplitWarning[] = [],
): { positionsValue: EUR; totalValue: EUR; missingPrices: string[] } {
  if (splitWarnings.length === 0) {
    return valuePositions(state, prices);
  }

  const byTicker = new Map<string, SplitWarning>();
  for (const sw of splitWarnings) {
    byTicker.set(sw.ticker, sw);
  }

  let positionsCents = 0;
  const missingPrices: string[] = [];

  for (const pos of state.positions) {
    const price = prices[pos.ticker];
    if (typeof price === 'number' && Number.isFinite(price) && price > 0) {
      const sw = byTicker.get(pos.ticker);
      const effectiveShares = sw ? sw.adjustedShares : pos.shares;
      positionsCents += Math.round(orderAmount(effectiveShares, price) * 100);
    } else {
      missingPrices.push(pos.ticker);
      positionsCents += Math.round(pos.cost * 100);
    }
  }

  const cashCents = Math.round(state.cash * 100);
  return {
    positionsValue: positionsCents / 100,
    totalValue: (positionsCents + cashCents) / 100,
    missingPrices,
  };
}

// ─── Planificación cronológica del devengo ───────────────────────────────────

export interface TickerCorporateEvents {
  ticker: string;
  /** Eventos de dividendo bruto en EUR por participación. */
  dividends: readonly DividendEvent[];
  /** Splits reportados para el ETF (`numerator / denominator !== 1`). */
  splits: readonly CorporateSplitEvent[];
  /** Cierres históricos diarios en EUR para valorar posiciones a cierre de trimestre natural. */
  closes?: readonly BenchmarkPricePoint[];
}

export interface PlanAccrualInput {
  portfolio: SandboxPortfolio;
  existingOperations: readonly LedgerOperation[];
  now: IsoDateTime;
  /** Eventos corporativos validados en EUR indexados por ticker. */
  corporateEventsByTicker?: Readonly<Record<string, TickerCorporateEvents | undefined>>;
  /** Avisos previos recopilados por el proveedor (p. ej. divisa no EUR o error temporal de red). */
  initialWarnings?: readonly string[];
  /** Función de validación de catálogo (`isSandboxTicker` por defecto). */
  isKnownTicker?: (ticker: string) => boolean;
  /** Predicado de ETF de distribución (`etf.dividendPolicy === 'dist'` por defecto). */
  isDistributing?: (ticker: string) => boolean;
  /**
   * Permite reutilizar `planPortfolioAccrual` en retos en vivo (`mode === 'campaign_live'`)
   * respetando `shouldAccruePortfolio === false` para el flujo automático de `/api/sandbox`.
   */
  allowCampaignLive?: boolean;
}

export interface AccrualPlanResult {
  /** Operaciones nuevas vencidas en orden cronológico real, validadas con `appendOperation`. */
  newOperations: LedgerOperation[];
  /** Libro completo resultante en orden cronológico (`existingOperations` + `newOperations`). */
  allOperations: LedgerOperation[];
  /** Estado final derivado del libro completo. */
  state: LedgerState;
  /** Custodia pendiente de cobro por falta de efectivo al cierre del último trimestre cerrado. */
  deferredCustody: EUR;
  /** Posiciones abiertas afectadas por splits posteriores a su compra. */
  splitWarnings: SplitWarning[];
  /** Avisos informativos en español (incluye splits, custodia aplazada e incidencias de proveedor). */
  warnings: string[];
}

function defaultIsDistributing(ticker: string): boolean {
  return getSandboxEtf(ticker)?.dividendPolicy === 'dist';
}

/**
 * Planifica de forma pura, determinista e idempotente todas las operaciones vencidas hasta `now`
 * (aportaciones mensuales, dividendos en fecha ex y custodia de trimestres naturales cerrados),
 * validando el lote resultante tanto en orden cronológico como con `appendOperation`.
 */
export function planPortfolioAccrual(input: PlanAccrualInput): AccrualPlanResult {
  const {
    portfolio,
    existingOperations,
    now,
    corporateEventsByTicker = {},
    initialWarnings = [],
    isKnownTicker = isSandboxTicker,
    isDistributing = defaultIsDistributing,
    allowCampaignLive = false,
  } = input;

  const applyOpts: ApplyOptions = { isKnownTicker };
  const nowMs = parseIsoMs(now, 'now');

  const baseDerived = deriveLedgerState(existingOperations, applyOpts);
  if (!baseDerived.ok) {
    throw new Error(
      `accrual: el libro existente es inconsistente (${baseDerived.operationId}): ${baseDerived.reason}`,
    );
  }

  const warnings: string[] = [...initialWarnings];

  const isEligible =
    shouldAccruePortfolio(portfolio) ||
    (allowCampaignLive && portfolio.mode === 'campaign_live' && portfolio.status === 'active');

  if (!isEligible) {
    return {
      newOperations: [],
      allOperations: [...existingOperations],
      state: baseDerived.state,
      deferredCustody: 0,
      splitWarnings: [],
      warnings,
    };
  }

  const splitsByTicker: Record<string, readonly CorporateSplitEvent[]> = {};
  const priceResolvers = new Map<string, BenchmarkPriceResolver>();
  const rawDividendEvents: DividendEvent[] = [];

  for (const [ticker, data] of Object.entries(corporateEventsByTicker)) {
    if (!data) continue;
    if (data.splits && data.splits.length > 0) {
      splitsByTicker[ticker] = data.splits;
    }
    if (data.closes && data.closes.length > 0) {
      priceResolvers.set(ticker, createPriceResolver(data.closes));
    }
    for (const div of data.dividends) {
      const exMs = Date.parse(div.exDate);
      if (!Number.isFinite(exMs) || exMs > nowMs) continue;
      // Omitimos `payDate` explícitamente para que `resolveDividend` feche `executedAt = exDate`
      // (evita el rechazo `insufficient_shares` cuando se vende entre la fecha ex y el pago, SBX-06).
      rawDividendEvents.push({
        ticker: div.ticker || ticker,
        exDate: new Date(exMs).toISOString(),
        amountPerShare: div.amountPerShare,
      });
    }
  }

  const startedAt = resolvePortfolioStartedAt(portfolio, existingOperations);
  const startedMs = parseIsoMs(startedAt, 'startedAt');

  if (nowMs <= startedMs) {
    const splitWarnings = detectPositionSplits(baseDerived.state.positions, splitsByTicker, now);
    for (const sw of splitWarnings) {
      if (!warnings.includes(sw.message)) warnings.push(sw.message);
    }
    return {
      newOperations: [],
      allOperations: [...existingOperations],
      state: baseDerived.state,
      deferredCustody: 0,
      splitWarnings,
      warnings,
    };
  }

  // 1. Aportaciones mensuales vencidas en `(startedAt, now]` (SBX-07).
  const contribPlan = planContributions({
    portfolioId: portfolio.id,
    startedAt,
    asOf: now,
    monthlyContribution: portfolio.monthlyContribution,
    existingOperations,
  });

  // 2. Dividendos vencidos hasta `now` en ETFs de distribución (SBX-06).
  const existingKeys = new Set(existingOperations.map((op) => op.idempotencyKey));
  const dividendPlan = planDividends(existingOperations, rawDividendEvents, {
    portfolioId: portfolio.id,
    isDistributing,
  });

  // `appendOperation` y la RPC validan las operaciones nuevas al final del libro actual:
  // si un ETF ya fue vendido al 100 % en una sesión anterior antes de que Yahoo publicase un
  // dividendo atrasado, `appendOperation` rechazaría `dividend` con `insufficient_shares`.
  const openTickersAtBaseEnd = new Set(baseDerived.state.positions.map((p) => p.ticker));
  const plannedDividends = dividendPlan.operations.filter((divOp) => {
    if (existingKeys.has(divOp.idempotencyKey)) return false;
    if (!openTickersAtBaseEnd.has(divOp.ticker)) {
      warnings.push(
        `Se omitió el dividendo atrasado de ${divOp.ticker} (fecha ex ${divOp.exDate.slice(0, 10)}) porque la posición ya estaba cerrada en el libro.`,
      );
      return false;
    }
    return true;
  });

  // 3. Simulación cronológica unificada con liquidación de custodia por trimestre natural cerrado (SBX-04).
  const closedQuarters = closedQuartersBetween(startedAt, now);
  const closedQuarterKeys = new Set(closedQuarters.map((q) => custodyIdempotencyKey(q)));

  const existingQuarterCustodyByKey = new Map<string, CustodyOperation>();
  const otherExistingOps: LedgerOperation[] = [];
  for (const op of existingOperations) {
    if (op.type === 'custody' && closedQuarterKeys.has(op.idempotencyKey)) {
      existingQuarterCustodyByKey.set(op.idempotencyKey, op);
    } else {
      otherExistingOps.push(op);
    }
  }

  const nonCustodyTimeline = sortOperationsChronologically([
    ...otherExistingOps,
    ...contribPlan.operations,
    ...plannedDividends,
  ]);
  const nonCustodyTimes = nonCustodyTimeline.map((op) => parseIsoMs(op.executedAt, 'op.executedAt'));
  const plannedInflowKeySet = new Set<string>([
    ...contribPlan.operations.map((op) => op.idempotencyKey),
    ...plannedDividends.map((op) => op.idempotencyKey),
  ]);

  let runningState = createEmptyState();
  const timelineOps: LedgerOperation[] = [];
  const emittedCustodyOps: CustodyOperation[] = [];
  let deferredCustody: EUR = 0;
  let opIdx = 0;

  // Efectivo acumulado al hacer `append` del lote nuevo sobre `existingOperations`
  // (para garantizar que `appendOperation` nunca quede en negativo en ningún paso intermedio).
  const baseEndCashCents = Math.round(baseDerived.state.cash * 100);
  let newInflowsBeforeCurrentQuarterCents = 0;
  let newCustodyEmittedCents = 0;

  const applyTimelineOp = (op: LedgerOperation): void => {
    const applied = applyOperation(runningState, op, applyOpts);
    if (!applied.ok) {
      throw new Error(`accrual: fallo al simular ${op.idempotencyKey}: ${applied.reason}`);
    }
    runningState = applied.state;
    timelineOps.push(op);
    if (plannedInflowKeySet.has(op.idempotencyKey)) {
      newInflowsBeforeCurrentQuarterCents += cashDeltaCents(op);
    }
  };

  for (let qIdx = 0; qIdx < closedQuarters.length; qIdx++) {
    const q = closedQuarters[qIdx];
    const closingIso = quarterClosingIso(q);
    const closingMs = parseIsoMs(closingIso, 'closingIso');
    const key = custodyIdempotencyKey(q);

    // Aplicamos todas las operaciones previas o simultáneas con mayor prioridad que `custody`.
    while (
      opIdx < nonCustodyTimeline.length &&
      (nonCustodyTimes[opIdx] < closingMs ||
        (nonCustodyTimes[opIdx] === closingMs &&
          TYPE_TIE_PRIORITY[nonCustodyTimeline[opIdx].type] < TYPE_TIE_PRIORITY.custody))
    ) {
      applyTimelineOp(nonCustodyTimeline[opIdx]);
      opIdx++;
    }

    const pricesAtClose: Record<string, number | undefined> = {};
    for (const pos of runningState.positions) {
      const resolved = priceResolvers.get(pos.ticker)?.(closingIso);
      if (typeof resolved === 'number' && Number.isFinite(resolved) && resolved > 0) {
        pricesAtClose[pos.ticker] = resolved;
      }
    }

    const splitsAtClose = detectPositionSplits(runningState.positions, splitsByTicker, closingIso);
    const { totalValue } = valuePositionsWithSplits(runningState, pricesAtClose, splitsAtClose);
    const quarterCustody = calculateCustodyForQuarter({
      brokerId: portfolio.brokerId,
      quarter: q,
      operations: timelineOps,
      portfolioValue: totalValue,
      etfCount: runningState.positions.length,
    });

    const totalDue = roundEur(quarterCustody + deferredCustody);
    const existingCustody = existingQuarterCustodyByKey.get(key);

    if (existingCustody) {
      applyTimelineOp(existingCustody);
      deferredCustody = roundEur(Math.max(0, totalDue - existingCustody.amount));
      continue;
    }

    if (totalDue <= 0) {
      deferredCustody = 0;
      continue;
    }

    // Calculamos el efectivo máximo cobrable sin dejar saldo negativo ni en `closingIso`,
    // ni tras operaciones futuras ya grabadas, ni al encadenar `appendOperation`.
    let simFutureCents = Math.round(runningState.cash * 100);
    let minFutureCents = simFutureCents;

    const futureEvents: Array<{ ms: number; prio: number; delta: number }> = [];
    for (let j = opIdx; j < nonCustodyTimeline.length; j++) {
      futureEvents.push({
        ms: nonCustodyTimes[j],
        prio: TYPE_TIE_PRIORITY[nonCustodyTimeline[j].type],
        delta: cashDeltaCents(nonCustodyTimeline[j]),
      });
    }
    for (let futureQIdx = qIdx + 1; futureQIdx < closedQuarters.length; futureQIdx++) {
      const fqKey = custodyIdempotencyKey(closedQuarters[futureQIdx]);
      const fqExisting = existingQuarterCustodyByKey.get(fqKey);
      if (fqExisting) {
        futureEvents.push({
          ms: parseIsoMs(fqExisting.executedAt, 'fqExisting.executedAt'),
          prio: TYPE_TIE_PRIORITY.custody,
          delta: cashDeltaCents(fqExisting),
        });
      }
    }
    futureEvents.sort((a, b) => (a.ms !== b.ms ? a.ms - b.ms : a.prio - b.prio));
    for (const ev of futureEvents) {
      simFutureCents += ev.delta;
      if (simFutureCents < minFutureCents) minFutureCents = simFutureCents;
    }

    const appendAvailableCents =
      baseEndCashCents + newInflowsBeforeCurrentQuarterCents - newCustodyEmittedCents;
    const safeAvailableEur = roundEur(
      Math.max(0, Math.min(minFutureCents, appendAvailableCents)) / 100,
    );

    const { charge, deferred } = limitCustodyToCash(totalDue, safeAvailableEur);
    deferredCustody = deferred;

    if (charge > 0) {
      const custodyOp: CustodyOperation = {
        id: key,
        portfolioId: portfolio.id,
        executedAt: closingIso,
        idempotencyKey: key,
        type: 'custody',
        amount: charge,
      };
      applyTimelineOp(custodyOp);
      emittedCustodyOps.push(custodyOp);
      newCustodyEmittedCents += Math.round(charge * 100);
    }
  }

  while (opIdx < nonCustodyTimeline.length) {
    applyTimelineOp(nonCustodyTimeline[opIdx]);
    opIdx++;
  }

  // 4. Lote nuevo en orden cronológico real y validación estricta con `appendOperation` (SBX-03).
  const newOperations = sortOperationsChronologically([
    ...contribPlan.operations,
    ...plannedDividends,
    ...emittedCustodyOps,
  ]);

  const workingAppendLedger: LedgerOperation[] = [...existingOperations];
  for (const op of newOperations) {
    const check = appendOperation(workingAppendLedger, op, applyOpts);
    if (!check.ok) {
      throw new Error(
        `accrual: operación devengada rechazada por el motor (${op.idempotencyKey}): ${check.reason}`,
      );
    }
    workingAppendLedger.push(op);
  }

  const finalDerived = deriveLedgerState(timelineOps, applyOpts);
  if (!finalDerived.ok) {
    throw new Error(
      `accrual: el libro cronológico resultante es inválido (${finalDerived.operationId}): ${finalDerived.reason}`,
    );
  }

  // 5. Avisos de custodia aplazada y splits sobre posiciones actualmente abiertas.
  if (deferredCustody > 0) {
    warnings.push(
      `Custodia pendiente de cobro por falta de efectivo: ${fmtEur(deferredCustody)} (se arrastrará al siguiente cierre trimestral).`,
    );
  }

  const splitWarnings = detectPositionSplits(finalDerived.state.positions, splitsByTicker, now);
  for (const sw of splitWarnings) {
    if (!warnings.includes(sw.message)) {
      warnings.push(sw.message);
    }
  }

  return {
    newOperations,
    allOperations: timelineOps,
    state: finalDerived.state,
    deferredCustody,
    splitWarnings,
    warnings,
  };
}
