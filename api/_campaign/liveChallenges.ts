// Servicio de dominio en servidor de los retos en vivo de campaña (SBX-25).
//
// Reglas clave:
//  - Tres retos: `live_2w` (14 días, exige >= 3 clases de activo distintas al cierre),
//    `live_1m` (30 días) y `live_3m` (90 días).
//  - Capital inicial obligatorio de 10.000 € y aportación mensual de 0 €.
//  - Un solo reto activo de cada tipo (`challengeId`) a la vez por usuario (se permiten tipos
//    distintos activos simultáneamente).
//  - Fecha de fin determinista: `endsAt = startedAt + durationDays * 86_400_000`.
//  - Mientras `now < endsAt` y `status === 'active'`, `live_buy` y `live_sell` operan ETFs de
//    `SANDBOX_CATALOG` al precio en EUR fijado por el servidor con comisiones del bróker.
//  - Si `now >= endsAt` o `status !== 'active'`, las órdenes se rechazan con `409 challenge_finished`
//    (evaluando y cerrando el reto si seguía activo).
//  - Al consultar `live_state` con `now >= endsAt`, la evaluación se congela estrictamente en
//    `endsAt`: devengo (dividendos y custodia) `<= endsAt` y cierres diarios en EUR `<= endsAt`,
//    sin consultar ni usar precios posteriores aunque el usuario abra el reto semanas más tarde.
//  - Si al cerrar falta algún precio o evento del proveedor, no se guarda puntuación: el reto sigue
//    `active` con `hasEnded: true`, sin admitir órdenes, y la evaluación se reintenta al abrirlo.
import { BROKER_CONFIGS } from '../../src/data/brokers.js';
import { getSandboxEtf, isSandboxTicker } from '../../src/data/sandboxCatalog.js';
import {
  detectPositionSplits,
  planPortfolioAccrual,
  sortOperationsChronologically,
  valuePositionsWithSplits,
} from '../../src/engine/sandbox/accrual.js';
import type { TickerCorporateEvents } from '../../src/engine/sandbox/accrual.js';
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
  LedgerValuationSnapshot,
  PriceTimelineEntry,
} from '../../src/engine/sandbox/benchmark.js';
import { resolvePortfolioStartedAt } from '../../src/engine/sandbox/contributions.js';
import {
  appendOperation,
  deriveLedgerState,
  roundEur,
  roundShares,
} from '../../src/engine/sandbox/ledger.js';
import { computePortfolioMetrics } from '../../src/engine/sandbox/metrics.js';
import {
  isSameManualOrder,
  quoteBrokerBuy,
  quoteBrokerSell,
} from '../../src/engine/sandbox/orders.js';
import type { ManualOrderRequest } from '../../src/engine/sandbox/orders.js';
import {
  CAMPAIGN_MAX_STARS_PER_LEVEL,
  bestStarsByLevel,
  getHeldAssetClasses,
  scoreCampaignPortfolio,
} from '../../src/engine/sandbox/scoring.js';
import {
  TAX_ESTIMATE_NOTE,
  estimateTaxes,
  netValueAfterTaxes,
} from '../../src/engine/sandbox/taxes.js';
import {
  CAMPAIGN_INITIAL_CAPITAL,
  CAMPAIGN_LIVE_CHALLENGE_IDS,
  CAMPAIGN_LIVE_MONTHLY_CONTRIBUTION,
} from '../../src/types/sandbox.js';
import type {
  BuyOperation,
  CampaignAttemptSummary,
  CampaignLiveChallengeDefinition,
  CampaignLiveChallengeId,
  CampaignScoreResult,
  CampaignStars,
  CorporateSplitEvent,
  EUR,
  IsoDateTime,
  LedgerOperation,
  LedgerState,
  LiveChallengeAbandonResponseBody,
  LiveChallengeActiveSummary,
  LiveChallengeComparisonPoint,
  LiveChallengeDiversificationProgress,
  LiveChallengeFinishedResult,
  LiveChallengeFinishedSummary,
  LiveChallengeMarketQuote,
  LiveChallengeOrderResponseBody,
  LiveChallengeStartResponseBody,
  LiveChallengeStateResponseBody,
  LiveChallengeStateSnapshot,
  LiveChallengeSummary,
  LiveChallengesResponseBody,
  Position,
  SandboxPortfolio,
  SellOperation,
  Shares,
  SplitWarning,
} from '../../src/types/sandbox.js';
import { selectTickersForCorporateEvents } from '../_sandbox/accrual.js';
import { createYahooDailyHistoryProvider } from '../_sandbox/history.js';
import type { SandboxDailyHistoryProvider } from '../_sandbox/history.js';
import type {
  SandboxCorporateEventsProvider,
  SandboxMarketQuote,
  SandboxQuoteProvider,
} from '../_sandbox/quotes.js';
import type { PortfolioRecord, SandboxStore } from '../_sandbox/store.js';
import {
  CAMPAIGN_LIVE_CHALLENGES,
  getCampaignLiveChallenge,
  toPublicCampaignLevel,
} from './levels.js';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_LOOKBACK_DAYS = 14;
const MAX_CHALLENGE_DAYS = 365;
const RECENT_FINISHED_LIMIT = 15;
const DEFAULT_LIVE_BROKER_ID = 'myinvestor';
const MAX_CREATION_KEY_LENGTH = 120;
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

export type LiveChallengeAction =
  | 'live_challenges'
  | 'live_start'
  | 'live_state'
  | 'live_buy'
  | 'live_sell'
  | 'live_abandon'
  | 'live_archive';

export type LiveChallengeErrorCode =
  | 'server_misconfigured'
  | 'invalid_broker'
  | 'invalid_creation_key'
  | 'invalid_idempotency_key'
  | 'invalid_level'
  | 'invalid_order'
  | 'invalid_amount'
  | 'invalid_shares'
  | 'invalid_portfolio'
  | 'invalid_operation'
  | 'insufficient_cash'
  | 'insufficient_shares'
  | 'unknown_ticker'
  | 'invalid_currency'
  | 'price_unavailable'
  | 'portfolio_not_found'
  | 'portfolio_not_active'
  | 'active_challenge_exists'
  | 'challenge_finished'
  | 'duplicate'
  | 'corrupted_ledger'
  | 'internal_error';

export interface LiveChallengeHttpResult {
  status: number;
  body:
    | { ok: false; code: LiveChallengeErrorCode; error: string; reason: string }
    | LiveChallengesResponseBody
    | LiveChallengeStartResponseBody
    | LiveChallengeStateResponseBody
    | LiveChallengeOrderResponseBody
    | LiveChallengeAbandonResponseBody;
}

export interface LiveChallengeRequestContext {
  action: LiveChallengeAction;
  userId: string;
  query: Record<string, string | string[] | undefined>;
  payload: Record<string, unknown>;
  store: SandboxStore;
  quotes: SandboxQuoteProvider;
  events?: SandboxCorporateEventsProvider;
  history?: SandboxDailyHistoryProvider;
  nowIso: IsoDateTime;
}

function fail(status: number, code: LiveChallengeErrorCode, reason: string): LiveChallengeHttpResult {
  return {
    status,
    body: { ok: false, code, error: reason, reason },
  };
}

function firstQueryString(val: string | string[] | undefined): string | undefined {
  if (typeof val === 'string') return val;
  if (Array.isArray(val) && typeof val[0] === 'string') return val[0];
  return undefined;
}

function statusForRejection(code: string): number {
  switch (code) {
    case 'invalid_amount':
    case 'invalid_shares':
    case 'unknown_ticker':
      return 400;
    case 'portfolio_not_found':
      return 404;
    case 'portfolio_not_active':
    case 'active_challenge_exists':
    case 'challenge_finished':
    case 'duplicate':
      return 409;
    default:
      return 422;
  }
}

function parseIsoMs(iso: IsoDateTime, label: string): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    throw new Error(`liveChallenges: fecha inválida en ${label} (${iso}).`);
  }
  return ms;
}

/** Calcula la fecha/hora exacta de cierre del reto (`startedAt + durationDays` días naturales). */
export function computeLiveChallengeEndsAt(startedAt: IsoDateTime, durationDays: number): IsoDateTime {
  const startMs = parseIsoMs(startedAt, 'startedAt');
  return new Date(startMs + durationDays * ONE_DAY_MS).toISOString();
}

function computeChallengeTiming(
  startedAt: IsoDateTime,
  endsAt: IsoDateTime,
  nowIso: IsoDateTime,
): { daysRemaining: number; remainingMs: number; hasEnded: boolean } {
  const nowMs = parseIsoMs(nowIso, 'nowIso');
  const endsMs = parseIsoMs(endsAt, 'endsAt');
  // Si el inicio estuviera corrupto, aseguramos no negativo.
  void parseIsoMs(startedAt, 'startedAt');
  const remainingMs = Math.max(0, endsMs - nowMs);
  const hasEnded = remainingMs === 0;
  const daysRemaining = hasEnded ? 0 : Math.ceil(remainingMs / ONE_DAY_MS);
  return { daysRemaining, remainingMs, hasEnded };
}

function enrichStateWithCatalog(state: LedgerState): LedgerState {
  const positions: Position[] = state.positions.map((pos) => {
    const etf = getSandboxEtf(pos.ticker);
    if (!etf) return pos;
    return {
      ...pos,
      assetClass: etf.assetClass,
      dividendPolicy: etf.dividendPolicy,
    };
  });
  return { ...state, positions };
}

function buildDiversificationProgress(
  operations: readonly LedgerOperation[],
  challenge: CampaignLiveChallengeDefinition,
): LiveChallengeDiversificationProgress {
  const heldAssetClasses = getHeldAssetClasses(operations);
  const requiredAssetClasses = challenge.minAssetClasses ?? null;
  const met =
    requiredAssetClasses === null ? true : heldAssetClasses.length >= requiredAssetClasses;
  return {
    requiredAssetClasses,
    heldAssetClasses,
    heldCount: heldAssetClasses.length,
    met,
  };
}

function resolveHistoryProvider(ctx: LiveChallengeRequestContext): SandboxDailyHistoryProvider {
  if (ctx.history) return ctx.history;
  if (ctx.events) {
    const eventsProvider = ctx.events;
    return {
      async getDailyCloses(ticker, window) {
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
  return createYahooDailyHistoryProvider();
}

// ─── Devengo de dividendos y custodia acotado a `cutoffIso` ───────────────────

interface LiveAccrualResult {
  operations: LedgerOperation[];
  deferredCustody: EUR;
  splitWarnings: SplitWarning[];
  warnings: string[];
  splitsByTicker: Record<string, readonly CorporateSplitEvent[]>;
  portfolioBecameInactive: boolean;
  /** El proveedor no devolvió los eventos de algún ETF: puede faltar un dividendo o una custodia. */
  missingEvents: boolean;
}

async function accrueLiveChallengeUpTo(params: {
  userId: string;
  portfolio: SandboxPortfolio;
  operations: LedgerOperation[];
  cutoffIso: IsoDateTime;
  store: SandboxStore;
  events?: SandboxCorporateEventsProvider;
  /** Al cerrar el reto, no registra nada si faltan eventos: el devengo quedaría fijado a medias. */
  requireAllEvents?: boolean;
}): Promise<LiveAccrualResult> {
  const { userId, portfolio, operations, cutoffIso, store, events, requireAllEvents } = params;
  const cutoffMs = parseIsoMs(cutoffIso, 'cutoffIso');

  const corporateEventsByTicker: Record<string, TickerCorporateEvents> = {};
  const splitsByTicker: Record<string, readonly CorporateSplitEvent[]> = {};
  const providerWarnings: string[] = [];

  if (events) {
    const targets = selectTickersForCorporateEvents(portfolio, operations, cutoffIso, {
      allowCampaignLive: true,
    });
    await Promise.all(
      targets.map(async (target) => {
        const res = await events.getCorporateEvents(target.ticker, {
          from: target.from,
          to: cutoffIso,
        });
        if (!res.ok) {
          providerWarnings.push(res.reason);
          return;
        }
        // Defensa en profundidad: descartamos cualquier evento o cierre posterior a `cutoffIso` (`endsAt`).
        const validDividends = res.events.dividends.filter((d) => {
          const ms = Date.parse(d.exDate);
          return Number.isFinite(ms) && ms <= cutoffMs;
        });
        const validSplits = res.events.splits.filter((s) => {
          const ms = Date.parse(s.date);
          return Number.isFinite(ms) && ms <= cutoffMs;
        });
        const validCloses = res.events.closes.filter((c) => {
          const ms = Date.parse(c.date);
          return Number.isFinite(ms) && ms <= cutoffMs;
        });

        if (validSplits.length > 0) {
          splitsByTicker[target.ticker] = validSplits;
        }
        corporateEventsByTicker[target.ticker] = {
          ticker: res.events.ticker,
          dividends: validDividends,
          splits: validSplits,
          closes: validCloses,
        };
      }),
    );
  }

  const missingEvents = providerWarnings.length > 0;
  if (missingEvents && requireAllEvents) {
    return {
      operations,
      deferredCustody: 0,
      splitWarnings: [],
      warnings: providerWarnings,
      splitsByTicker,
      portfolioBecameInactive: false,
      missingEvents,
    };
  }

  const plan = planPortfolioAccrual({
    portfolio,
    existingOperations: operations,
    now: cutoffIso,
    corporateEventsByTicker,
    initialWarnings: providerWarnings,
    allowCampaignLive: true,
  });

  if (plan.newOperations.length === 0) {
    return {
      operations,
      deferredCustody: plan.deferredCustody,
      splitWarnings: plan.splitWarnings,
      warnings: plan.warnings,
      splitsByTicker,
      portfolioBecameInactive: false,
      missingEvents,
    };
  }

  const appendRes = await store.appendOperations({
    userId,
    portfolioId: portfolio.id,
    operations: plan.newOperations,
  });

  if (!appendRes.ok) {
    if (appendRes.code === 'portfolio_not_active') {
      return {
        operations,
        deferredCustody: 0,
        splitWarnings: plan.splitWarnings,
        warnings: [...plan.warnings, appendRes.reason],
        splitsByTicker,
        portfolioBecameInactive: true,
        missingEvents,
      };
    }
    throw new Error(`No se pudo guardar el devengo del reto en vivo: ${appendRes.reason}`);
  }

  const updatedOps = await store.listOperations(userId, portfolio.id);
  return {
    operations: updatedOps,
    deferredCustody: plan.deferredCustody,
    splitWarnings: plan.splitWarnings,
    warnings: plan.warnings,
    splitsByTicker,
    portfolioBecameInactive: false,
    missingEvents,
  };
}

// ─── Evaluación congelada en `endsAt` con cierres diarios en EUR ───────────────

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
  if (totalDays > MAX_CHALLENGE_DAYS) {
    throw new Error('liveChallenges: el rango del reto supera el máximo permitido.');
  }
  const days: string[] = [];
  for (let i = 0; i < totalDays; i++) {
    days.push(toUtcDay(startMs + i * ONE_DAY_MS));
  }
  return days;
}

function collectTickersForChallenge(operations: readonly LedgerOperation[]): string[] {
  const tickers = new Set<string>([BENCHMARK_TICKER]);
  for (const op of operations) {
    if ('ticker' in op && typeof op.ticker === 'string' && op.ticker.trim() !== '') {
      tickers.add(op.ticker.trim().toUpperCase());
    }
  }
  return [...tickers];
}

function normalizeDailyClosesUpTo(
  closes: readonly BenchmarkPricePoint[],
  cutoffMs: number,
): Map<string, { ms: number; price: EUR }> {
  const byDay = new Map<string, { ms: number; price: EUR }>();
  for (const point of closes) {
    const ms = Date.parse(point.date);
    if (!Number.isFinite(ms) || ms > cutoffMs) continue;
    if (typeof point.price !== 'number' || !Number.isFinite(point.price) || point.price <= 0) {
      continue;
    }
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

interface FrozenEvaluationOutput {
  result: LiveChallengeFinishedResult;
  finalValuation: LedgerValuationSnapshot;
}

async function evaluateLiveChallengeAtEnd(params: {
  portfolio: SandboxPortfolio;
  challenge: CampaignLiveChallengeDefinition;
  operations: readonly LedgerOperation[];
  startedAt: IsoDateTime;
  endsAt: IsoDateTime;
  historyProvider: SandboxDailyHistoryProvider;
  persistedScore?: CampaignScoreResult | null;
}): Promise<FrozenEvaluationOutput> {
  const {
    portfolio,
    challenge,
    operations,
    startedAt,
    endsAt,
    historyProvider,
    persistedScore,
  } = params;

  const cutoffMs = parseIsoMs(endsAt, 'endsAt');
  const startMs = parseIsoMs(startedAt, 'startedAt');

  const orderedOps = sortOperationsChronologically(operations).filter(
    (op) => parseIsoMs(op.executedAt, 'op.executedAt') <= cutoffMs,
  );
  const derived = deriveLedgerState(orderedOps, { isKnownTicker: isSandboxTicker });
  if (!derived.ok) {
    throw new Error(`El libro de operaciones es inconsistente: ${derived.reason}`);
  }

  const startDay = toUtcDay(startMs);
  const endDay = toUtcDay(cutoffMs);
  const days = enumerateUtcDays(startDay, endDay);
  const lookbackFromIso = new Date(
    Math.max(0, Date.parse(`${startDay}T00:00:00.000Z`) - HISTORY_LOOKBACK_DAYS * ONE_DAY_MS),
  ).toISOString();

  const tickers = collectTickersForChallenge(orderedOps);
  const resolverByTicker = new Map<string, BenchmarkPriceResolver>();

  await Promise.all(
    tickers.map(async (ticker) => {
      const historyRes = await historyProvider.getDailyCloses(ticker, {
        from: lookbackFromIso,
        to: endsAt,
      });

      const byDay = historyRes.ok
        ? normalizeDailyClosesUpTo(historyRes.closes, cutoffMs)
        : new Map<string, { ms: number; price: EUR }>();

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
    brokerId: portfolio.brokerId,
    userOperations: orderedOps,
    resolvePrice: vwceResolver,
    asOf: endsAt,
    portfolioId: `benchmark:${portfolio.id}`,
    ticker: BENCHMARK_ETF.ticker,
    includeCustody: true,
  });

  const timeline: PriceTimelineEntry[] = days.map((day) => {
    const valuationIso = day === endDay ? endsAt : `${day}T23:59:59.999Z`;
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

  const userFinalPoint = userSeries.points[userSeries.points.length - 1];
  const benchmarkFinalPoint = benchSeries.points[benchSeries.points.length - 1];

  const score =
    persistedScore ??
    scoreCampaignPortfolio({
      completed: true,
      operations: orderedOps,
      valuations: userSeries.points.map((p) => ({ date: p.date, value: p.value })),
      benchmarkFinalValue: benchmarkFinalPoint.value,
      maxDrawdownLimit: challenge.maxDrawdownLimit,
      minAssetClasses: challenge.minAssetClasses,
    });

  const taxRes = estimateTaxes(orderedOps, { isKnownTicker: isSandboxTicker });
  if (!taxRes.ok) {
    throw new Error(`No se pudieron calcular los impuestos al cerrar el reto: ${taxRes.reason}`);
  }

  const userMetricsFull = computePortfolioMetrics(orderedOps, userSeries.points, {
    estimatedTaxes: taxRes.estimate.provision,
  });
  const benchmarkMetricsFull = computePortfolioMetrics(benchmark.operations, benchSeries.points);

  const comparisonSeries: LiveChallengeComparisonPoint[] = days.map((day, idx) => {
    const u = userSeries.points[idx];
    const b = benchSeries.points[idx];
    return {
      date: day,
      userValue: roundEur(u?.value ?? 0),
      benchmarkValue: roundEur(b?.value ?? 0),
      totalDeposited: roundEur(u?.totalDeposited ?? 0),
    };
  });

  const hasMissingPrices =
    userSeries.hasMissingPrices ||
    benchSeries.hasMissingPrices ||
    benchmark.skippedBuys.some((skip) => skip.reason === 'missing_price');

  const finalValue = roundEur(userFinalPoint.value);
  const netValue = netValueAfterTaxes(finalValue, taxRes.estimate);

  return {
    finalValuation: userFinalPoint,
    result: {
      score,
      benchmarkTicker: 'VWCE',
      benchmarkMetrics: {
        totalReturn: benchmarkMetricsFull.returns.totalReturn,
        maxDrawdown: benchmarkMetricsFull.maxDrawdown.depth,
        fees: benchmarkMetricsFull.costs.fees,
        custody: benchmarkMetricsFull.costs.custody,
        finalValue: roundEur(benchmarkFinalPoint.value),
      },
      userMetrics: {
        totalReturn: userMetricsFull.returns.totalReturn,
        maxDrawdown: userMetricsFull.maxDrawdown.depth,
        fees: userMetricsFull.costs.fees,
        custody: userMetricsFull.costs.custody,
        estimatedTaxes: taxRes.estimate.provision,
        finalValue,
        netValue,
      },
      comparisonSeries,
      hasMissingPrices,
      finishedAt: endsAt,
    },
  };
}

// ─── Construcción de snapshots ───────────────────────────────────────────────

async function buildLiveChallengeActiveSnapshot(params: {
  portfolio: SandboxPortfolio;
  challenge: CampaignLiveChallengeDefinition;
  operations: LedgerOperation[];
  startedAt: IsoDateTime;
  endsAt: IsoDateTime;
  nowIso: IsoDateTime;
  accrual: Pick<LiveAccrualResult, 'deferredCustody' | 'warnings' | 'splitsByTicker'>;
  quotesProvider: SandboxQuoteProvider;
  knownQuotes?: ReadonlyMap<string, SandboxMarketQuote>;
}): Promise<{ ok: true; snapshot: LiveChallengeStateSnapshot } | LiveChallengeHttpResult> {
  const {
    portfolio,
    challenge,
    operations,
    startedAt,
    endsAt,
    nowIso,
    accrual,
    quotesProvider,
    knownQuotes,
  } = params;

  const derived = deriveLedgerState(operations, { isKnownTicker: isSandboxTicker });
  if (!derived.ok) {
    return fail(500, 'corrupted_ledger', `El libro de operaciones es inconsistente: ${derived.reason}`);
  }
  const state = enrichStateWithCatalog(derived.state);

  const taxRes = estimateTaxes(operations, { isKnownTicker: isSandboxTicker });
  if (!taxRes.ok) {
    return fail(500, 'corrupted_ledger', `No se pudieron estimar los impuestos: ${taxRes.reason}`);
  }

  const prices: Record<string, number | undefined> = {};
  const quotes: Record<string, LiveChallengeMarketQuote> = {};
  const quoteErrors: Record<string, string> = {};

  if (portfolio.status === 'active') {
    await Promise.all(
      state.positions.map(async (pos) => {
        const cached = knownQuotes?.get(pos.ticker);
        if (cached) {
          prices[pos.ticker] = cached.price;
          quotes[pos.ticker] = cached;
          return;
        }
        const q = await quotesProvider.getQuote(pos.ticker, nowIso);
        if (q.ok) {
          prices[pos.ticker] = q.quote.price;
          quotes[pos.ticker] = q.quote;
        } else {
          quoteErrors[pos.ticker] = q.reason;
        }
      }),
    );
  }

  const activeSplitWarnings = detectPositionSplits(state.positions, accrual.splitsByTicker, nowIso);
  const valued = valuePositionsWithSplits(state, prices, activeSplitWarnings);
  const netValue = netValueAfterTaxes(valued.totalValue, taxRes.estimate);

  const timing = computeChallengeTiming(startedAt, endsAt, nowIso);
  const diversification = buildDiversificationProgress(operations, challenge);

  return {
    ok: true,
    snapshot: {
      portfolio,
      challenge: toPublicCampaignLevel(challenge),
      startedAt,
      endsAt,
      daysRemaining: timing.daysRemaining,
      remainingMs: timing.remainingMs,
      hasEnded: timing.hasEnded,
      canTrade: portfolio.status === 'active' && !timing.hasEnded,
      diversification,
      operations,
      state,
      valuation: {
        positionsValue: valued.positionsValue,
        totalValue: valued.totalValue,
        netValue,
        missingPrices: valued.missingPrices,
        quotes,
        quoteErrors,
        splitWarnings: activeSplitWarnings,
        asOf: nowIso,
      },
      taxes: taxRes.estimate,
      taxNote: TAX_ESTIMATE_NOTE,
      deferredCustody: accrual.deferredCustody,
      accrualWarnings: accrual.warnings,
      result: null,
    },
  };
}

function buildLiveChallengeFinishedSnapshot(params: {
  portfolio: SandboxPortfolio;
  challenge: CampaignLiveChallengeDefinition;
  operations: LedgerOperation[];
  startedAt: IsoDateTime;
  endsAt: IsoDateTime;
  evaluation: FrozenEvaluationOutput;
  accrualWarnings?: string[];
  deferredCustody?: EUR;
}): { ok: true; snapshot: LiveChallengeStateSnapshot } | LiveChallengeHttpResult {
  const {
    portfolio,
    challenge,
    operations,
    startedAt,
    endsAt,
    evaluation,
    accrualWarnings = [],
    deferredCustody = 0,
  } = params;

  const derived = deriveLedgerState(operations, { isKnownTicker: isSandboxTicker });
  if (!derived.ok) {
    return fail(500, 'corrupted_ledger', `El libro de operaciones es inconsistente: ${derived.reason}`);
  }
  const state = enrichStateWithCatalog(derived.state);

  const taxRes = estimateTaxes(operations, { isKnownTicker: isSandboxTicker });
  if (!taxRes.ok) {
    return fail(500, 'corrupted_ledger', `No se pudieron estimar los impuestos: ${taxRes.reason}`);
  }

  const diversification = buildDiversificationProgress(operations, challenge);
  const totalValue = roundEur(evaluation.finalValuation.value);
  const positionsValue = roundEur(evaluation.finalValuation.positionsValue);
  const netValue = netValueAfterTaxes(totalValue, taxRes.estimate);

  return {
    ok: true,
    snapshot: {
      portfolio,
      challenge: toPublicCampaignLevel(challenge),
      startedAt,
      endsAt,
      daysRemaining: 0,
      remainingMs: 0,
      hasEnded: true,
      canTrade: false,
      diversification,
      operations,
      state,
      valuation: {
        positionsValue,
        totalValue,
        netValue,
        missingPrices: evaluation.finalValuation.missingPrices,
        quotes: {},
        quoteErrors: {},
        splitWarnings: [],
        asOf: endsAt,
      },
      taxes: taxRes.estimate,
      taxNote: TAX_ESTIMATE_NOTE,
      deferredCustody,
      accrualWarnings,
      result: evaluation.result,
    },
  };
}

// ─── Cierre idempotente al superar `endsAt` ──────────────────────────────────

interface EnsureClosedOutcome {
  ok: true;
  portfolio: SandboxPortfolio;
  operations: LedgerOperation[];
  startedAt: IsoDateTime;
  endsAt: IsoDateTime;
  justFinished: boolean;
  evaluation: FrozenEvaluationOutput;
  accrualWarnings: string[];
  deferredCustody: EUR;
}

/**
 * El plazo terminó, pero faltan datos del proveedor para puntuar. El reto sigue `active` y sin
 * estrellas: una puntuación guardada ya no se recalcula, así que no se guarda ninguna dudosa.
 */
interface EvaluationPendingOutcome {
  evaluationPending: true;
  operations: LedgerOperation[];
  accrual: LiveAccrualResult;
}

async function closeExpiredLiveChallenge(params: {
  ctx: LiveChallengeRequestContext;
  record: PortfolioRecord;
  challenge: CampaignLiveChallengeDefinition;
  operations: LedgerOperation[];
  startedAt: IsoDateTime;
  endsAt: IsoDateTime;
}): Promise<EnsureClosedOutcome | EvaluationPendingOutcome | LiveChallengeHttpResult> {
  const { ctx, record, challenge, startedAt, endsAt } = params;
  let operations = params.operations;

  const accrual = await accrueLiveChallengeUpTo({
    userId: ctx.userId,
    portfolio: record.portfolio,
    operations,
    cutoffIso: endsAt,
    store: ctx.store,
    events: ctx.events,
    requireAllEvents: true,
  });
  if (accrual.missingEvents) {
    return { evaluationPending: true, operations, accrual };
  }

  if (accrual.portfolioBecameInactive) {
    const reloaded = await ctx.store.findPortfolioById(ctx.userId, record.portfolio.id);
    if (!reloaded) {
      return fail(404, 'portfolio_not_found', 'No se encontró el reto en vivo.');
    }
    operations = await ctx.store.listOperations(ctx.userId, reloaded.portfolio.id);
    const historyProvider = resolveHistoryProvider(ctx);
    const evaluation = await evaluateLiveChallengeAtEnd({
      portfolio: reloaded.portfolio,
      challenge,
      operations,
      startedAt,
      endsAt,
      historyProvider,
      persistedScore: reloaded.portfolio.scoreSummary,
    });
    return {
      ok: true,
      portfolio: reloaded.portfolio,
      operations,
      startedAt,
      endsAt,
      justFinished: false,
      evaluation,
      accrualWarnings: accrual.warnings,
      deferredCustody: accrual.deferredCustody,
    };
  }

  operations = accrual.operations;
  const historyProvider = resolveHistoryProvider(ctx);
  const evaluation = await evaluateLiveChallengeAtEnd({
    portfolio: record.portfolio,
    challenge,
    operations,
    startedAt,
    endsAt,
    historyProvider,
  });
  // Todo lo que hay en el libro se compró dentro del plazo con cotización del servidor, así que una
  // serie sin cierres es siempre un fallo del proveedor, no un ETF sin historia.
  if (evaluation.result.hasMissingPrices) {
    return { evaluationPending: true, operations, accrual };
  }

  const finishedRecord = await ctx.store.updatePortfolio!({
    userId: ctx.userId,
    portfolioId: record.portfolio.id,
    expectedStatus: 'active',
    status: 'finished',
    stars: evaluation.result.score.stars,
    scoreSummary: evaluation.result.score,
    finishedAt: endsAt,
  });

  if (!finishedRecord) {
    const reloaded = await ctx.store.findPortfolioById(ctx.userId, record.portfolio.id);
    if (!reloaded || reloaded.portfolio.mode !== 'campaign_live') {
      return fail(404, 'portfolio_not_found', 'No se encontró el reto en vivo al cerrarlo.');
    }
    if (reloaded.portfolio.status !== 'finished') {
      return fail(409, 'challenge_finished', 'El reto en vivo ya no está activo.');
    }
    const finalOps = await ctx.store.listOperations(ctx.userId, reloaded.portfolio.id);
    const reloadedEval = await evaluateLiveChallengeAtEnd({
      portfolio: reloaded.portfolio,
      challenge,
      operations: finalOps,
      startedAt,
      endsAt: reloaded.portfolio.finishedAt ?? endsAt,
      historyProvider,
      persistedScore: reloaded.portfolio.scoreSummary,
    });
    return {
      ok: true,
      portfolio: reloaded.portfolio,
      operations: finalOps,
      startedAt,
      endsAt: reloaded.portfolio.finishedAt ?? endsAt,
      justFinished: false,
      evaluation: reloadedEval,
      accrualWarnings: accrual.warnings,
      deferredCustody: accrual.deferredCustody,
    };
  }

  return {
    ok: true,
    portfolio: finishedRecord.portfolio,
    operations,
    startedAt,
    endsAt,
    justFinished: true,
    evaluation,
    accrualWarnings: accrual.warnings,
    deferredCustody: accrual.deferredCustody,
  };
}

// ─── Validación de órdenes de retos en vivo (catálogo SANDBOX_CATALOG) ────────

interface ValidatedLiveOrderInput {
  ticker: string;
  shares?: Shares;
  budget?: EUR;
  idempotencyKey: string;
}

function validateLiveOrderInput(
  side: 'buy' | 'sell',
  payload: Record<string, unknown>,
): { ok: true; value: ValidatedLiveOrderInput } | LiveChallengeHttpResult {
  const rawTicker = typeof payload.ticker === 'string' ? payload.ticker.trim().toUpperCase() : '';
  if (!rawTicker) {
    return fail(
      400,
      'unknown_ticker',
      side === 'buy' ? 'Falta el ticker del ETF a comprar.' : 'Falta el ticker del ETF a vender.',
    );
  }
  const etf = getSandboxEtf(rawTicker);
  if (!etf) {
    return fail(400, 'unknown_ticker', `El ETF ${rawTicker} no pertenece al catálogo del simulador.`);
  }

  const idempotencyKey =
    typeof payload.idempotencyKey === 'string' ? payload.idempotencyKey.trim() : '';
  if (!idempotencyKey || idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    return fail(
      400,
      'invalid_idempotency_key',
      `Falta la clave de idempotencia (idempotencyKey, entre 1 y ${MAX_IDEMPOTENCY_KEY_LENGTH} caracteres).`,
    );
  }

  const hasShares = payload.shares !== undefined && payload.shares !== null;
  if (side === 'buy') {
    const hasBudget = payload.budget !== undefined && payload.budget !== null;
    if (hasShares === hasBudget) {
      return fail(
        400,
        'invalid_order',
        'Indica el número de participaciones (shares) o el importe total a invertir (budget), pero no ambos.',
      );
    }
    if (hasShares) {
      if (typeof payload.shares !== 'number' || !Number.isFinite(payload.shares)) {
        return fail(400, 'invalid_shares', 'El número de participaciones no es válido.');
      }
      return { ok: true, value: { ticker: etf.ticker, shares: payload.shares, idempotencyKey } };
    }
    if (typeof payload.budget !== 'number' || !Number.isFinite(payload.budget)) {
      return fail(400, 'invalid_amount', 'El importe a invertir no es un número válido.');
    }
    return { ok: true, value: { ticker: etf.ticker, budget: payload.budget, idempotencyKey } };
  }

  const sellAll = payload.sellAll === true;
  if (sellAll && hasShares) {
    return fail(
      400,
      'invalid_order',
      'Indica las participaciones a vender o vender toda la posición (sellAll), pero no ambos.',
    );
  }
  if (hasShares) {
    if (typeof payload.shares !== 'number' || !Number.isFinite(payload.shares)) {
      return fail(400, 'invalid_shares', 'El número de participaciones a vender no es válido.');
    }
    return { ok: true, value: { ticker: etf.ticker, shares: payload.shares, idempotencyKey } };
  }
  return { ok: true, value: { ticker: etf.ticker, idempotencyKey } };
}

function buildExistingOrderQuoteInfo(op: BuyOperation | SellOperation): LiveChallengeMarketQuote {
  const etf = getSandboxEtf(op.ticker);
  return {
    ticker: op.ticker,
    yahooSymbol: etf?.yahooSymbol ?? op.ticker,
    price: op.price,
    currency: 'EUR',
    priceAsOf: op.executedAt,
    marketState: 'HISTORICAL_FILL',
    isMarketOpen: false,
    exchange: null,
  };
}

// ─── Handler principal de retos en vivo ──────────────────────────────────────

/**
 * Ejecuta las acciones de retos en vivo (`live_challenges`, `live_start`, `live_state`,
 * `live_buy`, `live_sell`, `live_abandon`, `live_archive`) dentro de `/api/sandbox`.
 */
export async function handleLiveChallengeRequest(
  ctx: LiveChallengeRequestContext,
): Promise<LiveChallengeHttpResult> {
  const { action, userId, query, payload, store, quotes, nowIso } = ctx;

  if (!store.listPortfolios || !store.updatePortfolio) {
    return fail(
      500,
      'server_misconfigured',
      'El almacén de carteras no soporta operaciones de retos en vivo.',
    );
  }

  // ─── 1. live_challenges ────────────────────────────────────────────────────
  if (action === 'live_challenges') {
    const records = await store.listPortfolios(userId, 'campaign_live');

    const attempts: CampaignAttemptSummary[] = [];
    const completedCountById = new Map<CampaignLiveChallengeId, number>();
    const activeByChallenge = new Map<CampaignLiveChallengeId, LiveChallengeActiveSummary>();
    const recentFinished: LiveChallengeFinishedSummary[] = [];

    for (const record of records) {
      const p = record.portfolio;
      const challenge = getCampaignLiveChallenge(p.level ?? '');
      if (!challenge) continue;

      if (p.status === 'finished') {
        const stars = p.stars ?? p.scoreSummary?.stars ?? 0;
        attempts.push({ levelId: challenge.id, stars });
        completedCountById.set(challenge.id, (completedCountById.get(challenge.id) ?? 0) + 1);

        if (recentFinished.length < RECENT_FINISHED_LIMIT) {
          const ops = await store.listOperations(userId, p.id);
          const startedAt = resolvePortfolioStartedAt(p, ops);
          const endsAt = computeLiveChallengeEndsAt(startedAt, challenge.durationDays);
          recentFinished.push({
            portfolioId: p.id,
            challengeId: challenge.id,
            publicTitle: challenge.publicTitle,
            brokerId: p.brokerId,
            startedAt,
            endsAt,
            finishedAt: p.finishedAt ?? endsAt,
            stars,
            scoreSummary: p.scoreSummary ?? null,
          });
        }
      } else if (p.status === 'active' && !activeByChallenge.has(challenge.id)) {
        const ops = await store.listOperations(userId, p.id);
        const startedAt = resolvePortfolioStartedAt(p, ops);
        const endsAt = computeLiveChallengeEndsAt(startedAt, challenge.durationDays);
        const timing = computeChallengeTiming(startedAt, endsAt, nowIso);
        activeByChallenge.set(challenge.id, {
          portfolioId: p.id,
          challengeId: challenge.id,
          publicTitle: challenge.publicTitle,
          brokerId: p.brokerId,
          startedAt,
          endsAt,
          daysRemaining: timing.daysRemaining,
          remainingMs: timing.remainingMs,
          hasEnded: timing.hasEnded,
          createdAt: p.createdAt,
        });
      }
    }

    const bestStarsRaw = bestStarsByLevel(attempts);
    const bestStars: Partial<Record<CampaignLiveChallengeId, CampaignStars>> = {};
    let earned = 0;
    for (const id of CAMPAIGN_LIVE_CHALLENGE_IDS) {
      const s = bestStarsRaw[id];
      if (s !== undefined) {
        bestStars[id] = s;
        earned += s;
      }
    }

    const challenges: LiveChallengeSummary[] = CAMPAIGN_LIVE_CHALLENGES.map((challenge) => ({
      challenge: toPublicCampaignLevel(challenge),
      bestStars: bestStars[challenge.id] ?? 0,
      completedCount: completedCountById.get(challenge.id) ?? 0,
      activeAttempt: activeByChallenge.get(challenge.id) ?? null,
    }));

    const activeChallenges = CAMPAIGN_LIVE_CHALLENGE_IDS.map((id) => activeByChallenge.get(id)).filter(
      (item): item is LiveChallengeActiveSummary => item !== undefined,
    );

    return {
      status: 200,
      body: {
        ok: true,
        challenges,
        activeChallenges,
        recentFinished,
        bestStars,
        totalStars: {
          earned,
          maxPossible: CAMPAIGN_LIVE_CHALLENGES.length * CAMPAIGN_MAX_STARS_PER_LEVEL,
        },
      },
    };
  }

  // ─── 2. live_start ─────────────────────────────────────────────────────────
  if (action === 'live_start') {
    const rawChallengeId =
      typeof payload.challengeId === 'string'
        ? payload.challengeId.trim()
        : typeof payload.levelId === 'string'
          ? payload.levelId.trim()
          : '';
    const challenge = getCampaignLiveChallenge(rawChallengeId);
    if (!challenge) {
      return fail(
        400,
        'invalid_level',
        'El reto en vivo indicado no existe (usa live_2w, live_1m o live_3m).',
      );
    }

    const brokerId =
      typeof payload.brokerId === 'string' && payload.brokerId.trim() !== ''
        ? payload.brokerId.trim()
        : DEFAULT_LIVE_BROKER_ID;
    if (!BROKER_CONFIGS.some((b) => b.id === brokerId)) {
      return fail(400, 'invalid_broker', 'Selecciona un bróker válido para el reto en vivo.');
    }

    const creationKey = typeof payload.creationKey === 'string' ? payload.creationKey.trim() : '';
    if (!creationKey || creationKey.length > MAX_CREATION_KEY_LENGTH) {
      return fail(
        400,
        'invalid_creation_key',
        `Falta la clave de creación (creationKey, entre 1 y ${MAX_CREATION_KEY_LENGTH} caracteres).`,
      );
    }

    // 1. Idempotencia: repetir `creationKey` devuelve el mismo reto si coinciden tipo y bróker.
    const existingByKey = await store.findPortfolioByCreationKey(userId, creationKey);
    if (existingByKey) {
      if (
        existingByKey.portfolio.mode !== 'campaign_live' ||
        existingByKey.portfolio.level !== challenge.id ||
        existingByKey.portfolio.brokerId !== brokerId
      ) {
        return fail(
          409,
          'duplicate',
          'Esa clave de creación ya pertenece a otra partida o reto, o se usó con otro bróker.',
        );
      }
      const existingOps = await store.listOperations(userId, existingByKey.portfolio.id);
      const startedAt = resolvePortfolioStartedAt(existingByKey.portfolio, existingOps);
      const endsAt = computeLiveChallengeEndsAt(startedAt, challenge.durationDays);

      if (existingByKey.portfolio.status === 'finished') {
        const evaluation = await evaluateLiveChallengeAtEnd({
          portfolio: existingByKey.portfolio,
          challenge,
          operations: existingOps,
          startedAt,
          endsAt,
          historyProvider: resolveHistoryProvider(ctx),
          persistedScore: existingByKey.portfolio.scoreSummary,
        });
        const snap = buildLiveChallengeFinishedSnapshot({
          portfolio: existingByKey.portfolio,
          challenge,
          operations: existingOps,
          startedAt,
          endsAt,
          evaluation,
        });
        if (!('snapshot' in snap)) return snap;
        return { status: 200, body: { ok: true, created: false, ...snap.snapshot } };
      }

      const snap = await buildLiveChallengeActiveSnapshot({
        portfolio: existingByKey.portfolio,
        challenge,
        operations: existingOps,
        startedAt,
        endsAt,
        nowIso,
        accrual: { deferredCustody: 0, warnings: [], splitsByTicker: {} },
        quotesProvider: quotes,
      });
      if (!('snapshot' in snap)) return snap;
      return { status: 200, body: { ok: true, created: false, ...snap.snapshot } };
    }

    // 2. Un solo reto activo de cada tipo (`challengeId`) por usuario.
    const existingPortfolios = await store.listPortfolios(userId, 'campaign_live');
    const sameTypeActive = existingPortfolios.find(
      (r) => r.portfolio.status === 'active' && r.portfolio.level === challenge.id,
    );
    if (sameTypeActive) {
      return fail(
        409,
        'active_challenge_exists',
        `Ya tienes un ${challenge.publicTitle.toLowerCase()} activo. Complétalo o abandónalo antes de iniciar otro.`,
      );
    }

    // 3. Alta con capital obligatorio de 10.000 € y aportación mensual de 0 €.
    const createdRes = await store.createPortfolio({
      userId,
      creationKey,
      mode: 'campaign_live',
      brokerId,
      initialCapital: CAMPAIGN_INITIAL_CAPITAL,
      monthlyContribution: CAMPAIGN_LIVE_MONTHLY_CONTRIBUTION,
      level: challenge.id,
      simulatedMonth: null,
      startedAt: nowIso,
    });

    if (!createdRes.ok) {
      return fail(
        statusForRejection(createdRes.code),
        (createdRes.code as LiveChallengeErrorCode) || 'invalid_operation',
        createdRes.reason,
      );
    }

    const createdRecord = await store.findPortfolioById(userId, createdRes.portfolioId);
    if (!createdRecord) {
      return fail(500, 'internal_error', 'No se pudo cargar el reto en vivo recién creado.');
    }
    const ops = await store.listOperations(userId, createdRecord.portfolio.id);
    const startedAt = resolvePortfolioStartedAt(createdRecord.portfolio, ops);
    const endsAt = computeLiveChallengeEndsAt(startedAt, challenge.durationDays);

    const snap = await buildLiveChallengeActiveSnapshot({
      portfolio: createdRecord.portfolio,
      challenge,
      operations: ops,
      startedAt,
      endsAt,
      nowIso,
      accrual: { deferredCustody: 0, warnings: [], splitsByTicker: {} },
      quotesProvider: quotes,
    });
    if (!('snapshot' in snap)) return snap;

    return {
      status: createdRes.created ? 201 : 200,
      body: { ok: true, created: createdRes.created, ...snap.snapshot },
    };
  }

  // ─── A partir de aquí se requiere `portfolioId` explícito ──────────────────
  const portfolioId =
    firstQueryString(query.portfolioId)?.trim() ||
    (typeof payload.portfolioId === 'string' ? payload.portfolioId.trim() : '');
  if (!portfolioId) {
    return fail(400, 'invalid_portfolio', 'Falta el identificador del reto (portfolioId).');
  }

  const record = await store.findPortfolioById(userId, portfolioId);
  if (!record || record.portfolio.mode !== 'campaign_live') {
    return fail(404, 'portfolio_not_found', 'No se encontró el reto en vivo solicitado.');
  }

  const challenge = getCampaignLiveChallenge(record.portfolio.level ?? '');
  if (!challenge) {
    return fail(500, 'corrupted_ledger', 'El reto en vivo tiene un identificador desconocido.');
  }

  const initialOps = await store.listOperations(userId, record.portfolio.id);
  const startedAt = resolvePortfolioStartedAt(record.portfolio, initialOps);
  const endsAt = computeLiveChallengeEndsAt(startedAt, challenge.durationDays);
  const nowMs = parseIsoMs(nowIso, 'nowIso');
  const endsMs = parseIsoMs(endsAt, 'endsAt');

  // ─── 3. live_state ─────────────────────────────────────────────────────────
  if (action === 'live_state') {
    if (record.portfolio.status === 'active' && nowMs >= endsMs) {
      const closed = await closeExpiredLiveChallenge({
        ctx,
        record,
        challenge,
        operations: initialOps,
        startedAt,
        endsAt,
      });
      if ('evaluationPending' in closed) {
        const pendingSnap = await buildLiveChallengeActiveSnapshot({
          portfolio: record.portfolio,
          challenge,
          operations: closed.operations,
          startedAt,
          endsAt,
          nowIso,
          accrual: closed.accrual,
          quotesProvider: quotes,
        });
        if (!('snapshot' in pendingSnap)) return pendingSnap;
        return {
          status: 200,
          body: { ok: true, justFinished: false, ...pendingSnap.snapshot },
        };
      }
      if (!('evaluation' in closed)) return closed;

      const snap = buildLiveChallengeFinishedSnapshot({
        portfolio: closed.portfolio,
        challenge,
        operations: closed.operations,
        startedAt: closed.startedAt,
        endsAt: closed.endsAt,
        evaluation: closed.evaluation,
        accrualWarnings: closed.accrualWarnings,
        deferredCustody: closed.deferredCustody,
      });
      if (!('snapshot' in snap)) return snap;

      return {
        status: 200,
        body: { ok: true, justFinished: closed.justFinished, ...snap.snapshot },
      };
    }

    if (record.portfolio.status === 'finished') {
      const cutoffIso = record.portfolio.finishedAt ?? endsAt;
      const evaluation = await evaluateLiveChallengeAtEnd({
        portfolio: record.portfolio,
        challenge,
        operations: initialOps,
        startedAt,
        endsAt: cutoffIso,
        historyProvider: resolveHistoryProvider(ctx),
        persistedScore: record.portfolio.scoreSummary,
      });

      const snap = buildLiveChallengeFinishedSnapshot({
        portfolio: record.portfolio,
        challenge,
        operations: initialOps,
        startedAt,
        endsAt: cutoffIso,
        evaluation,
      });
      if (!('snapshot' in snap)) return snap;

      return {
        status: 200,
        body: { ok: true, justFinished: false, ...snap.snapshot },
      };
    }

    if (record.portfolio.status === 'archived') {
      const snap = await buildLiveChallengeActiveSnapshot({
        portfolio: record.portfolio,
        challenge,
        operations: initialOps,
        startedAt,
        endsAt,
        nowIso,
        accrual: { deferredCustody: 0, warnings: [], splitsByTicker: {} },
        quotesProvider: quotes,
      });
      if (!('snapshot' in snap)) return snap;
      return { status: 200, body: { ok: true, justFinished: false, ...snap.snapshot } };
    }

    // `status === 'active'` y `now < endsAt`: devenga dividendos/custodia <= `nowIso` y valora en vivo.
    const accrual = await accrueLiveChallengeUpTo({
      userId,
      portfolio: record.portfolio,
      operations: initialOps,
      cutoffIso: nowIso,
      store,
      events: ctx.events,
    });

    const snap = await buildLiveChallengeActiveSnapshot({
      portfolio: record.portfolio,
      challenge,
      operations: accrual.operations,
      startedAt,
      endsAt,
      nowIso,
      accrual,
      quotesProvider: quotes,
    });
    if (!('snapshot' in snap)) return snap;

    return {
      status: 200,
      body: { ok: true, justFinished: false, ...snap.snapshot },
    };
  }

  // ─── 4. live_abandon / live_archive ────────────────────────────────────────
  if (action === 'live_abandon' || action === 'live_archive') {
    if (record.portfolio.status === 'finished') {
      return fail(409, 'challenge_finished', 'El reto ya finalizó y no puede abandonarse.');
    }
    if (record.portfolio.status === 'active' && nowMs >= endsMs) {
      const closed = await closeExpiredLiveChallenge({
        ctx,
        record,
        challenge,
        operations: initialOps,
        startedAt,
        endsAt,
      });
      // Con la evaluación pendiente sí se puede abandonar: si el precio de un ETF no volviera nunca,
      // el reto quedaría abierto para siempre y bloquearía los siguientes del mismo tipo.
      if (!('evaluationPending' in closed)) {
        return fail(
          409,
          'challenge_finished',
          'El plazo del reto en vivo ya ha finalizado y no puede abandonarse.',
        );
      }
    }
    if (record.portfolio.status === 'archived') {
      return {
        status: 200,
        body: {
          ok: true,
          archivedPortfolioId: record.portfolio.id,
          portfolio: record.portfolio,
        },
      };
    }
    const updated = await store.updatePortfolio({
      userId,
      portfolioId: record.portfolio.id,
      expectedStatus: 'active',
      status: 'archived',
    });
    if (!updated) {
      const reloaded = await store.findPortfolioById(userId, record.portfolio.id);
      if (!reloaded || reloaded.portfolio.mode !== 'campaign_live') {
        return fail(404, 'portfolio_not_found', 'No se encontró el reto en vivo.');
      }
      if (reloaded.portfolio.status === 'finished') {
        return fail(409, 'challenge_finished', 'El reto ya finalizó y no puede abandonarse.');
      }
      return {
        status: 200,
        body: {
          ok: true,
          archivedPortfolioId: reloaded.portfolio.id,
          portfolio: reloaded.portfolio,
        },
      };
    }
    return {
      status: 200,
      body: {
        ok: true,
        archivedPortfolioId: updated.portfolio.id,
        portfolio: updated.portfolio,
      },
    };
  }

  // ─── 5. live_buy / live_sell ───────────────────────────────────────────────
  if (record.portfolio.status !== 'active') {
    return fail(
      409,
      'challenge_finished',
      'Este reto en vivo ya ha finalizado o está archivado y no admite operaciones.',
    );
  }

  if (nowMs >= endsMs) {
    // El reto venció antes de recibir la orden: cerramos su evaluación congelada en `endsAt`
    // y rechazamos la operación tardía con `409 challenge_finished`.
    const closed = await closeExpiredLiveChallenge({
      ctx,
      record,
      challenge,
      operations: initialOps,
      startedAt,
      endsAt,
    });
    return fail(
      409,
      'challenge_finished',
      'evaluationPending' in closed
        ? 'El plazo del reto en vivo ha finalizado y ya no admite operaciones. La puntuación está pendiente de precios de mercado.'
        : 'El plazo del reto en vivo ha finalizado; se cerró con los precios de cierre hasta la fecha límite y ya no admite operaciones.',
    );
  }

  const side = action === 'live_buy' ? 'buy' : 'sell';
  const validated = validateLiveOrderInput(side, payload);
  if (!('value' in validated)) return validated;

  const accrual = await accrueLiveChallengeUpTo({
    userId,
    portfolio: record.portfolio,
    operations: initialOps,
    cutoffIso: nowIso,
    store,
    events: ctx.events,
  });

  if (accrual.portfolioBecameInactive) {
    return fail(409, 'challenge_finished', 'El reto en vivo ya ha finalizado y no admite operaciones.');
  }

  const existingOps = accrual.operations;
  const { ticker, idempotencyKey } = validated.value;
  const { brokerId } = record.portfolio;
  const orderRequest: ManualOrderRequest = { side, ...validated.value };

  // Idempotencia: si esa clave ya registró esta misma orden, la devolvemos sin volver a ejecutarla.
  const priorOp = existingOps.find((op) => op.idempotencyKey === idempotencyKey);
  if (priorOp) {
    if (!isSameManualOrder(priorOp, orderRequest, { brokerId, operations: existingOps })) {
      return fail(409, 'duplicate', 'La clave de idempotencia ya se utilizó en otra operación diferente.');
    }
    const snap = await buildLiveChallengeActiveSnapshot({
      portfolio: record.portfolio,
      challenge,
      operations: existingOps,
      startedAt,
      endsAt,
      nowIso,
      accrual,
      quotesProvider: quotes,
    });
    if (!('snapshot' in snap)) return snap;
    return {
      status: 200,
      body: {
        ok: true,
        duplicate: true,
        operation: priorOp,
        priceInfo: buildExistingOrderQuoteInfo(priorOp),
        ...snap.snapshot,
      },
    };
  }

  const quoteRes = await quotes.getQuote(ticker, nowIso);
  if (!quoteRes.ok) {
    return fail(quoteRes.status, quoteRes.code, quoteRes.reason);
  }
  const marketQuote = quoteRes.quote;

  const derived = deriveLedgerState(existingOps, { isKnownTicker: isSandboxTicker });
  if (!derived.ok) {
    return fail(500, 'corrupted_ledger', `El libro de operaciones es inconsistente: ${derived.reason}`);
  }

  const orderQuote =
    side === 'buy'
      ? quoteBrokerBuy(
          derived.state,
          {
            brokerId: record.portfolio.brokerId,
            ticker,
            price: marketQuote.price,
            shares: validated.value.shares,
            budget: validated.value.budget,
          },
          { isKnownTicker: isSandboxTicker },
        )
      : quoteBrokerSell(derived.state, {
          brokerId: record.portfolio.brokerId,
          ticker,
          price: marketQuote.price,
          shares: validated.value.shares,
        });

  if (!orderQuote.ok) {
    return fail(statusForRejection(orderQuote.code), orderQuote.code, orderQuote.reason);
  }

  const candidateOp: BuyOperation | SellOperation = {
    id: 'pending',
    portfolioId: record.portfolio.id,
    executedAt: nowIso,
    idempotencyKey,
    type: side,
    ticker: orderQuote.quote.ticker,
    shares: orderQuote.quote.shares,
    price: orderQuote.quote.price,
    amount: orderQuote.quote.amount,
    fee: orderQuote.quote.fee,
  };

  const checkAppend = appendOperation(existingOps, candidateOp, { isKnownTicker: isSandboxTicker });
  if (!checkAppend.ok) {
    return fail(statusForRejection(checkAppend.code), checkAppend.code, checkAppend.reason);
  }

  const appendRes = await store.appendOperations({
    userId,
    portfolioId: record.portfolio.id,
    operations: [candidateOp],
  });

  if (!appendRes.ok) {
    return fail(
      statusForRejection(appendRes.code),
      (appendRes.code as LiveChallengeErrorCode) || 'invalid_operation',
      appendRes.reason,
    );
  }

  const updatedOps = await store.listOperations(userId, record.portfolio.id);
  const persistedOp = updatedOps.find(
    (op): op is BuyOperation | SellOperation =>
      op.idempotencyKey === idempotencyKey && (op.type === 'buy' || op.type === 'sell'),
  );
  if (!persistedOp) {
    return fail(500, 'internal_error', 'No se pudo recuperar la operación del reto recién registrada.');
  }

  const isRaceDuplicate =
    appendRes.duplicates.includes(idempotencyKey) && appendRes.inserted.length === 0;
  if (
    isRaceDuplicate &&
    !isSameManualOrder(persistedOp, orderRequest, { brokerId, operations: updatedOps })
  ) {
    return fail(409, 'duplicate', 'La clave de idempotencia ya se utilizó en otra operación diferente.');
  }

  const knownQuotes = new Map<string, SandboxMarketQuote>([[marketQuote.ticker, marketQuote]]);
  const snap = await buildLiveChallengeActiveSnapshot({
    portfolio: record.portfolio,
    challenge,
    operations: updatedOps,
    startedAt,
    endsAt,
    nowIso,
    accrual,
    quotesProvider: quotes,
    knownQuotes,
  });
  if (!('snapshot' in snap)) return snap;

  return {
    status: 200,
    body: {
      ok: true,
      duplicate: isRaceDuplicate,
      operation: persistedOp,
      priceInfo: isRaceDuplicate ? buildExistingOrderQuoteInfo(persistedOp) : marketQuote,
      ...snap.snapshot,
    },
  };
}
