// Servicio de dominio del servidor para `/api/sandbox` (SBX-10).
//
// Desacoplado de Vercel (`VercelRequest`/`VercelResponse`) mediante inyección de dependencias
// (`SandboxStore`, `SandboxQuoteProvider`, `now`, `accrueOnOpen`) para poder probar todas las
// rutas, validaciones, carreras e invariantes financieras en `scripts/sandbox/sandbox.test.ts`.
import { BROKER_CONFIGS } from '../../src/data/brokers.js';
import { getSandboxEtf, isSandboxTicker } from '../../src/data/sandboxCatalog.js';
import {
  detectPositionSplits,
  valuePositionsWithSplits,
} from '../../src/engine/sandbox/accrual.js';
import {
  appendOperation,
  deriveLedgerState,
  roundEur,
} from '../../src/engine/sandbox/ledger.js';
import {
  isSameManualOrder,
  quoteBrokerBuy,
  quoteBrokerSell,
} from '../../src/engine/sandbox/orders.js';
import type { ManualOrderRequest } from '../../src/engine/sandbox/orders.js';
import {
  TAX_ESTIMATE_NOTE,
  estimateTaxes,
  netValueAfterTaxes,
} from '../../src/engine/sandbox/taxes.js';
import type {
  BuyOperation,
  CampaignAdvanceResponseBody,
  CampaignLevelsResponseBody,
  CampaignOrderResponseBody,
  CampaignStartResponseBody,
  CampaignStateResponseBody,
  CorporateSplitEvent,
  EUR,
  IsoDateTime,
  LedgerOperation,
  LedgerState,
  LiveChallengeAbandonResponseBody,
  LiveChallengeOrderResponseBody,
  LiveChallengeStartResponseBody,
  LiveChallengeStateResponseBody,
  LiveChallengesResponseBody,
  Position,
  SandboxComparisonPoint,
  SandboxComparisonSummary,
  SandboxPortfolio,
  SellOperation,
  Shares,
  SplitWarning,
  TaxEstimate,
} from '../../src/types/sandbox.js';
import { handleLiveChallengeRequest } from '../_campaign/liveChallenges.js';
import type { LiveChallengeAction } from '../_campaign/liveChallenges.js';
import { handleCampaignRequest } from '../_campaign/timeMachine.js';
import type { CampaignAction, CampaignSeriesDataset } from '../_campaign/timeMachine.js';
import { accrueSandboxPortfolioOnOpen } from './accrual.js';
import {
  buildSandboxPortfolioComparison,
  createYahooDailyHistoryProvider,
} from './history.js';
import type { SandboxDailyHistoryProvider } from './history.js';
import type {
  SandboxCorporateEventsProvider,
  SandboxMarketQuote,
  SandboxQuoteProvider,
} from './quotes.js';
import type { PortfolioRecord, SandboxStore } from './store.js';

/** Límite superior razonable por cartera/ingreso para encajar con holgura en `numeric(14, 2)`. */
const MAX_SANDBOX_EUR: EUR = 100_000_000;
const MAX_CREATION_KEY_LENGTH = 120;
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

export type SandboxAction =
  | 'create'
  | 'state'
  | 'get'
  | 'buy'
  | 'sell'
  | 'quote'
  | 'comparison'
  | 'history'
  | 'reset'
  | 'archive'
  | CampaignAction
  | LiveChallengeAction;

export type SandboxErrorCode =
  | 'method_not_allowed'
  | 'server_misconfigured'
  | 'unauthorized'
  | 'invalid_json'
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
  | 'invalid_currency'
  | 'price_unavailable'
  | 'level_locked'
  | 'portfolio_not_found'
  | 'portfolio_not_active'
  | 'active_portfolio_exists'
  | 'active_challenge_exists'
  | 'challenge_finished'
  | 'duplicate'
  | 'corrupted_ledger'
  | 'internal_error';

export interface SandboxApiErrorBody {
  ok: false;
  code: SandboxErrorCode;
  /** Mensaje legible en español para la interfaz (idéntico a `reason`). */
  error: string;
  /** Alias compatible con `ApplyOperationResult` del motor del libro. */
  reason: string;
}

export interface AccrualSummary {
  /** Operaciones vencidas añadidas al abrir la cartera (aportaciones, dividendos y custodia en SBX-11). */
  appliedCount: number;
  /** Avisos informativos del devengo en español (splits, custodia aplazada o incidencias de proveedor). */
  warnings: string[];
  /** Custodia pendiente de cobro por falta de efectivo al cierre del último trimestre natural cerrado. */
  deferredCustody?: EUR;
  /** Posiciones abiertas afectadas por splits posteriores a su compra, con ratio, fechas y ajuste. */
  splitWarnings?: SplitWarning[];
}

export interface AccrualContext {
  userId: string;
  portfolio: SandboxPortfolio;
  operations: LedgerOperation[];
  now: IsoDateTime;
  store: SandboxStore;
  quotes: SandboxQuoteProvider;
  events?: SandboxCorporateEventsProvider;
}

export type AccrueOnOpenHook = (
  ctx: AccrualContext,
) => Promise<{ operations: LedgerOperation[]; accrual: AccrualSummary }>;

export interface PortfolioValuationSnapshot {
  /** Valor de mercado de las posiciones abiertas (ajustado por splits si aplica; las de `missingPrices` van a coste). */
  positionsValue: EUR;
  /** Valor bruto total (`cash + positionsValue`). */
  totalValue: EUR;
  /** Valor neto estimado tras descontar la provisión fiscal (`totalValue - taxes.provision`). */
  netValue: EUR;
  /** Tickers en cartera cuyo precio en vivo no pudo obtenerse y se valoraron a coste. */
  missingPrices: string[];
  /** Cotizaciones en EUR consultadas por posición abierta, con su `priceAsOf` y estado de mercado. */
  quotes: Record<string, SandboxMarketQuote>;
  /** Motivo de fallo por ticker cuando alguno entra en `missingPrices`. */
  quoteErrors: Record<string, string>;
  /** Posiciones abiertas afectadas por splits posteriores a su compra (nunca se valoran mal en silencio). */
  splitWarnings: SplitWarning[];
  /** Instante del servidor en el que se calculó el snapshot. */
  asOf: IsoDateTime;
}

export interface ActivePortfolioSnapshot {
  portfolio: SandboxPortfolio;
  operations: LedgerOperation[];
  state: LedgerState;
  valuation: PortfolioValuationSnapshot;
  taxes: TaxEstimate;
  taxNote: string;
  accrual: AccrualSummary;
}

export interface EmptyPortfolioSnapshot {
  portfolio: null;
  operations: [];
  state: null;
  valuation: null;
  taxes: null;
  taxNote: string;
  accrual: null;
}

export type SandboxStateResponseBody =
  | ({ ok: true } & ActivePortfolioSnapshot)
  | ({ ok: true } & EmptyPortfolioSnapshot);

export interface SandboxCreateResponseBody extends ActivePortfolioSnapshot {
  ok: true;
  /** `true` si se creó ahora; `false` si se devolvió una cartera previa con la misma `creationKey`. */
  created: boolean;
}

export interface SandboxOrderResponseBody extends ActivePortfolioSnapshot {
  ok: true;
  /** `true` si la `idempotencyKey` ya estaba registrada para la misma orden y no se duplicó. */
  duplicate: boolean;
  operation: BuyOperation | SellOperation;
  priceInfo: SandboxMarketQuote;
}

export interface SandboxQuoteResponseBody {
  ok: true;
  quotes: Record<string, SandboxMarketQuote>;
}

export interface SandboxComparisonResponseBody {
  ok: true;
  points: SandboxComparisonPoint[];
  summary: SandboxComparisonSummary;
}

export interface SandboxResetResponseBody extends EmptyPortfolioSnapshot {
  ok: true;
  /** Identificador de la cartera archivada (o `null` si ya no había ninguna activa). */
  archivedPortfolioId: string | null;
}

export type SandboxApiResponseBody =
  | SandboxApiErrorBody
  | SandboxStateResponseBody
  | SandboxCreateResponseBody
  | SandboxOrderResponseBody
  | SandboxQuoteResponseBody
  | SandboxComparisonResponseBody
  | SandboxResetResponseBody
  | CampaignLevelsResponseBody
  | CampaignStartResponseBody
  | CampaignStateResponseBody
  | CampaignOrderResponseBody
  | CampaignAdvanceResponseBody
  | LiveChallengesResponseBody
  | LiveChallengeStartResponseBody
  | LiveChallengeStateResponseBody
  | LiveChallengeOrderResponseBody
  | LiveChallengeAbandonResponseBody;

export interface SandboxHttpResult {
  status: number;
  headers?: Record<string, string>;
  body: SandboxApiResponseBody;
}

export interface SandboxRequestEnvelope {
  method: string;
  authorizationHeader?: string;
  query: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface SandboxServiceDeps {
  store: SandboxStore | null;
  quotes: SandboxQuoteProvider;
  /** Proveedor inyectable de eventos corporativos de Yahoo Finance (dividendos, splits y cierres en EUR). */
  events?: SandboxCorporateEventsProvider;
  /** Proveedor inyectable de cierres diarios en EUR para la serie comparativa (SBX-16). */
  history?: SandboxDailyHistoryProvider;
  now?: () => IsoDateTime;
  /** Hook de devengo al abrir o antes de operar (`accrueSandboxPortfolioOnOpen` por defecto, SBX-11). */
  accrueOnOpen?: AccrueOnOpenHook;
  /** Dataset histórico inyectable para pruebas deterministas de la máquina del tiempo (SBX-21). */
  campaignSeries?: CampaignSeriesDataset;
}

function fail(
  status: number,
  code: SandboxErrorCode,
  reason: string,
  headers?: Record<string, string>,
): SandboxHttpResult {
  return {
    status,
    ...(headers ? { headers } : {}),
    body: { ok: false, code, error: reason, reason },
  };
}

function extractBearerToken(authHeader?: string): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function firstQueryString(val: string | string[] | undefined): string | undefined {
  if (typeof val === 'string') return val;
  if (Array.isArray(val) && typeof val[0] === 'string') return val[0];
  return undefined;
}

const VALID_ACTIONS = new Set<SandboxAction>([
  'create',
  'state',
  'get',
  'buy',
  'sell',
  'quote',
  'comparison',
  'history',
  'reset',
  'archive',
  'campaign_levels',
  'campaign_start',
  'campaign_state',
  'campaign_buy',
  'campaign_sell',
  'campaign_advance',
  'live_challenges',
  'live_start',
  'live_state',
  'live_buy',
  'live_sell',
  'live_abandon',
  'live_archive',
]);

const CAMPAIGN_ACTIONS = new Set<CampaignAction>([
  'campaign_levels',
  'campaign_start',
  'campaign_state',
  'campaign_buy',
  'campaign_sell',
  'campaign_advance',
]);

const LIVE_CHALLENGE_ACTIONS = new Set<LiveChallengeAction>([
  'live_challenges',
  'live_start',
  'live_state',
  'live_buy',
  'live_sell',
  'live_abandon',
  'live_archive',
]);

function isCampaignAction(action: SandboxAction): action is CampaignAction {
  return CAMPAIGN_ACTIONS.has(action as CampaignAction);
}

function isLiveChallengeAction(action: SandboxAction): action is LiveChallengeAction {
  return LIVE_CHALLENGE_ACTIONS.has(action as LiveChallengeAction);
}

function resolveAction(
  query: Record<string, string | string[] | undefined>,
  payload: Record<string, unknown>,
): { ok: true; action: SandboxAction } | SandboxHttpResult {
  const queryActionRaw = firstQueryString(query.action)?.trim().toLowerCase();
  const bodyActionRaw = typeof payload.action === 'string' ? payload.action.trim().toLowerCase() : undefined;

  if (queryActionRaw && bodyActionRaw && queryActionRaw !== bodyActionRaw) {
    return fail(400, 'invalid_action', 'El parámetro action de la URL no coincide con el del cuerpo de la petición.');
  }

  const raw = bodyActionRaw || queryActionRaw;
  if (!raw) {
    return fail(400, 'invalid_action', 'Falta el parámetro action (create, state, buy, sell o quote).');
  }
  if (!VALID_ACTIONS.has(raw as SandboxAction)) {
    return fail(400, 'invalid_action', `Acción desconocida: ${raw}.`);
  }
  return { ok: true, action: raw as SandboxAction };
}

export interface ValidatedCreateInput {
  brokerId: string;
  initialCapital: EUR;
  monthlyContribution: EUR;
  creationKey: string;
}

export function validateCreateInput(payload: Record<string, unknown>):
  | { ok: true; value: ValidatedCreateInput }
  | SandboxHttpResult {
  const brokerId = typeof payload.brokerId === 'string' ? payload.brokerId.trim() : '';
  if (!brokerId || !BROKER_CONFIGS.some((b) => b.id === brokerId)) {
    return fail(400, 'invalid_broker', 'Selecciona un bróker válido.');
  }

  if (typeof payload.initialCapital !== 'number' || !Number.isFinite(payload.initialCapital)) {
    return fail(400, 'invalid_amount', 'El capital inicial debe ser un número válido.');
  }
  if (payload.initialCapital <= 0 || payload.initialCapital > MAX_SANDBOX_EUR) {
    return fail(400, 'invalid_amount', 'El capital inicial debe ser mayor que cero y no superar 100.000.000 €.');
  }
  const initialCapital = roundEur(payload.initialCapital);
  if (initialCapital <= 0) {
    return fail(400, 'invalid_amount', 'El capital inicial debe ser de al menos 0,01 €.');
  }

  const rawMonthly = payload.monthlyContribution ?? 0;
  if (typeof rawMonthly !== 'number' || !Number.isFinite(rawMonthly)) {
    return fail(400, 'invalid_amount', 'La aportación mensual debe ser un número válido.');
  }
  if (rawMonthly < 0 || rawMonthly > MAX_SANDBOX_EUR) {
    return fail(400, 'invalid_amount', 'La aportación mensual debe ser cero o positiva y no superar 100.000.000 €.');
  }
  const monthlyContribution = roundEur(rawMonthly);

  const creationKey = typeof payload.creationKey === 'string' ? payload.creationKey.trim() : '';
  if (!creationKey || creationKey.length > MAX_CREATION_KEY_LENGTH) {
    return fail(
      400,
      'invalid_creation_key',
      `Falta la clave de creación (creationKey, entre 1 y ${MAX_CREATION_KEY_LENGTH} caracteres).`,
    );
  }

  return {
    ok: true,
    value: { brokerId, initialCapital, monthlyContribution, creationKey },
  };
}

export interface ValidatedBuyInput {
  ticker: string;
  shares?: Shares;
  budget?: EUR;
  idempotencyKey: string;
}

export function validateBuyInput(payload: Record<string, unknown>):
  | { ok: true; value: ValidatedBuyInput }
  | SandboxHttpResult {
  const rawTicker = typeof payload.ticker === 'string' ? payload.ticker.trim().toUpperCase() : '';
  if (!rawTicker) {
    return fail(400, 'unknown_ticker', 'Falta el ticker del ETF a comprar.');
  }
  const etf = getSandboxEtf(rawTicker);
  if (!etf) {
    return fail(400, 'unknown_ticker', `El ETF ${rawTicker} no pertenece al catálogo del simulador.`);
  }

  const idempotencyKey = typeof payload.idempotencyKey === 'string' ? payload.idempotencyKey.trim() : '';
  if (!idempotencyKey || idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    return fail(
      400,
      'invalid_idempotency_key',
      `Falta la clave de idempotencia (idempotencyKey, entre 1 y ${MAX_IDEMPOTENCY_KEY_LENGTH} caracteres).`,
    );
  }

  const hasShares = payload.shares !== undefined && payload.shares !== null;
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
    return {
      ok: true,
      value: { ticker: etf.ticker, shares: payload.shares, idempotencyKey },
    };
  }

  if (typeof payload.budget !== 'number' || !Number.isFinite(payload.budget)) {
    return fail(400, 'invalid_amount', 'El importe a invertir no es un número válido.');
  }
  return {
    ok: true,
    value: { ticker: etf.ticker, budget: payload.budget, idempotencyKey },
  };
}

export interface ValidatedSellInput {
  ticker: string;
  /** `undefined` significa vender toda la posición. */
  shares?: Shares;
  idempotencyKey: string;
}

export function validateSellInput(payload: Record<string, unknown>):
  | { ok: true; value: ValidatedSellInput }
  | SandboxHttpResult {
  const rawTicker = typeof payload.ticker === 'string' ? payload.ticker.trim().toUpperCase() : '';
  if (!rawTicker) {
    return fail(400, 'unknown_ticker', 'Falta el ticker del ETF a vender.');
  }
  const etf = getSandboxEtf(rawTicker);
  if (!etf) {
    return fail(400, 'unknown_ticker', `El ETF ${rawTicker} no pertenece al catálogo del simulador.`);
  }

  const idempotencyKey = typeof payload.idempotencyKey === 'string' ? payload.idempotencyKey.trim() : '';
  if (!idempotencyKey || idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    return fail(
      400,
      'invalid_idempotency_key',
      `Falta la clave de idempotencia (idempotencyKey, entre 1 y ${MAX_IDEMPOTENCY_KEY_LENGTH} caracteres).`,
    );
  }

  const hasShares = payload.shares !== undefined && payload.shares !== null;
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
    return {
      ok: true,
      value: { ticker: etf.ticker, shares: payload.shares, idempotencyKey },
    };
  }

  return {
    ok: true,
    value: { ticker: etf.ticker, idempotencyKey },
  };
}

/** Rellena `assetClass` y `dividendPolicy` en cada posición derivada a partir de `SANDBOX_CATALOG`. */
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

function statusForBusinessRejection(code: string): number {
  switch (code) {
    case 'invalid_amount':
    case 'invalid_shares':
    case 'unknown_ticker':
      return 400;
    case 'portfolio_not_found':
      return 404;
    case 'portfolio_not_active':
    case 'active_portfolio_exists':
    case 'active_challenge_exists':
    case 'challenge_finished':
    case 'duplicate':
      return 409;
    case 'insufficient_cash':
    case 'insufficient_shares':
    case 'invalid_portfolio':
    case 'invalid_operation':
    default:
      return 422;
  }
}

async function buildPortfolioSnapshot(params: {
  portfolio: SandboxPortfolio;
  operations: LedgerOperation[];
  accrual: AccrualSummary;
  quotesProvider: SandboxQuoteProvider;
  nowIso: IsoDateTime;
  knownQuotes?: ReadonlyMap<string, SandboxMarketQuote>;
}): Promise<{ ok: true; snapshot: ActivePortfolioSnapshot } | SandboxHttpResult> {
  const { portfolio, operations, accrual, quotesProvider, nowIso, knownQuotes } = params;

  const derived = deriveLedgerState(operations, { isKnownTicker: isSandboxTicker });
  if (!derived.ok) {
    return fail(500, 'corrupted_ledger', `El libro de operaciones es inconsistente: ${derived.reason}`);
  }
  const state = enrichStateWithCatalog(derived.state);

  const taxRes = estimateTaxes(operations, { isKnownTicker: isSandboxTicker });
  if (!taxRes.ok) {
    return fail(500, 'corrupted_ledger', `No se pudieron estimar los impuestos del libro: ${taxRes.reason}`);
  }

  const prices: Record<string, number | undefined> = {};
  const quotes: Record<string, SandboxMarketQuote> = {};
  const quoteErrors: Record<string, string> = {};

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

  const splitsByTicker: Record<string, readonly CorporateSplitEvent[]> = {};
  for (const sw of accrual.splitWarnings ?? []) {
    if (sw.splits.length > 0) {
      splitsByTicker[sw.ticker] = sw.splits;
    }
  }
  const activeSplitWarnings = detectPositionSplits(state.positions, splitsByTicker, nowIso);
  const valued = valuePositionsWithSplits(state, prices, activeSplitWarnings);
  const netValue = netValueAfterTaxes(valued.totalValue, taxRes.estimate);

  const priorSplitMessages = new Set((accrual.splitWarnings ?? []).map((sw) => sw.message));
  const syncedWarnings = accrual.warnings.filter((w) => !priorSplitMessages.has(w));
  for (const sw of activeSplitWarnings) {
    if (!syncedWarnings.includes(sw.message)) {
      syncedWarnings.push(sw.message);
    }
  }

  const normalizedAccrual: AccrualSummary =
    accrual.splitWarnings !== undefined
      ? { ...accrual, warnings: syncedWarnings, splitWarnings: activeSplitWarnings }
      : accrual;

  return {
    ok: true,
    snapshot: {
      portfolio,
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
      accrual: normalizedAccrual,
    },
  };
}

const defaultAccrueOnOpen: AccrueOnOpenHook = accrueSandboxPortfolioOnOpen;

function buildExistingOrderQuoteInfo(op: BuyOperation | SellOperation): SandboxMarketQuote {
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

/**
 * Resuelve la cartera `sandbox` objetivo del usuario autenticado:
 * - Si el cliente envía `portfolioId` (query o body), exige que pertenezca al usuario y sea de
 *   `mode === 'sandbox'`; en cualquier otro caso responde `404 portfolio_not_found` sin filtrar si
 *   el UUID existe en otra cuenta o modo (defensa anti-IDOR, SBX-28).
 * - Si no envía `portfolioId`, busca la cartera `sandbox` activa del usuario.
 */
async function resolveTargetSandboxPortfolio(params: {
  userId: string;
  query: Record<string, string | string[] | undefined>;
  payload: Record<string, unknown>;
  store: SandboxStore;
}): Promise<
  | { ok: true; record: PortfolioRecord | null; explicitId: boolean }
  | SandboxHttpResult
> {
  const rawPortfolioId =
    params.payload.portfolioId !== undefined
      ? params.payload.portfolioId
      : firstQueryString(params.query.portfolioId);

  if (rawPortfolioId !== undefined && rawPortfolioId !== null) {
    if (typeof rawPortfolioId !== 'string' || rawPortfolioId.trim() === '') {
      return fail(400, 'invalid_portfolio', 'El identificador de la cartera no es válido.');
    }
    const requestedId = rawPortfolioId.trim();
    const record = await params.store.findPortfolioById(params.userId, requestedId);
    if (!record || record.portfolio.mode !== 'sandbox') {
      return fail(404, 'portfolio_not_found', 'No se encontró esa cartera en tu cuenta.');
    }
    return { ok: true, record, explicitId: true };
  }

  const active = await params.store.findActivePortfolio(params.userId, 'sandbox');
  return { ok: true, record: active, explicitId: false };
}

/**
 * Ejecuta una petición sobre `/api/sandbox` con dependencias inyectadas.
 * Ignora explícitamente cualquier `userId`, `price`, `amount` o `fee` que envíe el cliente.
 */
export async function handleSandboxRequest(
  req: SandboxRequestEnvelope,
  deps: SandboxServiceDeps,
): Promise<SandboxHttpResult> {
  const method = req.method.toUpperCase();
  if (method !== 'GET' && method !== 'POST') {
    return fail(405, 'method_not_allowed', 'Método HTTP no permitido.', { Allow: 'GET, POST, OPTIONS' });
  }

  if (!deps.store) {
    return fail(500, 'server_misconfigured', 'Faltan variables de Supabase en el servidor.');
  }

  let payload: Record<string, unknown> = {};
  if (req.body !== undefined && req.body !== null && req.body !== '') {
    if (!isPlainObject(req.body)) {
      return fail(400, 'invalid_json', 'El cuerpo de la petición debe ser un objeto JSON.');
    }
    payload = req.body;
  }

  const actionRes = resolveAction(req.query, payload);
  if (!('action' in actionRes)) return actionRes;
  const { action } = actionRes;

  const isReadAction =
    action === 'state' ||
    action === 'get' ||
    action === 'quote' ||
    action === 'comparison' ||
    action === 'history' ||
    action === 'campaign_levels' ||
    action === 'campaign_state' ||
    action === 'live_challenges' ||
    action === 'live_state';
  if (method === 'GET' && !isReadAction) {
    return fail(405, 'method_not_allowed', `La acción ${action} requiere el método POST.`, { Allow: 'POST' });
  }

  // Autenticación obligatoria por token Bearer (NUNCA se lee un userId enviado por el cliente).
  const token = extractBearerToken(req.authorizationHeader);
  if (!token) {
    return fail(401, 'unauthorized', 'Sesión no válida. Inicia sesión para usar el simulador.');
  }

  const auth = await deps.store.verifyAccessToken(token);
  if (!auth) {
    return fail(401, 'unauthorized', 'Sesión no válida o caducada.');
  }
  const { userId } = auth;
  const nowIso = deps.now ? deps.now() : new Date().toISOString();
  const accrueOnOpen = deps.accrueOnOpen ?? defaultAccrueOnOpen;

  try {
    // ─── Acciones de la máquina del tiempo / campaña histórica (SBX-21) ────────
    if (isCampaignAction(action)) {
      return await handleCampaignRequest({
        action,
        userId,
        query: req.query,
        payload,
        store: deps.store,
        nowIso,
        seriesDataset: deps.campaignSeries,
      });
    }
    // ─── Acciones de los retos en vivo de campaña (SBX-25) ────────────────────
    if (isLiveChallengeAction(action)) {
      return await handleLiveChallengeRequest({
        action,
        userId,
        query: req.query,
        payload,
        store: deps.store,
        quotes: deps.quotes,
        events: deps.events,
        history: deps.history,
        nowIso,
      });
    }
    // ─── Acción: quote (preconsulta de precio validado en EUR para el catálogo) ───
    if (action === 'quote') {
      const rawTickers =
        firstQueryString(req.query.tickers) ??
        firstQueryString(req.query.ticker) ??
        (typeof payload.tickers === 'string'
          ? payload.tickers
          : typeof payload.ticker === 'string'
            ? payload.ticker
            : Array.isArray(payload.tickers)
              ? payload.tickers.filter((t): t is string => typeof t === 'string').join(',')
              : '');

      const list = Array.from(
        new Set(
          rawTickers
            .split(',')
            .map((t) => t.trim().toUpperCase())
            .filter(Boolean),
        ),
      );
      if (list.length === 0 || list.length > 30) {
        return fail(400, 'unknown_ticker', 'Indica entre 1 y 30 tickers del catálogo cerrado.');
      }

      const quotes: Record<string, SandboxMarketQuote> = {};
      for (const ticker of list) {
        if (!isSandboxTicker(ticker)) {
          return fail(400, 'unknown_ticker', `El ETF ${ticker} no pertenece al catálogo del simulador.`);
        }
      }
      const results = await Promise.all(list.map((t) => deps.quotes.getQuote(t, nowIso)));
      for (const r of results) {
        if (!r.ok) return fail(r.status, r.code, r.reason);
        quotes[r.quote.ticker] = r.quote;
      }
      return { status: 200, body: { ok: true, quotes } };
    }

    // ─── Acción: create (alta idempotente de cartera sandbox) ────────────────────
    if (action === 'create') {
      const validated = validateCreateInput(payload);
      if (!('value' in validated)) return validated;
      const { brokerId, initialCapital, monthlyContribution, creationKey } = validated.value;

      // 1. Idempotencia: si ya existe una cartera del usuario con la misma `creationKey` en modo sandbox, se devuelve.
      const existingByKey = await deps.store.findPortfolioByCreationKey(userId, creationKey);
      if (existingByKey) {
        if (existingByKey.portfolio.mode !== 'sandbox') {
          return fail(409, 'duplicate', 'Esa clave de creación ya pertenece a otra partida.');
        }
        const initialExistingOps = await deps.store.listOperations(userId, existingByKey.portfolio.id);
        const accruedExisting = await accrueOnOpen({
          userId,
          portfolio: existingByKey.portfolio,
          operations: initialExistingOps,
          now: nowIso,
          store: deps.store,
          quotes: deps.quotes,
          events: deps.events,
        });
        const snap = await buildPortfolioSnapshot({
          portfolio: existingByKey.portfolio,
          operations: accruedExisting.operations,
          accrual: accruedExisting.accrual,
          quotesProvider: deps.quotes,
          nowIso,
        });
        if (!('snapshot' in snap)) return snap;
        return { status: 200, body: { ok: true, created: false, ...snap.snapshot } };
      }

      // 2. Solo puede haber una cartera `sandbox` activa a la vez (SBX-17 archivará la anterior al reiniciar).
      const activeExisting = await deps.store.findActivePortfolio(userId, 'sandbox');
      if (activeExisting) {
        return fail(
          409,
          'active_portfolio_exists',
          'Ya tienes una cartera activa en el sandbox. Reiníciala antes de crear una nueva.',
        );
      }

      // 3. Escritura atómica en Supabase (cartera + operación `initial-deposit`).
      const createdRes = await deps.store.createPortfolio({
        userId,
        creationKey,
        mode: 'sandbox',
        brokerId,
        initialCapital,
        monthlyContribution,
        level: null,
        simulatedMonth: null,
        startedAt: nowIso,
      });

      if (!createdRes.ok) {
        return fail(
          statusForBusinessRejection(createdRes.code),
          (createdRes.code as SandboxErrorCode) || 'invalid_portfolio',
          createdRes.reason,
        );
      }

      const record = await deps.store.findPortfolioById(userId, createdRes.portfolioId);
      if (!record) {
        return fail(500, 'internal_error', 'No se pudo cargar la cartera recién creada.');
      }
      const ops = await deps.store.listOperations(userId, record.portfolio.id);
      const snap = await buildPortfolioSnapshot({
        portfolio: record.portfolio,
        operations: ops,
        accrual: { appliedCount: 0, deferredCustody: 0, warnings: [], splitWarnings: [] },
        quotesProvider: deps.quotes,
        nowIso,
      });
      if (!('snapshot' in snap)) return snap;

      return {
        status: createdRes.created ? 201 : 200,
        body: { ok: true, created: createdRes.created, ...snap.snapshot },
      };
    }

    // ─── Acción: state / get (lectura de cartera activa, devengo SBX-11 y valoración) ───
    if (action === 'state' || action === 'get') {
      const target = await resolveTargetSandboxPortfolio({
        userId,
        query: req.query,
        payload,
        store: deps.store,
      });
      if (!('record' in target)) return target;
      const active = target.record;
      if (!active) {
        return {
          status: 200,
          body: {
            ok: true,
            portfolio: null,
            operations: [],
            state: null,
            valuation: null,
            taxes: null,
            taxNote: TAX_ESTIMATE_NOTE,
            accrual: null,
          },
        };
      }

      const initialOps = await deps.store.listOperations(userId, active.portfolio.id);
      const accrued = await accrueOnOpen({
        userId,
        portfolio: active.portfolio,
        operations: initialOps,
        now: nowIso,
        store: deps.store,
        quotes: deps.quotes,
        events: deps.events,
      });

      const snap = await buildPortfolioSnapshot({
        portfolio: active.portfolio,
        operations: accrued.operations,
        accrual: accrued.accrual,
        quotesProvider: deps.quotes,
        nowIso,
      });
      if (!('snapshot' in snap)) return snap;

      return { status: 200, body: { ok: true, ...snap.snapshot } };
    }

    // ─── Acción: reset / archive (archiva la cartera sandbox activa sin borrar operaciones, SBX-17) ───
    if (action === 'reset' || action === 'archive') {
      if (!deps.store.updatePortfolio) {
        return fail(
          500,
          'server_misconfigured',
          'El almacén de carteras no soporta el archivado de carteras.',
        );
      }

      const rawPortfolioId =
        payload.portfolioId !== undefined
          ? payload.portfolioId
          : firstQueryString(req.query.portfolioId);

      let archivedPortfolioId: string | null = null;

      if (rawPortfolioId !== undefined && rawPortfolioId !== null) {
        if (typeof rawPortfolioId !== 'string' || rawPortfolioId.trim() === '') {
          return fail(400, 'invalid_portfolio', 'El identificador de la cartera no es válido.');
        }
        const requestedId = rawPortfolioId.trim();
        const record = await deps.store.findPortfolioById(userId, requestedId);
        if (!record) {
          return fail(404, 'portfolio_not_found', 'No se encontró esa cartera en tu cuenta.');
        }
        if (record.portfolio.mode !== 'sandbox') {
          return fail(400, 'invalid_portfolio', 'Solo se pueden reiniciar carteras del modo sandbox.');
        }
        if (record.portfolio.status === 'active') {
          const updated = await deps.store.updatePortfolio({
            userId,
            portfolioId: record.portfolio.id,
            expectedStatus: 'active',
            status: 'archived',
          });
          if (!updated) {
            const reloaded = await deps.store.findPortfolioById(userId, record.portfolio.id);
            if (!reloaded) {
              return fail(404, 'portfolio_not_found', 'No se encontró esa cartera en tu cuenta.');
            }
            if (reloaded.portfolio.status === 'archived') {
              archivedPortfolioId = reloaded.portfolio.id;
            } else {
              return fail(409, 'portfolio_not_active', 'La cartera no está activa.');
            }
          } else {
            archivedPortfolioId = updated.portfolio.id;
          }
        } else if (record.portfolio.status === 'archived') {
          // Idempotencia: un reintento sobre una cartera ya archivada responde limpio.
          archivedPortfolioId = record.portfolio.id;
        } else {
          return fail(409, 'portfolio_not_active', 'La cartera no está activa.');
        }
      } else {
        const active = await deps.store.findActivePortfolio(userId, 'sandbox');
        if (active) {
          const updated = await deps.store.updatePortfolio({
            userId,
            portfolioId: active.portfolio.id,
            expectedStatus: 'active',
            status: 'archived',
          });
          if (!updated) {
            const reloaded = await deps.store.findPortfolioById(userId, active.portfolio.id);
            if (reloaded?.portfolio.status === 'archived') {
              archivedPortfolioId = reloaded.portfolio.id;
            }
          } else {
            archivedPortfolioId = updated.portfolio.id;
          }
        }
      }

      return {
        status: 200,
        body: {
          ok: true,
          archivedPortfolioId,
          portfolio: null,
          operations: [],
          state: null,
          valuation: null,
          taxes: null,
          taxNote: TAX_ESTIMATE_NOTE,
          accrual: null,
        },
      };
    }

    // ─── Acción: comparison / history (serie diaria comparada frente al plan automático, SBX-16) ───
    if (action === 'comparison' || action === 'history') {
      const target = await resolveTargetSandboxPortfolio({
        userId,
        query: req.query,
        payload,
        store: deps.store,
      });
      if (!('record' in target)) return target;
      const active = target.record;
      if (!active) {
        return fail(404, 'portfolio_not_found', 'Todavía no tienes una cartera activa en el sandbox.');
      }

      const initialOps = await deps.store.listOperations(userId, active.portfolio.id);
      const accrued = await accrueOnOpen({
        userId,
        portfolio: active.portfolio,
        operations: initialOps,
        now: nowIso,
        store: deps.store,
        quotes: deps.quotes,
        events: deps.events,
      });

      const historyProvider: SandboxDailyHistoryProvider =
        deps.history ??
        (deps.events
          ? {
              async getDailyCloses(ticker, window) {
                const res = await deps.events!.getCorporateEvents(ticker, window);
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
            }
          : createYahooDailyHistoryProvider());

      const comparison = await buildSandboxPortfolioComparison({
        portfolio: active.portfolio,
        operations: accrued.operations,
        nowIso,
        historyProvider,
        quotesProvider: deps.quotes,
      });

      return {
        status: 200,
        body: {
          ok: true,
          points: comparison.points,
          summary: comparison.summary,
        },
      };
    }

    // ─── Acciones de orden manual: buy y sell ────────────────────────────────────
    const target = await resolveTargetSandboxPortfolio({
      userId,
      query: req.query,
      payload,
      store: deps.store,
    });
    if (!('record' in target)) return target;

    const validatedOrder = action === 'buy' ? validateBuyInput(payload) : validateSellInput(payload);
    if (!('value' in validatedOrder)) return validatedOrder;

    const active = target.record;
    if (!active) {
      return fail(404, 'portfolio_not_found', 'Todavía no tienes una cartera activa en el sandbox.');
    }
    if (active.portfolio.status !== 'active') {
      return fail(409, 'portfolio_not_active', 'La cartera está cerrada y no admite operaciones.');
    }

    const rawExistingOps = await deps.store.listOperations(userId, active.portfolio.id);
    // Pone al día aportaciones, dividendos y custodia vencidos antes de ejecutar la orden (SBX-11).
    const accruedBeforeOrder = await accrueOnOpen({
      userId,
      portfolio: active.portfolio,
      operations: rawExistingOps,
      now: nowIso,
      store: deps.store,
      quotes: deps.quotes,
      events: deps.events,
    });
    const existingOps = accruedBeforeOrder.operations;
    const { ticker, idempotencyKey } = validatedOrder.value;
    const orderRequest: ManualOrderRequest = { side: action, ...validatedOrder.value };
    const { brokerId } = active.portfolio;

    // 1. Si la clave de idempotencia ya figura en el libro con la misma orden, la devolvemos sin volver a
    // operar. Con otra cantidad no es un reintento: se rechaza en vez de dar por buena la anterior.
    const priorOp = existingOps.find((op) => op.idempotencyKey === idempotencyKey);
    if (priorOp) {
      if (!isSameManualOrder(priorOp, orderRequest, { brokerId, operations: existingOps })) {
        return fail(409, 'duplicate', 'La clave de idempotencia ya se utilizó en una operación diferente.');
      }
      const snap = await buildPortfolioSnapshot({
        portfolio: active.portfolio,
        operations: existingOps,
        accrual: accruedBeforeOrder.accrual,
        quotesProvider: deps.quotes,
        nowIso,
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

    // 2. Precio fijado EXCLUSIVAMENTE en el servidor desde Yahoo Finance en EUR (se ignora cualquier precio cliente).
    const quoteRes = await deps.quotes.getQuote(ticker, nowIso);
    if (!quoteRes.ok) {
      return fail(quoteRes.status, quoteRes.code, quoteRes.reason);
    }
    const marketQuote = quoteRes.quote;

    // 3. Derivar estado actual y calcular participaciones, importe y comisión del bróker.
    const derived = deriveLedgerState(existingOps, { isKnownTicker: isSandboxTicker });
    if (!derived.ok) {
      return fail(500, 'corrupted_ledger', `El libro de operaciones es inconsistente: ${derived.reason}`);
    }

    const orderQuote =
      action === 'buy'
        ? quoteBrokerBuy(
            derived.state,
            {
              brokerId: active.portfolio.brokerId,
              ticker,
              price: marketQuote.price,
              shares: (validatedOrder.value as ValidatedBuyInput).shares,
              budget: (validatedOrder.value as ValidatedBuyInput).budget,
            },
            { isKnownTicker: isSandboxTicker },
          )
        : quoteBrokerSell(derived.state, {
            brokerId: active.portfolio.brokerId,
            ticker,
            price: marketQuote.price,
            shares: (validatedOrder.value as ValidatedSellInput).shares,
          });

    if (!orderQuote.ok) {
      return fail(statusForBusinessRejection(orderQuote.code), orderQuote.code, orderQuote.reason);
    }

    const candidateOp: BuyOperation | SellOperation = {
      id: 'pending',
      portfolioId: active.portfolio.id,
      executedAt: nowIso,
      idempotencyKey,
      type: action,
      ticker: orderQuote.quote.ticker,
      shares: orderQuote.quote.shares,
      price: orderQuote.quote.price,
      amount: orderQuote.quote.amount,
      fee: orderQuote.quote.fee,
    };

    // 4. Validación completa contra el motor del libro (`appendOperation`, contrato SBX-03).
    const checkAppend = appendOperation(existingOps, candidateOp, { isKnownTicker: isSandboxTicker });
    if (!checkAppend.ok) {
      return fail(statusForBusinessRejection(checkAppend.code), checkAppend.code, checkAppend.reason);
    }

    // 5. Persistencia atómica con bloqueo `FOR UPDATE` en Supabase (`sandbox_append_operations`).
    const appendRes = await deps.store.appendOperations({
      userId,
      portfolioId: active.portfolio.id,
      operations: [candidateOp],
    });

    if (!appendRes.ok) {
      return fail(
        statusForBusinessRejection(appendRes.code),
        (appendRes.code as SandboxErrorCode) || 'invalid_operation',
        appendRes.reason,
      );
    }

    const updatedOps = await deps.store.listOperations(userId, active.portfolio.id);
    const persistedOp = updatedOps.find(
      (op): op is BuyOperation | SellOperation =>
        op.idempotencyKey === idempotencyKey && (op.type === 'buy' || op.type === 'sell'),
    );

    if (!persistedOp) {
      return fail(500, 'internal_error', 'No se pudo recuperar la operación recién registrada.');
    }

    const isRaceDuplicate = appendRes.duplicates.includes(idempotencyKey) && appendRes.inserted.length === 0;
    if (
      isRaceDuplicate &&
      !isSameManualOrder(persistedOp, orderRequest, { brokerId, operations: updatedOps })
    ) {
      return fail(409, 'duplicate', 'La clave de idempotencia ya se utilizó en una operación diferente.');
    }

    const knownQuotes = new Map<string, SandboxMarketQuote>([[marketQuote.ticker, marketQuote]]);
    const snap = await buildPortfolioSnapshot({
      portfolio: active.portfolio,
      operations: updatedOps,
      accrual: accruedBeforeOrder.accrual,
      quotesProvider: deps.quotes,
      nowIso,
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
  } catch (err) {
    console.error('[API /api/sandbox] Error inesperado:', err);
    return fail(
      500,
      'internal_error',
      'Error interno en el servidor del simulador.',
    );
  }
}
