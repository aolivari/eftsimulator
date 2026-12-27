// Servicio de dominio en servidor de la máquina del tiempo (SBX-21).
//
// Reglas de seguridad e integridad:
//  - Mientras `status === 'active'` (o `'archived'`), el cliente SOLO recibe:
//    * Metadatos públicos (`toPublicCampaignLevel`: sin `startMonth`, `endMonth` ni `reveal`).
//    * Precios normalizados en base 100 (`Mes 1 = 100.0000`) únicamente para `Mes 1..Mes simulatedMonth`.
//    * Tickers anónimos (`CMP_GLOBAL_EQUITY`, `CMP_SP500`, `CMP_TECH`, `CMP_BONDS`, `CMP_GOLD`,
//      `CMP_DEFENSIVE_EQUITY`, `CMP_CASH`) y fechas sintéticas (`2000-01-01...`).
//  - Nunca se devuelven meses futuros (`> simulatedMonth`), fechas históricas reales ni tickers reales
//    hasta que la partida alcanza `status === 'finished'`.
//  - No se puede retroceder en el tiempo; las aportaciones de 300 € y la custodia trimestral
//    (`limitCustodyToCash`) son idempotentes y solo añaden efectivo/cargos al avanzar hacia delante.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BROKER_CONFIGS } from '../../src/data/brokers.js';
import {
  closedQuartersBetween,
  custodyIdempotencyKey,
  quarterClosingIso,
  sortOperationsChronologically,
} from '../../src/engine/sandbox/accrual.js';
import {
  buildBenchmarkFromOperations,
  buildValuationSeries,
  createPriceResolver,
} from '../../src/engine/sandbox/benchmark.js';
import type { BenchmarkPricePoint, PriceTimelineEntry } from '../../src/engine/sandbox/benchmark.js';
import { calculateCustodyForQuarter, limitCustodyToCash } from '../../src/engine/sandbox/fees.js';
import type { CalendarQuarter } from '../../src/engine/sandbox/fees.js';
import {
  appendOperation,
  applyOperation,
  createEmptyState,
  deriveLedgerState,
  roundEur,
  roundShares,
  valuePositions,
} from '../../src/engine/sandbox/ledger.js';
import type { ApplyOptions } from '../../src/engine/sandbox/ledger.js';
import { computePortfolioMetrics } from '../../src/engine/sandbox/metrics.js';
import {
  isSameManualOrder,
  quoteBrokerBuy,
  quoteBrokerSell,
} from '../../src/engine/sandbox/orders.js';
import type { ManualOrderRequest } from '../../src/engine/sandbox/orders.js';
import {
  CAMPAIGN_ASSET_LABELS,
  CAMPAIGN_ASSET_TICKERS,
  bestStarsByLevel,
  buildCampaignProgress,
  getAssetClassFromCampaignTicker,
  getCampaignAssetTicker,
  getCampaignTickerLabel,
  isCampaignLevelUnlocked,
  nextUnlockedCampaignLevel,
  scoreCampaignPortfolio,
  totalCampaignStars,
} from '../../src/engine/sandbox/scoring.js';
import {
  TAX_ESTIMATE_NOTE,
  estimateTaxes,
  netValueAfterTaxes,
} from '../../src/engine/sandbox/taxes.js';
import {
  CAMPAIGN_HISTORY_MONTHLY_CONTRIBUTION,
  CAMPAIGN_INITIAL_CAPITAL,
} from '../../src/types/sandbox.js';
import type {
  BuyOperation,
  CampaignActiveGameSummary,
  CampaignAdvanceResponseBody,
  CampaignAssetSnapshot,
  CampaignAttemptSummary,
  CampaignComparisonPoint,
  CampaignFinishedResult,
  CampaignHistoryLevelDefinition,
  CampaignLevelsResponseBody,
  CampaignOrderResponseBody,
  CampaignPricePoint,
  CampaignStartResponseBody,
  CampaignStateResponseBody,
  CampaignStateSnapshot,
  CampaignTradeFact,
  CampaignValuationPoint,
  CustodyOperation,
  DepositOperation,
  EUR,
  IsoDateTime,
  LedgerOperation,
  LedgerState,
  Position,
  SandboxPortfolio,
  SellOperation,
  Shares,
} from '../../src/types/sandbox.js';
import type { AssetClass } from '../../src/types/simulation.js';
import type { PortfolioRecord, SandboxStore } from '../_sandbox/store.js';
import {
  CAMPAIGN_REVEALED_INSTRUMENTS_BY_CLASS,
  getCampaignHistoryLevel,
  listPublicCampaignHistoryLevels,
  toPublicCampaignLevel,
} from './levels.js';

const DEFAULT_CAMPAIGN_BROKER_ID = 'myinvestor';
const MAX_CREATION_KEY_LENGTH = 120;
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
const SYNTHETIC_BASE_YEAR = 2000;
const CAMPAIGN_DEPOSIT_KEY_PREFIX = 'campaign-deposit:m';

const PCT_FORMAT = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const PRICE_FORMAT = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

export type CampaignAction =
  | 'campaign_levels'
  | 'campaign_start'
  | 'campaign_state'
  | 'campaign_buy'
  | 'campaign_sell'
  | 'campaign_advance';

export type CampaignErrorCode =
  | 'server_misconfigured'
  | 'invalid_action'
  | 'invalid_broker'
  | 'invalid_creation_key'
  | 'invalid_idempotency_key'
  | 'invalid_level'
  | 'invalid_advance'
  | 'invalid_order'
  | 'invalid_amount'
  | 'invalid_shares'
  | 'invalid_portfolio'
  | 'invalid_operation'
  | 'insufficient_cash'
  | 'insufficient_shares'
  | 'unknown_ticker'
  | 'level_locked'
  | 'portfolio_not_found'
  | 'portfolio_not_active'
  | 'active_portfolio_exists'
  | 'duplicate'
  | 'corrupted_ledger'
  | 'internal_error';

export interface CampaignHttpResult {
  status: number;
  body:
    | { ok: false; code: CampaignErrorCode; error: string; reason: string }
    | CampaignLevelsResponseBody
    | CampaignStartResponseBody
    | CampaignStateResponseBody
    | CampaignOrderResponseBody
    | CampaignAdvanceResponseBody;
}

export interface CampaignSeriesDataset {
  meses: string[];
  series: Record<
    AssetClass,
    {
      ticker: string;
      preciosEur: Array<number | null>;
    }
  >;
}

export interface CampaignRequestContext {
  action: CampaignAction;
  userId: string;
  query: Record<string, string | string[] | undefined>;
  payload: Record<string, unknown>;
  store: SandboxStore;
  nowIso: IsoDateTime;
  seriesDataset?: CampaignSeriesDataset;
}

interface LevelBase100Series {
  realMonths: string[];
  byAssetClass: Record<AssetClass, EUR[]>;
  byTicker: Record<string, EUR[]>;
}

let cachedDataset: CampaignSeriesDataset | null = null;

/** Carga y cachea `api/_campaign/series.json` en servidor sin requerir `--resolveJsonModule`. */
export function loadCampaignSeriesDataset(): CampaignSeriesDataset {
  if (cachedDataset) return cachedDataset;
  const candidateUrls = [
    new URL('./series.json', import.meta.url),
    new URL('../../api/_campaign/series.json', import.meta.url),
  ];
  let raw: string | null = null;
  for (const url of candidateUrls) {
    try {
      raw = readFileSync(url, 'utf8');
      break;
    } catch {
      // probar siguiente ruta candidata
    }
  }
  if (raw === null) {
    raw = readFileSync(path.resolve(process.cwd(), 'api/_campaign/series.json'), 'utf8');
  }
  cachedDataset = JSON.parse(raw) as CampaignSeriesDataset;
  return cachedDataset;
}

function fail(status: number, code: CampaignErrorCode, reason: string): CampaignHttpResult {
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
    case 'active_portfolio_exists':
    case 'duplicate':
      return 409;
    default:
      return 422;
  }
}

// ─── Utilidades temporales sintéticas (ocultan fechas reales) ───────────────

/** Marca temporal UTC sintética de inicio del mes `m` (`1 -> 2000-01-01T00:00:00.000Z`). */
export function campaignMonthIso(month: number): IsoDateTime {
  if (!Number.isInteger(month) || month < 1) {
    throw new Error(`timeMachine: mes simulado inválido (${String(month)}).`);
  }
  return new Date(Date.UTC(SYNTHETIC_BASE_YEAR, month - 1, 1, 0, 0, 0, 0)).toISOString();
}

/**
 * Marca temporal UTC de valoración al cierre del mes `m` (`2000-01-28T12:00:00.000Z`).
 * Es posterior a las aportaciones y órdenes del mes `m` (día 1) y anterior al cierre de trimestre
 * (`YYYY-MM-31T23:59:59.999Z`) y al mes `m + 1`.
 */
export function campaignMonthValuationIso(month: number): IsoDateTime {
  if (!Number.isInteger(month) || month < 1) {
    throw new Error(`timeMachine: mes de valoración inválido (${String(month)}).`);
  }
  return new Date(Date.UTC(SYNTHETIC_BASE_YEAR, month - 1, 28, 12, 0, 0, 0)).toISOString();
}

export function campaignMonthLabel(month: number): string {
  return `Mes ${month}`;
}

function monthFromCampaignIso(iso: IsoDateTime, totalMonths: number): number {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 1;
  const month = (d.getUTCFullYear() - SYNTHETIC_BASE_YEAR) * 12 + (d.getUTCMonth() + 1);
  return Math.max(1, Math.min(totalMonths, month));
}

function closingMonthOfQuarter(q: CalendarQuarter): number {
  return (q.year - SYNTHETIC_BASE_YEAR) * 12 + q.quarter * 3;
}

function nextOrderExecutedAt(month: number, existingOps: readonly LedgerOperation[]): IsoDateTime {
  const monthStartMs = Date.parse(campaignMonthIso(month));
  const valuationMs = Date.parse(campaignMonthValuationIso(month));
  let maxMs = monthStartMs;
  for (const op of existingOps) {
    const ms = Date.parse(op.executedAt);
    if (Number.isFinite(ms) && ms >= monthStartMs && ms < valuationMs && ms > maxMs) {
      maxMs = ms;
    }
  }
  const candidateMs = maxMs + 1000;
  if (candidateMs >= valuationMs) {
    throw new Error('Se alcanzó el límite de operaciones para este mes simulado.');
  }
  return new Date(candidateMs).toISOString();
}

// ─── Construcción de precios base 100 por nivel ──────────────────────────────

function buildLevelBase100Series(
  level: CampaignHistoryLevelDefinition,
  dataset: CampaignSeriesDataset,
): LevelBase100Series {
  const startIdx = dataset.meses.indexOf(level.startMonth);
  const endIdx = dataset.meses.indexOf(level.endMonth);
  if (startIdx < 0 || endIdx < startIdx || endIdx - startIdx + 1 !== level.durationMonths) {
    throw new Error(
      `timeMachine: rango histórico ausente en series.json para el nivel ${level.id} (${level.startMonth}..${level.endMonth}).`,
    );
  }

  const realMonths = dataset.meses.slice(startIdx, endIdx + 1);
  const byAssetClass = {} as Record<AssetClass, EUR[]>;
  const byTicker: Record<string, EUR[]> = {};

  for (const asset of level.availableAssets) {
    const serie = dataset.series[asset.assetClass];
    if (!serie || !Array.isArray(serie.preciosEur)) {
      throw new Error(`timeMachine: falta la serie histórica de ${asset.assetClass}.`);
    }
    const rawSlice = serie.preciosEur.slice(startIdx, endIdx + 1);
    if (rawSlice.length !== level.durationMonths) {
      throw new Error(`timeMachine: longitud de serie inválida para ${asset.assetClass} en ${level.id}.`);
    }

    const basePrice = rawSlice[0];
    if (typeof basePrice !== 'number' || !Number.isFinite(basePrice) || basePrice <= 0) {
      throw new Error(`timeMachine: precio inicial nulo o inválido para ${asset.assetClass} en ${level.id}.`);
    }

    const normalized: EUR[] = rawSlice.map((raw, idx) => {
      if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
        throw new Error(
          `timeMachine: hueco o valor no válido en ${asset.assetClass} (${realMonths[idx]}) para ${level.id}.`,
        );
      }
      if (idx === 0) return 100;
      return roundShares((100 * raw) / basePrice);
    });

    const ticker = getCampaignAssetTicker(asset.assetClass);
    byAssetClass[asset.assetClass] = normalized;
    byTicker[ticker] = normalized;
  }

  return { realMonths, byAssetClass, byTicker };
}

function pricesMapAtMonth(
  series: LevelBase100Series,
  level: CampaignHistoryLevelDefinition,
  month: number,
): Record<string, EUR> {
  const idx = month - 1;
  const map: Record<string, EUR> = {};
  for (const asset of level.availableAssets) {
    const ticker = getCampaignAssetTicker(asset.assetClass);
    map[ticker] = series.byTicker[ticker][idx];
  }
  return map;
}

function clampSimulatedMonth(
  portfolio: SandboxPortfolio,
  level: CampaignHistoryLevelDefinition,
): number {
  return Math.max(1, Math.min(level.durationMonths, portfolio.simulatedMonth ?? 1));
}

/** Opciones del libro en un nivel: solo sus instrumentos anónimos, citados por su nombre en pantalla. */
function getLevelLedgerOptions(level: CampaignHistoryLevelDefinition): ApplyOptions {
  const tickers = new Set(level.availableAssets.map((asset) => getCampaignAssetTicker(asset.assetClass)));
  return {
    isKnownTicker: (ticker) => tickers.has(ticker),
    tickerLabel: getCampaignTickerLabel,
  };
}

function enrichCampaignState(state: LedgerState): LedgerState {
  const positions: Position[] = state.positions.map((pos) => {
    const assetClass = getAssetClassFromCampaignTicker(pos.ticker);
    if (!assetClass) return pos;
    return {
      ...pos,
      assetClass,
      dividendPolicy: 'acc',
    };
  });
  return { ...state, positions };
}

// ─── Devengo determinista de aportaciones y custodia al avanzar ──────────────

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

interface PlannedCampaignAdvance {
  newOperations: LedgerOperation[];
  deferredCustody: EUR;
}

function planCampaignAdvanceOperations(params: {
  portfolio: SandboxPortfolio;
  level: CampaignHistoryLevelDefinition;
  series: LevelBase100Series;
  existingOperations: readonly LedgerOperation[];
  targetMonth: number;
}): PlannedCampaignAdvance {
  const { portfolio, level, series, existingOperations, targetMonth } = params;
  const ledgerOptions = getLevelLedgerOptions(level);

  const baseDerived = deriveLedgerState(existingOperations, ledgerOptions);
  if (!baseDerived.ok) {
    throw new Error(`El libro de operaciones es inconsistente: ${baseDerived.reason}`);
  }

  const existingKeys = new Set(existingOperations.map((op) => op.idempotencyKey));
  const newDeposits: DepositOperation[] = [];
  for (let m = 2; m <= targetMonth; m++) {
    const key = `${CAMPAIGN_DEPOSIT_KEY_PREFIX}${m}`;
    if (existingKeys.has(key)) continue;
    newDeposits.push({
      id: key,
      portfolioId: portfolio.id,
      executedAt: campaignMonthIso(m),
      idempotencyKey: key,
      type: 'deposit',
      amount: portfolio.monthlyContribution > 0 ? portfolio.monthlyContribution : CAMPAIGN_HISTORY_MONTHLY_CONTRIBUTION,
    });
  }

  const startIso = campaignMonthIso(1);
  const targetIso = campaignMonthIso(targetMonth);
  const closedQuarters = closedQuartersBetween(startIso, targetIso);
  const closedQuarterKeys = new Set(closedQuarters.map((q) => custodyIdempotencyKey(q)));

  const existingQuarterCustodyByKey = new Map<string, CustodyOperation>();
  const nonCustodyExisting: LedgerOperation[] = [];
  for (const op of existingOperations) {
    if (op.type === 'custody' && closedQuarterKeys.has(op.idempotencyKey)) {
      existingQuarterCustodyByKey.set(op.idempotencyKey, op);
    } else {
      nonCustodyExisting.push(op);
    }
  }

  const nonCustodyTimeline = sortOperationsChronologically([...nonCustodyExisting, ...newDeposits]);
  const nonCustodyTimes = nonCustodyTimeline.map((op) => Date.parse(op.executedAt));
  const newDepositKeySet = new Set(newDeposits.map((op) => op.idempotencyKey));

  const priorityOf = (op: LedgerOperation): number => {
    switch (op.type) {
      case 'deposit':
        return 0;
      case 'dividend':
        return 1;
      case 'sell':
        return 2;
      case 'buy':
        return 3;
      case 'fee':
        return 4;
      case 'custody':
        return 5;
    }
  };

  let runningState = createEmptyState();
  const timelineOps: LedgerOperation[] = [];
  const newCustodies: CustodyOperation[] = [];
  let deferredCustody: EUR = 0;
  let opIdx = 0;

  const baseEndCashCents = Math.round(baseDerived.state.cash * 100);
  let newInflowsBeforeQuarterCents = 0;
  let newCustodyEmittedCents = 0;

  const applyTimelineOp = (op: LedgerOperation): void => {
    const applied = applyOperation(runningState, op, ledgerOptions);
    if (!applied.ok) {
      throw new Error(`Fallo interno simulando ${op.idempotencyKey}: ${applied.reason}`);
    }
    runningState = applied.state;
    timelineOps.push(op);
    if (newDepositKeySet.has(op.idempotencyKey)) {
      newInflowsBeforeQuarterCents += cashDeltaCents(op);
    }
  };

  for (const q of closedQuarters) {
    const closingIso = quarterClosingIso(q);
    const closingMs = Date.parse(closingIso);
    const key = custodyIdempotencyKey(q);

    while (
      opIdx < nonCustodyTimeline.length &&
      (nonCustodyTimes[opIdx] < closingMs ||
        (nonCustodyTimes[opIdx] === closingMs && priorityOf(nonCustodyTimeline[opIdx]) < 5))
    ) {
      applyTimelineOp(nonCustodyTimeline[opIdx]);
      opIdx++;
    }

    const mClose = Math.min(targetMonth, Math.max(1, closingMonthOfQuarter(q)));
    const pricesAtClose = pricesMapAtMonth(series, level, mClose);
    const { totalValue } = valuePositions(runningState, pricesAtClose);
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

    const appendAvailableCents =
      baseEndCashCents + newInflowsBeforeQuarterCents - newCustodyEmittedCents;
    const safeAvailableEur = roundEur(
      Math.max(0, Math.min(Math.round(runningState.cash * 100), appendAvailableCents)) / 100,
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
      newCustodies.push(custodyOp);
      newCustodyEmittedCents += Math.round(charge * 100);
    }
  }

  const newOperations = sortOperationsChronologically<LedgerOperation>([
    ...newDeposits,
    ...newCustodies,
  ]);
  return { newOperations, deferredCustody };
}

/**
 * Lee el libro de una partida activa y registra las aportaciones y custodias que le falten hasta
 * `targetMonth`. El avance reserva primero el mes y después escribe sus ingresos: si esa segunda
 * escritura falló, se completa aquí. Las claves son deterministas, así que con el libro al día no
 * escribe nada y repetirlo no duplica.
 */
async function loadAccruedCampaignOperations(params: {
  store: SandboxStore;
  userId: string;
  portfolio: SandboxPortfolio;
  level: CampaignHistoryLevelDefinition;
  series: LevelBase100Series;
  targetMonth: number;
}): Promise<{ ok: true; operations: LedgerOperation[] } | CampaignHttpResult> {
  const { store, userId, portfolio, level, series, targetMonth } = params;
  const operations = await store.listOperations(userId, portfolio.id);
  const { newOperations } = planCampaignAdvanceOperations({
    portfolio,
    level,
    series,
    existingOperations: operations,
    targetMonth,
  });
  if (newOperations.length === 0) return { ok: true, operations };

  const appendRes = await store.appendOperations({
    userId,
    portfolioId: portfolio.id,
    operations: newOperations,
  });
  if (!appendRes.ok) {
    return fail(
      statusForRejection(appendRes.code),
      (appendRes.code as CampaignErrorCode) || 'invalid_operation',
      appendRes.reason,
    );
  }
  return { ok: true, operations: await store.listOperations(userId, portfolio.id) };
}

// ─── Evaluación final y hechos objetivos (SBX-24) ───────────────────────────

function selectBenchmarkAssetClass(level: CampaignHistoryLevelDefinition): AssetClass {
  const hasGlobal = level.availableAssets.some((a) => a.assetClass === 'global_equity');
  if (hasGlobal) return 'global_equity';
  const equityFallback = level.availableAssets.find(
    (a) => a.assetClass === 'sp500' || a.assetClass === 'tech' || a.assetClass === 'defensive_equity',
  );
  return equityFallback ? equityFallback.assetClass : level.availableAssets[0].assetClass;
}

function formatPctMovement(pct: number): string {
  const absFormatted = PCT_FORMAT.format(Math.abs(pct));
  if (pct > 0.005) return `subió un ${absFormatted} %`;
  if (pct < -0.005) return `bajó un ${absFormatted} %`;
  return 'se mantuvo sin cambios (0,00 %)';
}

function buildCampaignTradeFacts(params: {
  operations: readonly LedgerOperation[];
  level: CampaignHistoryLevelDefinition;
  series: LevelBase100Series;
}): CampaignTradeFact[] {
  const { operations, level, series } = params;
  const totalMonths = level.durationMonths;
  const facts: CampaignTradeFact[] = [];

  for (const op of operations) {
    if (op.type !== 'buy' && op.type !== 'sell') continue;
    const assetClass = getAssetClassFromCampaignTicker(op.ticker);
    if (!assetClass) continue;

    const month = monthFromCampaignIso(op.executedAt, totalMonths);
    const realMonth = series.realMonths[month - 1];
    const tickerSeries = series.byTicker[op.ticker];
    const finalPrice = tickerSeries[totalMonths - 1];
    const nextMonthPrice = month < totalMonths ? tickerSeries[month] : null;

    const priceChangeToEndPct = roundEur(((finalPrice - op.price) / op.price) * 100);
    const priceChangeNextMonthPct =
      nextMonthPrice !== null ? roundEur(((nextMonthPrice - op.price) / op.price) * 100) : null;

    const label = CAMPAIGN_ASSET_LABELS[assetClass];
    const proxyTicker = CAMPAIGN_REVEALED_INSTRUMENTS_BY_CLASS[assetClass].proxyTicker;
    const monthLabel = campaignMonthLabel(month);
    const priceStr = PRICE_FORMAT.format(op.price);
    const movement = formatPctMovement(priceChangeToEndPct);

    const summary =
      op.type === 'buy'
        ? `Compra en el ${monthLabel} (${realMonth}) de ${label} (${proxyTicker}) a ${priceStr}; hasta el cierre (Mes ${totalMonths}) el precio ${movement}.`
        : `Venta en el ${monthLabel} (${realMonth}) de ${label} (${proxyTicker}) a ${priceStr}; después el precio ${movement} hasta el cierre (Mes ${totalMonths}).`;

    facts.push({
      operationId: op.id,
      type: op.type,
      month,
      monthLabel,
      realMonth,
      ticker: op.ticker,
      assetClass,
      label,
      proxyTicker,
      shares: op.shares,
      price: op.price,
      amount: op.amount,
      fee: op.fee,
      finalPrice,
      priceChangeToEndPct,
      nextMonthPrice,
      priceChangeNextMonthPct,
      summary,
    });
  }

  return facts;
}

function buildFinishedCampaignResult(params: {
  portfolio: SandboxPortfolio;
  level: CampaignHistoryLevelDefinition;
  series: LevelBase100Series;
  operations: readonly LedgerOperation[];
  finishedAt: IsoDateTime;
}): CampaignFinishedResult {
  const { portfolio, level, series, operations, finishedAt } = params;
  const totalMonths = level.durationMonths;

  const timeline: PriceTimelineEntry[] = [];
  for (let m = 1; m <= totalMonths; m++) {
    timeline.push({
      date: campaignMonthValuationIso(m),
      prices: pricesMapAtMonth(series, level, m),
    });
  }

  const userSeries = buildValuationSeries(operations, timeline);

  const benchmarkAssetClass = selectBenchmarkAssetClass(level);
  const benchmarkTicker = getCampaignAssetTicker(benchmarkAssetClass);
  const benchmarkPricePoints: BenchmarkPricePoint[] = [];
  for (let m = 1; m <= totalMonths; m++) {
    benchmarkPricePoints.push({
      date: campaignMonthIso(m),
      price: series.byTicker[benchmarkTicker][m - 1],
    });
  }

  const benchmark = buildBenchmarkFromOperations({
    brokerId: portfolio.brokerId,
    userOperations: operations,
    resolvePrice: createPriceResolver(benchmarkPricePoints),
    asOf: campaignMonthValuationIso(totalMonths),
    portfolioId: `benchmark:${portfolio.id}`,
    ticker: benchmarkTicker,
    validateCatalog: false,
    includeCustody: true,
  });
  const benchmarkSeries = buildValuationSeries(benchmark.operations, timeline);

  const userFinalPoint = userSeries.points[userSeries.points.length - 1];
  const benchmarkFinalPoint = benchmarkSeries.points[benchmarkSeries.points.length - 1];

  const score = scoreCampaignPortfolio({
    completed: true,
    operations,
    valuations: userSeries.points.map((p) => ({ date: p.date, value: p.value })),
    benchmarkFinalValue: benchmarkFinalPoint.value,
    maxDrawdownLimit: level.maxDrawdownLimit,
  });

  const taxRes = estimateTaxes(operations, getLevelLedgerOptions(level));
  if (!taxRes.ok) {
    throw new Error(`No se pudieron calcular los impuestos al cerrar el nivel: ${taxRes.reason}`);
  }

  const userMetricsFull = computePortfolioMetrics(operations, userSeries.points, {
    estimatedTaxes: taxRes.estimate.provision,
  });
  const benchmarkMetricsFull = computePortfolioMetrics(benchmark.operations, benchmarkSeries.points);

  const comparisonSeries: CampaignComparisonPoint[] = [];
  for (let m = 1; m <= totalMonths; m++) {
    const uPoint = userSeries.points[m - 1];
    const bPoint = benchmarkSeries.points[m - 1];
    comparisonSeries.push({
      month: m,
      monthLabel: campaignMonthLabel(m),
      realMonth: series.realMonths[m - 1],
      date: uPoint.date,
      userValue: uPoint.value,
      benchmarkValue: bPoint.value,
      totalDeposited: uPoint.totalDeposited,
    });
  }

  const tradeFacts = buildCampaignTradeFacts({ operations, level, series });

  return {
    score,
    reveal: level.reveal,
    benchmarkAssetClass,
    benchmarkTicker,
    benchmarkMetrics: {
      totalReturn: benchmarkMetricsFull.returns.totalReturn,
      maxDrawdown: benchmarkMetricsFull.maxDrawdown.depth,
      fees: benchmarkMetricsFull.costs.fees,
      custody: benchmarkMetricsFull.costs.custody,
      finalValue: benchmarkFinalPoint.value,
    },
    userMetrics: {
      totalReturn: userMetricsFull.returns.totalReturn,
      maxDrawdown: userMetricsFull.maxDrawdown.depth,
      fees: userMetricsFull.costs.fees,
      custody: userMetricsFull.costs.custody,
      estimatedTaxes: taxRes.estimate.provision,
      finalValue: userFinalPoint.value,
      netValue: netValueAfterTaxes(userFinalPoint.value, taxRes.estimate),
    },
    comparisonSeries,
    tradeFacts,
    finishedAt,
  };
}

// ─── Construcción del snapshot de campaña (ocultando futuro si active) ───────

function buildCampaignSnapshot(params: {
  portfolio: SandboxPortfolio;
  level: CampaignHistoryLevelDefinition;
  series: LevelBase100Series;
  operations: LedgerOperation[];
  nowIso: IsoDateTime;
  finishedResultOverride?: CampaignFinishedResult;
}): { ok: true; snapshot: CampaignStateSnapshot } | CampaignHttpResult {
  const { portfolio, level, series, operations, nowIso, finishedResultOverride } = params;
  const totalMonths = level.durationMonths;
  const simulatedMonth =
    portfolio.status === 'finished'
      ? totalMonths
      : clampSimulatedMonth(portfolio, level);

  const ledgerOptions = getLevelLedgerOptions(level);

  const derived = deriveLedgerState(operations, ledgerOptions);
  if (!derived.ok) {
    return fail(500, 'corrupted_ledger', `El libro de operaciones es inconsistente: ${derived.reason}`);
  }
  const state = enrichCampaignState(derived.state);

  const taxRes = estimateTaxes(operations, ledgerOptions);
  if (!taxRes.ok) {
    return fail(500, 'corrupted_ledger', `No se pudieron estimar los impuestos: ${taxRes.reason}`);
  }

  // Solo se exponen precios y valoraciones hasta `simulatedMonth` (jamás meses futuros).
  const priceHistory: CampaignPricePoint[] = [];
  const timeline: PriceTimelineEntry[] = [];
  for (let m = 1; m <= simulatedMonth; m++) {
    const prices = pricesMapAtMonth(series, level, m);
    priceHistory.push({
      month: m,
      monthLabel: campaignMonthLabel(m),
      date: campaignMonthIso(m),
      prices,
    });
    timeline.push({
      date: campaignMonthValuationIso(m),
      prices,
    });
  }

  const valuationRes = buildValuationSeries(operations, timeline);
  const valuationHistory: CampaignValuationPoint[] = valuationRes.points.map((pt, idx) => ({
    month: idx + 1,
    monthLabel: campaignMonthLabel(idx + 1),
    date: pt.date,
    value: pt.value,
    cash: pt.cash,
    positionsValue: pt.positionsValue,
    totalDeposited: pt.totalDeposited,
  }));

  const currentPrices = pricesMapAtMonth(series, level, simulatedMonth);
  const valued = valuePositions(state, currentPrices);
  const netValue = netValueAfterTaxes(valued.totalValue, taxRes.estimate);

  const assets: CampaignAssetSnapshot[] = level.availableAssets.map((asset) => {
    const ticker = getCampaignAssetTicker(asset.assetClass);
    const seriesArr = series.byTicker[ticker];
    const currentPrice = seriesArr[simulatedMonth - 1];
    const previousPrice = simulatedMonth > 1 ? seriesArr[simulatedMonth - 2] : null;
    const changeSinceStartPct = simulatedMonth === 1 ? 0 : roundEur(((currentPrice / 100) - 1) * 100);
    const changeMonthPct =
      previousPrice !== null ? roundEur(((currentPrice / previousPrice) - 1) * 100) : null;

    return {
      assetClass: asset.assetClass,
      ticker,
      label: asset.label,
      description: asset.description,
      currentPrice,
      previousPrice,
      changeSinceStartPct,
      changeMonthPct,
    };
  });

  const advanceCheck = planCampaignAdvanceOperations({
    portfolio,
    level,
    series,
    existingOperations: operations,
    targetMonth: simulatedMonth,
  });

  // La revelación se entrega ÚNICAMENTE cuando la partida ha finalizado (`status === 'finished'`).
  const result =
    portfolio.status === 'finished'
      ? (finishedResultOverride ??
        buildFinishedCampaignResult({
          portfolio,
          level,
          series,
          operations,
          finishedAt: portfolio.finishedAt ?? nowIso,
        }))
      : null;

  return {
    ok: true,
    snapshot: {
      portfolio,
      level: toPublicCampaignLevel(level),
      simulatedMonth,
      totalMonths,
      monthLabel: campaignMonthLabel(simulatedMonth),
      canAdvance: portfolio.status === 'active' && simulatedMonth < totalMonths,
      canFinish: portfolio.status === 'active' && simulatedMonth === totalMonths,
      assets,
      priceHistory,
      valuationHistory,
      operations,
      state,
      valuation: {
        positionsValue: valued.positionsValue,
        totalValue: valued.totalValue,
        netValue,
        missingPrices: valued.missingPrices,
        asOf: campaignMonthIso(simulatedMonth),
      },
      taxes: taxRes.estimate,
      taxNote: TAX_ESTIMATE_NOTE,
      deferredCustody: advanceCheck.deferredCustody,
      result,
    },
  };
}

// ─── Validación de entradas de campaña ──────────────────────────────────────

function extractAttemptSummaries(records: readonly PortfolioRecord[]): CampaignAttemptSummary[] {
  const attempts: CampaignAttemptSummary[] = [];
  for (const record of records) {
    const p = record.portfolio;
    if (p.status !== 'finished' || !p.level) continue;
    const stars = p.stars ?? p.scoreSummary?.stars ?? 1;
    attempts.push({ levelId: p.level, stars });
  }
  return attempts;
}

function resolveCampaignOrderInstrument(
  payload: Record<string, unknown>,
  level: CampaignHistoryLevelDefinition,
): { ok: true; assetClass: AssetClass; ticker: string } | CampaignHttpResult {
  const rawTicker = typeof payload.ticker === 'string' ? payload.ticker.trim().toUpperCase() : '';
  const rawAssetClass = typeof payload.assetClass === 'string' ? payload.assetClass.trim() : '';

  if (!rawTicker && !rawAssetClass) {
    return fail(400, 'unknown_ticker', 'Indica la clase de activo o el ticker de campaña a operar.');
  }

  let resolvedAssetClass: AssetClass | undefined;
  if (rawTicker) {
    const fromTicker = getAssetClassFromCampaignTicker(rawTicker);
    if (!fromTicker) {
      return fail(400, 'unknown_ticker', 'El instrumento indicado no pertenece al catálogo anónimo del nivel.');
    }
    resolvedAssetClass = fromTicker;
  }

  if (rawAssetClass) {
    if (!Object.prototype.hasOwnProperty.call(CAMPAIGN_ASSET_TICKERS, rawAssetClass)) {
      return fail(400, 'unknown_ticker', 'La clase de activo indicada no es válida.');
    }
    if (resolvedAssetClass && resolvedAssetClass !== rawAssetClass) {
      return fail(400, 'unknown_ticker', 'El ticker de campaña y la clase de activo no coinciden.');
    }
    resolvedAssetClass = rawAssetClass as AssetClass;
  }

  const assetClass = resolvedAssetClass!;
  const allowed = level.availableAssets.some((a) => a.assetClass === assetClass);
  if (!allowed) {
    return fail(400, 'unknown_ticker', `${CAMPAIGN_ASSET_LABELS[assetClass]} no está disponible en este nivel.`);
  }

  return {
    ok: true,
    assetClass,
    ticker: getCampaignAssetTicker(assetClass),
  };
}

function validateCampaignOrderFields(
  side: 'buy' | 'sell',
  payload: Record<string, unknown>,
):
  | { ok: true; shares?: Shares; budget?: EUR; idempotencyKey: string }
  | CampaignHttpResult {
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
      return { ok: true, shares: payload.shares, idempotencyKey };
    }
    if (typeof payload.budget !== 'number' || !Number.isFinite(payload.budget)) {
      return fail(400, 'invalid_amount', 'El importe a invertir no es un número válido.');
    }
    return { ok: true, budget: payload.budget, idempotencyKey };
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
    return { ok: true, shares: payload.shares, idempotencyKey };
  }
  return { ok: true, idempotencyKey };
}

// ─── Handler principal de acciones de campaña ────────────────────────────────

/**
 * Ejecuta las acciones de la máquina del tiempo (`campaign_levels`, `campaign_start`,
 * `campaign_state`, `campaign_buy`, `campaign_sell`, `campaign_advance`) dentro de `/api/sandbox`.
 */
export async function handleCampaignRequest(ctx: CampaignRequestContext): Promise<CampaignHttpResult> {
  const { action, userId, query, payload, store, nowIso } = ctx;

  if (!store.listPortfolios || !store.updatePortfolio) {
    return fail(
      500,
      'server_misconfigured',
      'El almacén de carteras no soporta operaciones de campaña.',
    );
  }

  const dataset = ctx.seriesDataset ?? loadCampaignSeriesDataset();

  // ─── 1. campaign_levels ────────────────────────────────────────────────────
  if (action === 'campaign_levels') {
    const records = await store.listPortfolios(userId, 'campaign_history');
    const attempts = extractAttemptSummaries(records);
    const bestStars = bestStarsByLevel(attempts);
    const progress = buildCampaignProgress(bestStars);
    const totalStars = totalCampaignStars(bestStars);
    const nextUnlockedLevelId = nextUnlockedCampaignLevel(bestStars);

    const activeRecord = records.find((r) => r.portfolio.status === 'active') ?? null;
    let activeGame: CampaignActiveGameSummary | null = null;
    if (activeRecord && activeRecord.portfolio.level) {
      const levelDef = getCampaignHistoryLevel(activeRecord.portfolio.level);
      if (levelDef) {
        activeGame = {
          portfolioId: activeRecord.portfolio.id,
          levelId: levelDef.id,
          publicTitle: levelDef.publicTitle,
          brokerId: activeRecord.portfolio.brokerId,
          simulatedMonth: activeRecord.portfolio.simulatedMonth ?? 1,
          totalMonths: levelDef.durationMonths,
          createdAt: activeRecord.portfolio.createdAt,
        };
      }
    }

    return {
      status: 200,
      body: {
        ok: true,
        levels: listPublicCampaignHistoryLevels(),
        progress,
        bestStars,
        totalStars,
        nextUnlockedLevelId,
        activePortfolioId: activeGame ? activeGame.portfolioId : null,
        activeGame,
      },
    };
  }

  // ─── 2. campaign_start ─────────────────────────────────────────────────────
  if (action === 'campaign_start') {
    const rawLevelId = typeof payload.levelId === 'string' ? payload.levelId.trim() : '';
    const levelDef = getCampaignHistoryLevel(rawLevelId);
    if (!levelDef) {
      return fail(400, 'invalid_level', 'El nivel histórico indicado no existe.');
    }

    const brokerId =
      typeof payload.brokerId === 'string' && payload.brokerId.trim() !== ''
        ? payload.brokerId.trim()
        : DEFAULT_CAMPAIGN_BROKER_ID;
    if (!BROKER_CONFIGS.some((b) => b.id === brokerId)) {
      return fail(400, 'invalid_broker', 'Selecciona un bróker válido para la campaña.');
    }

    const creationKey = typeof payload.creationKey === 'string' ? payload.creationKey.trim() : '';
    if (!creationKey || creationKey.length > MAX_CREATION_KEY_LENGTH) {
      return fail(
        400,
        'invalid_creation_key',
        `Falta la clave de creación (creationKey, entre 1 y ${MAX_CREATION_KEY_LENGTH} caracteres).`,
      );
    }

    const series = buildLevelBase100Series(levelDef, dataset);

    // Idempotencia: si ya existe esta misma partida (nivel y bróker) con esa `creationKey`, se devuelve
    // sin duplicar.
    const existingByKey = await store.findPortfolioByCreationKey(userId, creationKey);
    if (existingByKey) {
      if (
        existingByKey.portfolio.mode !== 'campaign_history' ||
        existingByKey.portfolio.level !== levelDef.id ||
        existingByKey.portfolio.brokerId !== brokerId
      ) {
        return fail(
          409,
          'duplicate',
          'Esa clave de creación ya pertenece a otra partida, con otro nivel o bróker.',
        );
      }
      const existingOps = await store.listOperations(userId, existingByKey.portfolio.id);
      const snap = buildCampaignSnapshot({
        portfolio: existingByKey.portfolio,
        level: levelDef,
        series,
        operations: existingOps,
        nowIso,
      });
      if (!('snapshot' in snap)) return snap;
      return { status: 200, body: { ok: true, created: false, ...snap.snapshot } };
    }

    // Comprueba el desbloqueo secuencial (nivel 1 siempre abierto; N+1 requiere ≥ 1 estrella en N).
    const records = await store.listPortfolios(userId, 'campaign_history');
    const bestStars = bestStarsByLevel(extractAttemptSummaries(records));
    if (!isCampaignLevelUnlocked(levelDef.id, bestStars)) {
      return fail(
        403,
        'level_locked',
        'Este nivel todavía está bloqueado. Completa el nivel anterior con al menos 1 estrella para desbloquearlo.',
      );
    }

    // Archivar la partida en curso es irreversible: solo se hace si la petición lo confirma.
    const activeRecords = records.filter((record) => record.portfolio.status === 'active');
    if (activeRecords.length > 0 && payload.confirmArchive !== true) {
      return fail(
        409,
        'active_portfolio_exists',
        'Tienes una partida en curso. Confirma que quieres archivarla antes de empezar otra.',
      );
    }
    for (const record of activeRecords) {
      await store.updatePortfolio({
        userId,
        portfolioId: record.portfolio.id,
        expectedStatus: 'active',
        status: 'archived',
      });
    }

    const createdRes = await store.createPortfolio({
      userId,
      creationKey,
      mode: 'campaign_history',
      brokerId,
      initialCapital: CAMPAIGN_INITIAL_CAPITAL,
      monthlyContribution: CAMPAIGN_HISTORY_MONTHLY_CONTRIBUTION,
      level: levelDef.id,
      simulatedMonth: 1,
      startedAt: campaignMonthIso(1),
    });

    if (!createdRes.ok) {
      return fail(
        statusForRejection(createdRes.code),
        (createdRes.code as CampaignErrorCode) || 'invalid_portfolio',
        createdRes.reason,
      );
    }

    const createdRecord = await store.findPortfolioById(userId, createdRes.portfolioId);
    if (!createdRecord) {
      return fail(500, 'internal_error', 'No se pudo cargar la partida de campaña recién creada.');
    }
    const ops = await store.listOperations(userId, createdRecord.portfolio.id);
    const snap = buildCampaignSnapshot({
      portfolio: createdRecord.portfolio,
      level: levelDef,
      series,
      operations: ops,
      nowIso,
    });
    if (!('snapshot' in snap)) return snap;

    return {
      status: createdRes.created ? 201 : 200,
      body: { ok: true, created: createdRes.created, ...snap.snapshot },
    };
  }

  // ─── 3. campaign_state ─────────────────────────────────────────────────────
  if (action === 'campaign_state') {
    const requestedPortfolioId =
      firstQueryString(query.portfolioId)?.trim() ||
      (typeof payload.portfolioId === 'string' ? payload.portfolioId.trim() : '');

    let record: PortfolioRecord | null = null;
    if (requestedPortfolioId) {
      record = await store.findPortfolioById(userId, requestedPortfolioId);
      if (!record || record.portfolio.mode !== 'campaign_history') {
        return fail(404, 'portfolio_not_found', 'No se encontró la partida de campaña solicitada.');
      }
    } else {
      record = await store.findActivePortfolio(userId, 'campaign_history');
      if (!record) {
        return {
          status: 200,
          body: {
            ok: true,
            portfolio: null,
            level: null,
            simulatedMonth: null,
            totalMonths: null,
            monthLabel: null,
            canAdvance: false,
            canFinish: false,
            assets: [],
            priceHistory: [],
            valuationHistory: [],
            operations: [],
            state: null,
            valuation: null,
            taxes: null,
            taxNote: TAX_ESTIMATE_NOTE,
            deferredCustody: 0,
            result: null,
          },
        };
      }
    }

    const levelDef = getCampaignHistoryLevel(record.portfolio.level ?? '');
    if (!levelDef) {
      return fail(500, 'corrupted_ledger', 'La partida tiene un nivel histórico desconocido.');
    }

    const series = buildLevelBase100Series(levelDef, dataset);
    let ops: LedgerOperation[];
    if (record.portfolio.status === 'active') {
      const accrued = await loadAccruedCampaignOperations({
        store,
        userId,
        portfolio: record.portfolio,
        level: levelDef,
        series,
        targetMonth: clampSimulatedMonth(record.portfolio, levelDef),
      });
      if (!('operations' in accrued)) return accrued;
      ops = accrued.operations;
    } else {
      ops = await store.listOperations(userId, record.portfolio.id);
    }
    const snap = buildCampaignSnapshot({
      portfolio: record.portfolio,
      level: levelDef,
      series,
      operations: ops,
      nowIso,
    });
    if (!('snapshot' in snap)) return snap;

    return { status: 200, body: { ok: true, ...snap.snapshot } };
  }

  // ─── A partir de aquí se requiere `portfolioId` explícito ──────────────────
  const portfolioId =
    (typeof payload.portfolioId === 'string' ? payload.portfolioId.trim() : '') ||
    (firstQueryString(query.portfolioId)?.trim() ?? '');
  if (!portfolioId) {
    return fail(400, 'invalid_portfolio', 'Falta el identificador de la partida (portfolioId).');
  }

  const record = await store.findPortfolioById(userId, portfolioId);
  if (!record || record.portfolio.mode !== 'campaign_history') {
    return fail(404, 'portfolio_not_found', 'No se encontró la partida de campaña.');
  }
  if (record.portfolio.status !== 'active') {
    return fail(
      409,
      'portfolio_not_active',
      'La partida ya ha finalizado o está archivada y no admite cambios.',
    );
  }

  const levelDef = getCampaignHistoryLevel(record.portfolio.level ?? '');
  if (!levelDef) {
    return fail(500, 'corrupted_ledger', 'La partida tiene un nivel histórico desconocido.');
  }
  const series = buildLevelBase100Series(levelDef, dataset);
  const currentMonth = clampSimulatedMonth(record.portfolio, levelDef);

  // ─── 4. campaign_buy / campaign_sell ───────────────────────────────────────
  if (action === 'campaign_buy' || action === 'campaign_sell') {
    const side = action === 'campaign_buy' ? 'buy' : 'sell';
    const instrument = resolveCampaignOrderInstrument(payload, levelDef);
    if (!('ticker' in instrument)) return instrument;

    const validated = validateCampaignOrderFields(side, payload);
    if (!('idempotencyKey' in validated)) return validated;

    const { ticker } = instrument;
    const { idempotencyKey } = validated;
    const { brokerId } = record.portfolio;
    const orderRequest: ManualOrderRequest = {
      side,
      ticker,
      shares: validated.shares,
      budget: validated.budget,
    };

    const accrued = await loadAccruedCampaignOperations({
      store,
      userId,
      portfolio: record.portfolio,
      level: levelDef,
      series,
      targetMonth: currentMonth,
    });
    if (!('operations' in accrued)) return accrued;
    const existingOps = accrued.operations;

    // Idempotencia previa: si esa clave ya registró esta misma orden, la devolvemos sin duplicar.
    const priorOp = existingOps.find((op) => op.idempotencyKey === idempotencyKey);
    if (priorOp) {
      if (!isSameManualOrder(priorOp, orderRequest, { brokerId, operations: existingOps })) {
        return fail(409, 'duplicate', 'La clave de idempotencia ya se utilizó en otra operación distinta.');
      }
      const snap = buildCampaignSnapshot({
        portfolio: record.portfolio,
        level: levelDef,
        series,
        operations: existingOps,
        nowIso,
      });
      if (!('snapshot' in snap)) return snap;
      const priorMonth = monthFromCampaignIso(priorOp.executedAt, levelDef.durationMonths);
      return {
        status: 200,
        body: {
          ok: true,
          duplicate: true,
          operation: priorOp,
          priceInfo: {
            ticker: priorOp.ticker,
            price: priorOp.price,
            currency: 'EUR',
            month: priorMonth,
            monthLabel: campaignMonthLabel(priorMonth),
            priceAsOf: priorOp.executedAt,
          },
          ...snap.snapshot,
        },
      };
    }

    const ledgerOptions = getLevelLedgerOptions(levelDef);
    const derived = deriveLedgerState(existingOps, ledgerOptions);
    if (!derived.ok) {
      return fail(500, 'corrupted_ledger', `El libro de operaciones es inconsistente: ${derived.reason}`);
    }

    const serverPrice = series.byTicker[ticker][currentMonth - 1];
    const orderQuote =
      side === 'buy'
        ? quoteBrokerBuy(
            derived.state,
            {
              brokerId: record.portfolio.brokerId,
              ticker,
              price: serverPrice,
              shares: validated.shares,
              budget: validated.budget,
            },
            ledgerOptions,
          )
        : quoteBrokerSell(
            derived.state,
            {
              brokerId: record.portfolio.brokerId,
              ticker,
              price: serverPrice,
              shares: validated.shares,
            },
            ledgerOptions,
          );

    if (!orderQuote.ok) {
      return fail(statusForRejection(orderQuote.code), orderQuote.code, orderQuote.reason);
    }

    const executedAt = nextOrderExecutedAt(currentMonth, existingOps);
    const candidateOp: BuyOperation | SellOperation = {
      id: 'pending',
      portfolioId: record.portfolio.id,
      executedAt,
      idempotencyKey,
      type: side,
      ticker: orderQuote.quote.ticker,
      shares: orderQuote.quote.shares,
      price: orderQuote.quote.price,
      amount: orderQuote.quote.amount,
      fee: orderQuote.quote.fee,
    };

    const checkAppend = appendOperation(existingOps, candidateOp, ledgerOptions);
    if (!checkAppend.ok) {
      return fail(statusForRejection(checkAppend.code), checkAppend.code, checkAppend.reason);
    }

    // SBX-28: si un `campaign_advance` o un cierre simultáneo cambió el mes o el estado mientras se
    // calculaba la orden, se rechaza en lugar de ejecutarla con el precio de un mes que ya pasó.
    // Queda una ventana residual entre esta lectura y la RPC (riesgo aceptado: ver el Registro de SBX-28).
    const fresh = await store.findPortfolioById(userId, record.portfolio.id);
    if (!fresh || fresh.portfolio.status !== 'active') {
      return fail(
        409,
        'portfolio_not_active',
        'La partida ya ha finalizado o está archivada y no admite cambios.',
      );
    }
    if ((fresh.portfolio.simulatedMonth ?? 1) !== (record.portfolio.simulatedMonth ?? 1)) {
      return fail(
        409,
        'invalid_advance',
        'La partida avanzó de mes mientras se procesaba la orden; recarga el estado antes de operar.',
      );
    }

    const appendRes = await store.appendOperations({
      userId,
      portfolioId: record.portfolio.id,
      operations: [candidateOp],
    });
    if (!appendRes.ok) {
      return fail(
        statusForRejection(appendRes.code),
        (appendRes.code as CampaignErrorCode) || 'invalid_operation',
        appendRes.reason,
      );
    }

    const updatedOps = await store.listOperations(userId, record.portfolio.id);
    const persistedOp = updatedOps.find(
      (op): op is BuyOperation | SellOperation =>
        op.idempotencyKey === idempotencyKey && (op.type === 'buy' || op.type === 'sell'),
    );
    if (!persistedOp) {
      return fail(500, 'internal_error', 'No se pudo recuperar la operación de campaña recién registrada.');
    }

    const isRaceDuplicate =
      appendRes.duplicates.includes(idempotencyKey) && appendRes.inserted.length === 0;
    if (
      isRaceDuplicate &&
      !isSameManualOrder(persistedOp, orderRequest, { brokerId, operations: updatedOps })
    ) {
      return fail(409, 'duplicate', 'La clave de idempotencia ya se utilizó en otra operación distinta.');
    }

    const snap = buildCampaignSnapshot({
      portfolio: record.portfolio,
      level: levelDef,
      series,
      operations: updatedOps,
      nowIso,
    });
    if (!('snapshot' in snap)) return snap;

    const opMonth = monthFromCampaignIso(persistedOp.executedAt, levelDef.durationMonths);
    return {
      status: 200,
      body: {
        ok: true,
        duplicate: isRaceDuplicate,
        operation: persistedOp,
        priceInfo: {
          ticker: persistedOp.ticker,
          price: persistedOp.price,
          currency: 'EUR',
          month: opMonth,
          monthLabel: campaignMonthLabel(opMonth),
          priceAsOf: persistedOp.executedAt,
        },
        ...snap.snapshot,
      },
    };
  }

  // ─── 5. campaign_advance ───────────────────────────────────────────────────
  const rawMonths = payload.months;
  const rawFinish = payload.finish;

  if (rawMonths !== undefined && rawMonths !== null && rawMonths !== 1 && rawMonths !== 3) {
    return fail(
      400,
      'invalid_advance',
      'Solo se puede avanzar 1 o 3 meses hacia delante; está prohibido retroceder.',
    );
  }
  if (rawFinish !== undefined && typeof rawFinish !== 'boolean') {
    return fail(400, 'invalid_advance', 'El parámetro finish debe ser booleano.');
  }

  const totalMonths = levelDef.durationMonths;
  const wantsFinish = rawFinish === true;
  const monthsStep = rawMonths === 1 || rawMonths === 3 ? rawMonths : null;

  // Caso A: todavía no ha llegado al último mes -> avanzar hacia delante 1 o 3 meses.
  if (currentMonth < totalMonths) {
    if (wantsFinish) {
      return fail(
        400,
        'invalid_advance',
        'No puedes finalizar la partida antes de llegar al último mes del nivel.',
      );
    }
    if (monthsStep === null) {
      return fail(400, 'invalid_advance', 'Indica si quieres avanzar 1 o 3 meses (months: 1 | 3).');
    }

    const targetMonth = currentMonth + monthsStep;
    if (targetMonth > totalMonths) {
      return fail(
        400,
        'invalid_advance',
        'No puedes avanzar 3 meses: quedan menos hasta el final del nivel.',
      );
    }

    // Reserva atómica de la transición de mes (`expectedStatus: 'active'` y `expectedSimulatedMonth: currentMonth`)
    // antes de insertar operaciones de meses nuevos: evita que dos `campaign_advance` simultáneos
    // retrocedan el mes o ingresen aportaciones futuras de una carrera perdedora (SBX-28).
    const updatedRecord = await store.updatePortfolio({
      userId,
      portfolioId: record.portfolio.id,
      expectedStatus: 'active',
      expectedSimulatedMonth: currentMonth,
      simulatedMonth: targetMonth,
    });
    if (!updatedRecord) {
      const reloaded = await store.findPortfolioById(userId, record.portfolio.id);
      if (!reloaded || reloaded.portfolio.mode !== 'campaign_history') {
        return fail(404, 'portfolio_not_found', 'No se encontró la partida al actualizar el mes.');
      }
      if (reloaded.portfolio.status !== 'active') {
        return fail(
          409,
          'portfolio_not_active',
          'La partida ya ha finalizado o está archivada y no admite cambios.',
        );
      }
      return fail(
        409,
        'invalid_advance',
        'La partida ya avanzó en otra petición simultánea; recarga el estado antes de continuar.',
      );
    }

    const accrued = await loadAccruedCampaignOperations({
      store,
      userId,
      portfolio: updatedRecord.portfolio,
      level: levelDef,
      series,
      targetMonth,
    });
    if (!('operations' in accrued)) return accrued;

    const snap = buildCampaignSnapshot({
      portfolio: updatedRecord.portfolio,
      level: levelDef,
      series,
      operations: accrued.operations,
      nowIso,
    });
    if (!('snapshot' in snap)) return snap;

    return {
      status: 200,
      body: {
        ok: true,
        finished: false,
        ...snap.snapshot,
      },
    };
  }

  // Caso B: ya está en `totalMonths` -> solo `finish: true` cierra y puntúa. El cierre es irreversible,
  // así que un avance de más se rechaza en lugar de interpretarse como cierre.
  if (!wantsFinish) {
    return fail(
      400,
      'invalid_advance',
      'La partida ya alcanzó el último mes; envía finish: true para cerrarla y evaluar tu resultado.',
    );
  }

  const accruedBeforeFinish = await loadAccruedCampaignOperations({
    store,
    userId,
    portfolio: record.portfolio,
    level: levelDef,
    series,
    targetMonth: totalMonths,
  });
  if (!('operations' in accruedBeforeFinish)) return accruedBeforeFinish;

  // Cierre condicional atómico (`expectedStatus: 'active'`): una vez `status = 'finished'`, ninguna
  // orden concurrente puede añadirse en `sandbox_append_operations` y un segundo `finish` simultáneo
  // recibe `409 portfolio_not_active` limpio en lugar de duplicar el cierre (SBX-28).
  const lockedFinish = await store.updatePortfolio({
    userId,
    portfolioId: record.portfolio.id,
    expectedStatus: 'active',
    expectedSimulatedMonth: totalMonths,
    simulatedMonth: totalMonths,
    status: 'finished',
    finishedAt: nowIso,
  });
  if (!lockedFinish) {
    const reloaded = await store.findPortfolioById(userId, record.portfolio.id);
    if (!reloaded || reloaded.portfolio.mode !== 'campaign_history') {
      return fail(404, 'portfolio_not_found', 'No se encontró la partida al cerrarla.');
    }
    return fail(
      409,
      'portfolio_not_active',
      'La partida ya ha finalizado o está archivada y no admite cambios.',
    );
  }

  const allOps = await store.listOperations(userId, lockedFinish.portfolio.id);
  const finishedResult = buildFinishedCampaignResult({
    portfolio: lockedFinish.portfolio,
    level: levelDef,
    series,
    operations: allOps,
    finishedAt: nowIso,
  });

  const finishedRecord =
    (await store.updatePortfolio({
      userId,
      portfolioId: lockedFinish.portfolio.id,
      expectedStatus: 'finished',
      stars: finishedResult.score.stars,
      scoreSummary: finishedResult.score,
    })) ?? lockedFinish;

  const snap = buildCampaignSnapshot({
    portfolio: finishedRecord.portfolio,
    level: levelDef,
    series,
    operations: allOps,
    nowIso,
    finishedResultOverride: finishedResult,
  });
  if (!('snapshot' in snap)) return snap;

  return {
    status: 200,
    body: {
      ok: true,
      finished: true,
      ...snap.snapshot,
    },
  };
}
