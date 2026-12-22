// Reconstrucción en servidor de la serie diaria comparativa frente al plan automático (SBX-16).
//
// Utiliza únicamente utilidades puras del motor (`benchmark.ts`, `contributions.ts`, `ledger.ts`,
// `metrics.ts`, `accrual.ts`) y cierres diarios en EUR validados desde Yahoo Finance.
// El cliente nunca envía precios ni recalcula el histórico.
import { sortOperationsChronologically } from '../../src/engine/sandbox/accrual.js';
import {
  BENCHMARK_ETF,
  BENCHMARK_TICKER,
  buildBenchmarkFromOperations,
  buildValuationSeries,
  createPriceResolver,
  valueBenchmarkSeries,
} from '../../src/engine/sandbox/benchmark.js';
import type {
  BenchmarkPricePoint,
  BenchmarkPriceResolver,
  PriceTimelineEntry,
} from '../../src/engine/sandbox/benchmark.js';
import { resolvePortfolioStartedAt } from '../../src/engine/sandbox/contributions.js';
import { deriveLedgerState, roundEur, roundShares } from '../../src/engine/sandbox/ledger.js';
import { computePortfolioMetrics } from '../../src/engine/sandbox/metrics.js';
import { isSandboxTicker } from '../../src/data/sandboxCatalog.js';
import type {
  EUR,
  IsoDateTime,
  LedgerOperation,
  SandboxComparisonPoint,
  SandboxComparisonSummary,
  SandboxPortfolio,
} from '../../src/types/sandbox.js';
import { createYahooCorporateEventsProvider } from './quotes.js';
import type {
  CorporateEventsWindow,
  SandboxQuoteProvider,
  YahooChartFetcher,
} from './quotes.js';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_LOOKBACK_DAYS = 14;
const MAX_COMPARISON_DAYS = 36_500;

export interface DailyClosesSuccess {
  ok: true;
  ticker: string;
  yahooSymbol: string;
  currency: 'EUR';
  closes: BenchmarkPricePoint[];
}

export interface DailyClosesFailure {
  ok: false;
  code: 'unknown_ticker' | 'invalid_currency' | 'history_unavailable';
  reason: string;
}

export type DailyClosesResult = DailyClosesSuccess | DailyClosesFailure;

export interface SandboxDailyHistoryProvider {
  getDailyCloses(ticker: string, window: CorporateEventsWindow): Promise<DailyClosesResult>;
}

export interface SandboxComparisonData {
  points: SandboxComparisonPoint[];
  summary: SandboxComparisonSummary;
}

/**
 * Proveedor por defecto de cierres diarios en EUR respaldado por `yahooFinance.chart(..., { interval: '1d' })`.
 * Reutiliza la validación estricta de divisa EUR de `createYahooCorporateEventsProvider`.
 */
export function createYahooDailyHistoryProvider(
  chartFetcher?: YahooChartFetcher,
): SandboxDailyHistoryProvider {
  const eventsProvider = createYahooCorporateEventsProvider(chartFetcher);
  return {
    async getDailyCloses(ticker: string, window: CorporateEventsWindow): Promise<DailyClosesResult> {
      const res = await eventsProvider.getCorporateEvents(ticker, window);
      if (!res.ok) {
        return {
          ok: false,
          code: res.code === 'events_unavailable' ? 'history_unavailable' : res.code,
          reason: res.reason,
        };
      }
      return {
        ok: true,
        ticker: res.events.ticker,
        yahooSymbol: res.events.yahooSymbol,
        currency: 'EUR',
        closes: res.events.closes,
      };
    },
  };
}

function toUtcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function enumerateUtcDays(startDay: string, endDay: string): string[] {
  const startMs = Date.parse(`${startDay}T00:00:00.000Z`);
  const endMs = Date.parse(`${endDay}T00:00:00.000Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return [];
  }

  const totalDays = Math.floor((endMs - startMs) / ONE_DAY_MS) + 1;
  if (totalDays > MAX_COMPARISON_DAYS) {
    throw new Error('comparison: el rango histórico supera el máximo permitido.');
  }

  const days: string[] = [];
  for (let i = 0; i < totalDays; i++) {
    days.push(toUtcDay(startMs + i * ONE_DAY_MS));
  }
  return days;
}

function collectPortfolioTickers(operations: readonly LedgerOperation[]): string[] {
  const tickers = new Set<string>([BENCHMARK_TICKER]);
  for (const op of operations) {
    if ('ticker' in op && typeof op.ticker === 'string' && op.ticker.trim() !== '') {
      tickers.add(op.ticker.trim().toUpperCase());
    }
  }
  return [...tickers];
}

function normalizeDailyCloses(closes: readonly BenchmarkPricePoint[]): Map<string, { ms: number; price: EUR }> {
  const byDay = new Map<string, { ms: number; price: EUR }>();
  for (const point of closes) {
    const ms = Date.parse(point.date);
    if (!Number.isFinite(ms)) continue;
    if (typeof point.price !== 'number' || !Number.isFinite(point.price) || point.price <= 0) continue;
    const price = roundShares(point.price);
    if (price <= 0) continue;
    const day = toUtcDay(ms);
    const prev = byDay.get(day);
    if (!prev || ms >= prev.ms) {
      byDay.set(day, { ms, price });
    }
  }
  return byDay;
}

export interface BuildSandboxComparisonInput {
  portfolio: SandboxPortfolio;
  operations: readonly LedgerOperation[];
  nowIso: IsoDateTime;
  historyProvider: SandboxDailyHistoryProvider;
  quotesProvider: SandboxQuoteProvider;
}

/**
 * Reconstruye en el servidor la serie diaria de la cartera del usuario frente al plan automático
 * en `VWCE` desde el inicio efectivo de la cartera hasta `nowIso`.
 */
export async function buildSandboxPortfolioComparison(
  input: BuildSandboxComparisonInput,
): Promise<SandboxComparisonData> {
  const orderedOps = sortOperationsChronologically(input.operations);
  const derived = deriveLedgerState(orderedOps, { isKnownTicker: isSandboxTicker });
  if (!derived.ok) {
    throw new Error(`El libro de operaciones es inconsistente: ${derived.reason}`);
  }

  const nowMs = Date.parse(input.nowIso);
  if (!Number.isFinite(nowMs)) {
    throw new Error(`Fecha del servidor no válida (${input.nowIso}).`);
  }

  const startedAt = resolvePortfolioStartedAt(input.portfolio, orderedOps);
  let earliestMs = Date.parse(startedAt);
  let endMs = nowMs;
  for (const op of orderedOps) {
    const opMs = Date.parse(op.executedAt);
    if (Number.isFinite(opMs)) {
      if (opMs < earliestMs) earliestMs = opMs;
      if (opMs > endMs) endMs = opMs;
    }
  }

  const startDay = toUtcDay(earliestMs);
  const endDay = toUtcDay(endMs);
  const endIso = new Date(endMs).toISOString();
  const days = enumerateUtcDays(startDay, endDay);
  const lookbackFromIso = new Date(
    Math.max(0, Date.parse(`${startDay}T00:00:00.000Z`) - HISTORY_LOOKBACK_DAYS * ONE_DAY_MS),
  ).toISOString();

  const tickers = collectPortfolioTickers(orderedOps);
  const openTickers = new Set(derived.state.positions.map((pos) => pos.ticker));

  const resolverByTicker = new Map<string, BenchmarkPriceResolver>();

  await Promise.all(
    tickers.map(async (ticker) => {
      const historyRes = await input.historyProvider.getDailyCloses(ticker, {
        from: lookbackFromIso,
        to: endIso,
      });

      const byDay = historyRes.ok
        ? normalizeDailyCloses(historyRes.closes)
        : new Map<string, { ms: number; price: EUR }>();

      // Si todavía no existe barra diaria para hoy (cartera creada hoy o mercado abierto/fin de semana),
      // completamos el último día con la cotización actual validada en EUR del servidor.
      if (!byDay.has(endDay) && (ticker === BENCHMARK_TICKER || openTickers.has(ticker))) {
        const quoteRes = await input.quotesProvider.getQuote(ticker, input.nowIso);
        if (quoteRes.ok) {
          byDay.set(endDay, { ms: endMs, price: quoteRes.quote.price });
        }
      }

      const normalizedPoints: BenchmarkPricePoint[] = [...byDay.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([day, entry]) => ({
          date: `${day}T00:00:00.000Z`,
          price: entry.price,
        }));

      resolverByTicker.set(
        ticker,
        createPriceResolver(normalizedPoints, { fallbackToEarliest: true }),
      );
    }),
  );

  const vwceResolver = resolverByTicker.get(BENCHMARK_TICKER) ?? (() => undefined);

  const benchmark = buildBenchmarkFromOperations({
    brokerId: input.portfolio.brokerId,
    userOperations: orderedOps,
    resolvePrice: vwceResolver,
    asOf: endIso,
    ticker: BENCHMARK_ETF.ticker,
  });

  const timeline: PriceTimelineEntry[] = days.map((day) => {
    const valuationIso = day === endDay ? endIso : `${day}T23:59:59.999Z`;
    const prices: Record<string, number | undefined> = {};
    for (const ticker of tickers) {
      const resolved = resolverByTicker.get(ticker)?.(valuationIso);
      if (typeof resolved === 'number' && Number.isFinite(resolved) && resolved > 0) {
        prices[ticker] = resolved;
      }
    }
    return { date: valuationIso, prices };
  });

  const userSeries = buildValuationSeries(orderedOps, timeline);

  const vwceTimelinePoints: BenchmarkPricePoint[] = [];
  for (const entry of timeline) {
    const p = entry.prices[BENCHMARK_TICKER];
    if (typeof p === 'number' && Number.isFinite(p) && p > 0) {
      vwceTimelinePoints.push({ date: entry.date, price: p });
    }
  }

  const benchSeries =
    vwceTimelinePoints.length === timeline.length
      ? valueBenchmarkSeries(benchmark, vwceTimelinePoints)
      : buildValuationSeries(benchmark.operations, timeline);

  const userMetrics = computePortfolioMetrics(orderedOps, userSeries.points);
  const benchMetrics = computePortfolioMetrics(benchmark.operations, benchSeries.points);

  const points: SandboxComparisonPoint[] = days.map((day, idx) => {
    const u = userSeries.points[idx];
    const b = benchSeries.points[idx];
    return {
      date: day,
      portfolioValue: roundEur(u?.value ?? 0),
      benchmarkValue: roundEur(b?.value ?? 0),
      totalDeposited: roundEur(u?.totalDeposited ?? 0),
    };
  });

  const last = points[points.length - 1];
  const portfolioValue = last ? last.portfolioValue : 0;
  const benchmarkValue = last ? last.benchmarkValue : 0;
  const totalDeposited = last ? last.totalDeposited : 0;
  const differenceEur = roundEur(portfolioValue - benchmarkValue);
  const differencePct =
    benchmarkValue > 0 ? roundEur((differenceEur / benchmarkValue) * 100) : 0;

  const hasMissingPrices =
    userSeries.hasMissingPrices ||
    benchSeries.hasMissingPrices ||
    benchmark.skippedBuys.some((skip) => skip.reason === 'missing_price');

  return {
    points,
    summary: {
      portfolioValue,
      benchmarkValue,
      totalDeposited,
      differenceEur,
      differencePct,
      portfolioTwr: userMetrics.returns.totalReturn,
      portfolioMaxDrawdown: userMetrics.maxDrawdown.depth,
      benchmarkTwr: benchMetrics.returns.totalReturn,
      benchmarkMaxDrawdown: benchMetrics.maxDrawdown.depth,
      hasMissingPrices,
    },
  };
}
