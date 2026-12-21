// Plan automático de referencia (cartera sombra en VWCE) del simulador con dinero ficticio (SBX-07).
//
// Funciones PURAS (sin React, sin red, sin reloj del sistema) que construyen y valoran la cartera
// sombra contra la que se compara al usuario en el sandbox (SBX-11, SBX-16) y en la campaña (SBX-20).
//
// REGLAS DEL PLAN AUTOMÁTICO:
//  - Instrumento: `VWCE` (Vanguard FTSE All-World UCITS ETF Accumulating, de `SANDBOX_CATALOG`).
//  - Mismos ingresos y mismas fechas: replica exactamente los `deposit` de la cartera del usuario
//    (capital inicial y aportaciones mensuales vencidas), garantizando `totalDeposited` idéntico.
//  - Mismo bróker: aplica `calculateOrderFee(brokerId, 'buy', amount)` de SBX-04 en cada compra y
//    `calculateCustodyForQuarter` + `limitCustodyToCash` al cierre de cada trimestre natural vencido.
//    Decisión explícita sobre Trade Republic (`traderepublic`): por defecto paga la misma comisión de
//    orden del simulador (`1 €`, vía `calculateOrderFee`), ya que el usuario en el simulador solo
//    dispone de órdenes individuales y así quien replique pasivamente compras en `VWCE` en cada
//    ingreso empata a `0,00 €` con el plan de referencia (requisito clave para la 3.ª estrella de
//    SBX-20). Se expone `tradeRepublicSavingsPlanFree` por si un llamador desea modelar `0 €`.
//  - Efectivo sobrante y validez del libro: usa `quoteBuy` de `ledger.ts` invirtiendo el máximo
//    posible (hasta 4 decimales de participación) sin dejar nunca el efectivo en negativo. Los
//    céntimos sobrantes —o el ingreso entero si no cubre la comisión o falta precio— quedan en
//    efectivo para sumarse automáticamente a la siguiente compra. El resultado es un
//    `LedgerOperation[]` 100 % válido para `deriveLedgerState`.
import { getSandboxEtf, isSandboxTicker } from '../../data/sandboxCatalog.js';
import type { SandboxCatalogEtf } from '../../data/sandboxCatalog.js';
import type {
  BuyOperation,
  CustodyOperation,
  DepositOperation,
  EUR,
  IsoDateTime,
  LedgerOperation,
  LedgerState,
} from '../../types/sandbox.js';
import {
  calculateCustodyForQuarter,
  calculateOrderFee,
  calendarQuarter,
  calendarQuarterOf,
  getBrokerRule,
  limitCustodyToCash,
} from './fees.js';
import type { CalendarQuarter, OrderFeeOptions } from './fees.js';
import {
  applyOperation,
  createEmptyState,
  deriveLedgerState,
  quoteBuy,
  roundEur,
  roundShares,
  valuePositions,
} from './ledger.js';
import type { ApplyOptions, QuoteResult } from './ledger.js';
import type { ValuationPoint } from './metrics.js';

/** Ticker del ETF mundial del plan automático de referencia. */
export const BENCHMARK_TICKER = 'VWCE';

/** Id por defecto de la cartera sombra. */
export const BENCHMARK_PORTFOLIO_ID = 'benchmark:vwce';

const catalogVwce = getSandboxEtf(BENCHMARK_TICKER);
if (!catalogVwce) {
  throw new Error('benchmark: VWCE debe existir en SANDBOX_CATALOG.');
}

/** Ficha verificada en `SANDBOX_CATALOG` del ETF de referencia (`VWCE`). */
export const BENCHMARK_ETF: SandboxCatalogEtf = catalogVwce;

export interface BenchmarkFeeOptions extends OrderFeeOptions {
  /**
   * Por defecto `false`: usa `calculateOrderFee(brokerId, 'buy', amount)` de SBX-04 (1 € en
   * `traderepublic`), idéntico a las órdenes del usuario en el simulador. Si es `true`, aplica 0 €
   * en `traderepublic` (plan de ahorro programado de `BROKER_CONFIGS`).
   */
  tradeRepublicSavingsPlanFree?: boolean;
}

export interface BenchmarkDepositInput {
  amount: EUR;
  executedAt: IsoDateTime;
  /** Clave de origen; si se omite, se genera por índice determinista. */
  idempotencyKey?: string;
}

export interface BenchmarkPricePoint {
  date: IsoDateTime;
  price: EUR;
}

/** Devuelve el precio en EUR del ETF de referencia en `at`, o `null`/`undefined` si no hay dato. */
export type BenchmarkPriceResolver = (at: IsoDateTime) => EUR | null | undefined;

export interface PriceResolverOptions {
  /**
   * Si `at` es anterior al primer punto de la serie, usa ese primer precio como respaldo.
   * Por defecto `false` (solo usa cierres con `point.date <= at`).
   */
  fallbackToEarliest?: boolean;
}

export type SkippedBenchmarkBuyReason = 'missing_price' | 'insufficient_cash';

export interface SkippedBenchmarkBuy {
  executedAt: IsoDateTime;
  availableCash: EUR;
  reason: SkippedBenchmarkBuyReason;
  /** Motivo en español. */
  message: string;
}

export interface BuildBenchmarkInput {
  brokerId: string;
  /** Ingresos a replicar (capital inicial y aportaciones mensuales). */
  deposits: readonly BenchmarkDepositInput[];
  /** Función que proporciona el precio de `VWCE` en cada fecha de compra o cierre trimestral. */
  resolvePrice: BenchmarkPriceResolver;
  /**
   * Fecha de corte inclusiva (ISO 8601). Filtra ingresos posteriores y devenga la custodia de los
   * trimestres naturales cerrados hasta `asOf`. Si se omite, usa la fecha del último ingreso.
   */
  asOf?: IsoDateTime;
  /** Id asignado a las operaciones de la cartera sombra (`benchmark:vwce` por defecto). */
  portfolioId?: string;
  /** Ticker a comprar (`VWCE` por defecto). */
  ticker?: string;
  /** Si es `true` (por defecto), valida que `ticker` pertenezca a `SANDBOX_CATALOG`. */
  validateCatalog?: boolean;
  /** Si es `true` (por defecto), cobra custodia al cierre de cada trimestre natural vencido. */
  includeCustody?: boolean;
  /** Opciones de comisión de compra. */
  feeOptions?: BenchmarkFeeOptions;
}

export interface BuildBenchmarkFromOperationsInput extends Omit<BuildBenchmarkInput, 'deposits'> {
  /** Libro de operaciones de la cartera del usuario del que se extraen todos los `deposit`. */
  userOperations: readonly LedgerOperation[];
}

export interface BenchmarkResult {
  ticker: string;
  brokerId: string;
  /** Libro completo y válido de la cartera sombra (`deposit`, `buy` y, si aplica, `custody`). */
  operations: LedgerOperation[];
  /** Estado final derivado de `operations`. */
  state: LedgerState;
  /** Compras omitidas (p. ej. ingreso menor que la comisión fija o falta de precio en esa fecha). */
  skippedBuys: SkippedBenchmarkBuy[];
  /** Custodia pendiente de cobro por falta de efectivo al cierre del último trimestre. */
  deferredCustody: EUR;
}

/** Instantánea de valoración compatible con `ValuationPoint` (`src/engine/sandbox/metrics.ts`). */
export interface LedgerValuationSnapshot extends ValuationPoint {
  cash: EUR;
  positionsValue: EUR;
  totalDeposited: EUR;
  missingPrices: string[];
}

export interface PriceTimelineEntry {
  date: IsoDateTime;
  prices: Readonly<Record<string, number | undefined>>;
}

export interface ValuationSeriesResult {
  points: LedgerValuationSnapshot[];
  hasMissingPrices: boolean;
}

// ─── Utilidades de fechas y precios ──────────────────────────────────────────

function parseIsoMs(value: IsoDateTime, label: string): number {
  if (typeof value !== 'string') {
    throw new Error(`benchmark: ${label} no es una fecha válida.`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new Error(`benchmark: ${label} no es una fecha ISO válida (${value}).`);
  }
  return ms;
}

function nextQuarter(q: CalendarQuarter): CalendarQuarter {
  return q.quarter === 4
    ? calendarQuarter(q.year + 1, 1)
    : calendarQuarter(q.year, (q.quarter + 1) as 2 | 3 | 4);
}

/**
 * Construye un `BenchmarkPriceResolver` sobre una serie de cierres `{ date, price }`.
 * Para cualquier instante `at`, devuelve el último cierre válido con `date <= at` ("con mercado
 * cerrado, último cierre"). Si hay varios puntos con la misma fecha, manda el último recibido.
 */
export function createPriceResolver(
  points: readonly BenchmarkPricePoint[],
  options: PriceResolverOptions = {},
): BenchmarkPriceResolver {
  const byTime = new Map<number, EUR>();
  for (const point of points) {
    const ms = parseIsoMs(point.date, 'point.date');
    if (typeof point.price === 'number' && Number.isFinite(point.price) && point.price > 0) {
      const clean = roundShares(point.price);
      if (clean > 0) byTime.set(ms, clean);
    }
  }
  const sorted = [...byTime.entries()].sort((a, b) => a[0] - b[0]);

  return (at: IsoDateTime): EUR | undefined => {
    if (sorted.length === 0) return undefined;
    const targetMs = parseIsoMs(at, 'at');
    if (targetMs < sorted[0][0]) {
      return options.fallbackToEarliest ? sorted[0][1] : undefined;
    }
    let lo = 0;
    let hi = sorted.length - 1;
    let bestIndex = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (sorted[mid][0] <= targetMs) {
        bestIndex = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return sorted[bestIndex][1];
  };
}

/** Extrae en orden cronológico (estable) todas las operaciones `deposit` de un libro. */
export function extractDeposits(operations: readonly LedgerOperation[]): DepositOperation[] {
  return operations
    .filter((op): op is DepositOperation => op.type === 'deposit')
    .map((op, index) => ({ op, index, ms: parseIsoMs(op.executedAt, 'deposit.executedAt') }))
    .sort((a, b) => (a.ms !== b.ms ? a.ms - b.ms : a.index - b.index))
    .map((entry) => entry.op);
}

// ─── Comisiones y presupuesto de compra del benchmark ────────────────────────

/**
 * Comisión de compra del plan automático para un importe bruto `amount`.
 * Delega en `calculateOrderFee` de SBX-04 salvo que se pida explícitamente
 * `tradeRepublicSavingsPlanFree: true` para `traderepublic`.
 */
export function calculateBenchmarkOrderFee(
  brokerId: string,
  amount: EUR,
  options: BenchmarkFeeOptions = {},
): EUR {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('benchmark: el importe de la orden debe ser mayor que 0.');
  }
  getBrokerRule(brokerId);
  if (brokerId === 'traderepublic' && options.tradeRepublicSavingsPlanFree === true) {
    return 0;
  }
  return calculateOrderFee(brokerId, 'buy', amount, options);
}

export interface QuoteBenchmarkBuyInput {
  brokerId: string;
  price: EUR;
  ticker?: string;
  validateCatalog?: boolean;
  feeOptions?: BenchmarkFeeOptions;
}

/**
 * Calcula con `quoteBuy` la máxima compra posible en `ticker` (`VWCE` por defecto) usando todo el
 * efectivo disponible en `state.cash`, garantizando que `quote.fee` coincida al céntimo con
 * `calculateBenchmarkOrderFee(brokerId, quote.amount, feeOptions)` y `amount + fee <= state.cash`.
 */
export function quoteBenchmarkBuy(state: LedgerState, input: QuoteBenchmarkBuyInput): QuoteResult {
  const ticker = input.ticker ?? BENCHMARK_TICKER;
  const applyOpts: ApplyOptions =
    input.validateCatalog === false ? {} : { isKnownTicker: isSandboxTicker };

  // Valida siempre el bróker aunque no haya efectivo.
  getBrokerRule(input.brokerId);

  if (typeof input.price !== 'number' || !Number.isFinite(input.price) || input.price <= 0) {
    return { ok: false, code: 'invalid_amount', reason: 'El precio del ETF de referencia no es válido.' };
  }
  const cleanPrice = roundShares(input.price);
  if (cleanPrice <= 0) {
    return { ok: false, code: 'invalid_amount', reason: 'El precio redondeado a 4 decimales debe ser mayor que cero.' };
  }
  if (state.cash <= 0) {
    return { ok: false, code: 'insufficient_cash', reason: 'No hay efectivo disponible para invertir.' };
  }

  const upperFee = calculateBenchmarkOrderFee(input.brokerId, state.cash, input.feeOptions);
  const first = quoteBuy(
    state,
    { ticker, price: cleanPrice, fee: upperFee, budget: state.cash },
    applyOpts,
  );
  if (!first.ok) return first;

  const exactFeeForFirst = calculateBenchmarkOrderFee(
    input.brokerId,
    first.quote.amount,
    input.feeOptions,
  );
  if (exactFeeForFirst === first.quote.fee) {
    return first;
  }

  // Si la comisión proporcional sobre el importe real bajó algún céntimo respecto a la estimada
  // sobre todo el efectivo, probamos si cabe alguna diezmilésima adicional con esa comisión menor.
  const refined = quoteBuy(
    state,
    { ticker, price: cleanPrice, fee: exactFeeForFirst, budget: state.cash },
    applyOpts,
  );
  if (
    refined.ok &&
    calculateBenchmarkOrderFee(input.brokerId, refined.quote.amount, input.feeOptions) ===
      exactFeeForFirst
  ) {
    return refined;
  }

  // Respaldo exacto: mismas participaciones de `first` con su comisión exacta.
  return quoteBuy(
    state,
    { ticker, price: cleanPrice, fee: exactFeeForFirst, shares: first.quote.shares },
    applyOpts,
  );
}

// ─── Construcción de la cartera sombra ───────────────────────────────────────

/**
 * Construye el libro completo (`LedgerOperation[]`) y el estado derivado (`LedgerState`) del plan
 * automático de referencia en `VWCE` a partir de una lista de ingresos y precios.
 */
export function buildBenchmark(input: BuildBenchmarkInput): BenchmarkResult {
  const {
    brokerId,
    deposits,
    resolvePrice,
    asOf,
    portfolioId = BENCHMARK_PORTFOLIO_ID,
    ticker = BENCHMARK_TICKER,
    validateCatalog = true,
    includeCustody = true,
    feeOptions,
  } = input;

  getBrokerRule(brokerId);
  const applyOpts: ApplyOptions = validateCatalog ? { isKnownTicker: isSandboxTicker } : {};
  if (validateCatalog && !isSandboxTicker(ticker)) {
    throw new Error(`benchmark: el ticker ${ticker} no pertenece a SANDBOX_CATALOG.`);
  }

  const normalizedDeposits = deposits
    .map((d, index) => {
      if (typeof d.amount !== 'number' || !Number.isFinite(d.amount) || d.amount <= 0) {
        throw new Error(`benchmark: importe de ingreso no válido (${String(d.amount)}).`);
      }
      const ms = parseIsoMs(d.executedAt, 'deposit.executedAt');
      const sourceKey =
        typeof d.idempotencyKey === 'string' && d.idempotencyKey.trim() !== ''
          ? d.idempotencyKey.trim()
          : `idx-${index + 1}`;
      return {
        amount: roundEur(d.amount),
        rawAmount: d.amount,
        executedAt: new Date(ms).toISOString(),
        ms,
        index,
        sourceKey,
      };
    })
    .sort((a, b) => (a.ms !== b.ms ? a.ms - b.ms : a.index - b.index));

  const asOfMs = asOf !== undefined ? parseIsoMs(asOf, 'asOf') : undefined;
  const activeDeposits =
    asOfMs !== undefined
      ? normalizedDeposits.filter((d) => d.ms <= asOfMs)
      : normalizedDeposits;

  if (activeDeposits.length === 0) {
    return {
      ticker,
      brokerId,
      operations: [],
      state: createEmptyState(),
      skippedBuys: [],
      deferredCustody: 0,
    };
  }

  const effectiveEndMs =
    asOfMs !== undefined ? asOfMs : activeDeposits[activeDeposits.length - 1].ms;

  // Trimestres naturales cerrados entre el primer ingreso y `effectiveEndMs`.
  const closedQuarters: { quarter: CalendarQuarter; endMs: number }[] = [];
  if (includeCustody) {
    let q = calendarQuarterOf(activeDeposits[0].executedAt);
    while (Date.parse(q.end) <= effectiveEndMs) {
      closedQuarters.push({ quarter: q, endMs: Date.parse(q.end) });
      q = nextQuarter(q);
    }
  }

  const operations: LedgerOperation[] = [];
  const skippedBuys: SkippedBenchmarkBuy[] = [];
  const usedKeys = new Set<string>();
  let state = createEmptyState();
  let deferredCustody: EUR = 0;

  const uniqueKey = (base: string): string => {
    if (!usedKeys.has(base)) {
      usedKeys.add(base);
      return base;
    }
    let suffix = 2;
    while (usedKeys.has(`${base}#${suffix}`)) suffix++;
    const candidate = `${base}#${suffix}`;
    usedKeys.add(candidate);
    return candidate;
  };

  const pushOp = (op: LedgerOperation): void => {
    const applied = applyOperation(state, op, applyOpts);
    if (!applied.ok) {
      throw new Error(`benchmark: operación interna inválida (${op.idempotencyKey}): ${applied.reason}`);
    }
    operations.push(op);
    state = applied.state;
  };

  const processQuarterClose = (q: CalendarQuarter): void => {
    const rawPrice = resolvePrice(q.end);
    const prices: Record<string, number | undefined> =
      typeof rawPrice === 'number' && Number.isFinite(rawPrice) && rawPrice > 0
        ? { [ticker]: roundShares(rawPrice) }
        : {};
    const { totalValue } = valuePositions(state, prices);
    const quarterCustody = calculateCustodyForQuarter({
      brokerId,
      quarter: q,
      operations,
      portfolioValue: totalValue,
      etfCount: state.positions.length,
    });
    const totalDue = roundEur(quarterCustody + deferredCustody);
    if (totalDue <= 0) return;

    const { charge, deferred } = limitCustodyToCash(totalDue, state.cash);
    deferredCustody = deferred;
    if (charge <= 0) return;

    const key = uniqueKey(`benchmark:custody:${q.year}-Q${q.quarter}`);
    const custodyOp: CustodyOperation = {
      id: key,
      portfolioId,
      executedAt: q.end,
      idempotencyKey: key,
      type: 'custody',
      amount: charge,
    };
    pushOp(custodyOp);
  };

  const processDeposit = (d: (typeof activeDeposits)[number]): void => {
    if (Math.abs(d.rawAmount - d.amount) > 1e-6) {
      throw new Error(
        `benchmark: el ingreso (${d.rawAmount}) debe tener como máximo 2 decimales.`,
      );
    }
    const depositKey = uniqueKey(`benchmark:deposit:${d.sourceKey}`);
    const depositOp: DepositOperation = {
      id: depositKey,
      portfolioId,
      executedAt: d.executedAt,
      idempotencyKey: depositKey,
      type: 'deposit',
      amount: d.amount,
    };
    pushOp(depositOp);

    const rawPrice = resolvePrice(d.executedAt);
    if (typeof rawPrice !== 'number' || !Number.isFinite(rawPrice) || roundShares(rawPrice) <= 0) {
      skippedBuys.push({
        executedAt: d.executedAt,
        availableCash: state.cash,
        reason: 'missing_price',
        message: `Sin precio disponible de ${ticker} en ${d.executedAt}; el efectivo queda reservado para la siguiente compra.`,
      });
      return;
    }

    const quoted = quoteBenchmarkBuy(state, {
      brokerId,
      price: rawPrice,
      ticker,
      validateCatalog,
      feeOptions,
    });

    if (!quoted.ok) {
      skippedBuys.push({
        executedAt: d.executedAt,
        availableCash: state.cash,
        reason: 'insufficient_cash',
        message: quoted.reason,
      });
      return;
    }

    const buyKey = uniqueKey(`benchmark:buy:${d.sourceKey}`);
    const buyOp: BuyOperation = {
      id: buyKey,
      portfolioId,
      executedAt: d.executedAt,
      idempotencyKey: buyKey,
      type: 'buy',
      ticker: quoted.quote.ticker,
      shares: quoted.quote.shares,
      price: quoted.quote.price,
      amount: quoted.quote.amount,
      fee: quoted.quote.fee,
    };
    pushOp(buyOp);
  };

  let dIdx = 0;
  let qIdx = 0;
  while (dIdx < activeDeposits.length || qIdx < closedQuarters.length) {
    const nextD = dIdx < activeDeposits.length ? activeDeposits[dIdx] : null;
    const nextQ = qIdx < closedQuarters.length ? closedQuarters[qIdx] : null;

    // Si un trimestre cierra en el mismo instante que entra un ingreso del trimestre siguiente,
    // primero se liquida la custodia del trimestre que acaba de cerrar.
    if (nextQ && (!nextD || nextQ.endMs <= nextD.ms)) {
      processQuarterClose(nextQ.quarter);
      qIdx++;
    } else if (nextD) {
      processDeposit(nextD);
      dIdx++;
    }
  }

  return {
    ticker,
    brokerId,
    operations,
    state,
    skippedBuys,
    deferredCustody,
  };
}

/**
 * Construye la cartera sombra directamente a partir del libro de operaciones del usuario,
 * replicando todos sus ingresos (`deposit`) en las mismas fechas e importes.
 */
export function buildBenchmarkFromOperations(
  input: BuildBenchmarkFromOperationsInput,
): BenchmarkResult {
  const { userOperations, ...rest } = input;
  const deposits = extractDeposits(userOperations).map((op) => ({
    amount: op.amount,
    executedAt: op.executedAt,
    idempotencyKey: op.idempotencyKey,
  }));
  return buildBenchmark({ ...rest, deposits });
}

// ─── Valoración puntual y series temporales (SBX-11, SBX-16, SBX-20) ─────────

/**
 * Valora cualquier libro de operaciones (usuario o benchmark) en `date`, aplicando únicamente las
 * operaciones con `executedAt <= date`.
 */
export function valueLedgerAt(
  operations: readonly LedgerOperation[],
  date: IsoDateTime,
  prices: Readonly<Record<string, number | undefined>>,
): LedgerValuationSnapshot {
  const targetMs = parseIsoMs(date, 'date');
  const eligible = operations.filter((op) => parseIsoMs(op.executedAt, 'op.executedAt') <= targetMs);
  const derived = deriveLedgerState(eligible);
  if (!derived.ok) {
    throw new Error(`benchmark: libro inválido al valorar en ${date}: ${derived.reason}`);
  }
  const { positionsValue, totalValue, missingPrices } = valuePositions(derived.state, prices);
  return {
    date,
    value: totalValue,
    cash: derived.state.cash,
    positionsValue,
    totalDeposited: derived.state.totalDeposited,
    missingPrices,
  };
}

/**
 * Construye la serie de valoraciones de un libro sobre una línea temporal de precios.
 * Los puntos devueltos incluyen `value` (compatible directamente con `ValuationPoint` de
 * `computePortfolioMetrics` en SBX-08) y `totalDeposited` (línea de capital aportado en SBX-16).
 */
export function buildValuationSeries(
  operations: readonly LedgerOperation[],
  timeline: readonly PriceTimelineEntry[],
): ValuationSeriesResult {
  if (timeline.length === 0) {
    return { points: [], hasMissingPrices: false };
  }

  // Valida el libro completo de entrada y comprueba si ya viene en orden cronológico.
  const fullCheck = deriveLedgerState(operations);
  if (!fullCheck.ok) {
    throw new Error(`benchmark: libro inválido (${fullCheck.operationId}): ${fullCheck.reason}`);
  }

  const opTimes = operations.map((op) => parseIsoMs(op.executedAt, 'op.executedAt'));
  let isChronological = true;
  for (let i = 1; i < opTimes.length; i++) {
    if (opTimes[i] < opTimes[i - 1]) {
      isChronological = false;
      break;
    }
  }

  // Deduplica fechas conservando la última entrada recibida y ordena cronológicamente.
  const byTime = new Map<number, PriceTimelineEntry>();
  for (const entry of timeline) {
    byTime.set(parseIsoMs(entry.date, 'timeline.date'), entry);
  }
  const sortedEntries = [...byTime.entries()].sort((a, b) => a[0] - b[0]);

  const points: LedgerValuationSnapshot[] = [];
  let hasMissingPrices = false;

  if (isChronological) {
    let state = createEmptyState();
    let opIdx = 0;
    for (const [entryMs, entry] of sortedEntries) {
      while (opIdx < operations.length && opTimes[opIdx] <= entryMs) {
        const applied = applyOperation(state, operations[opIdx]);
        if (!applied.ok) {
          throw new Error(`benchmark: libro inválido en ${operations[opIdx].id}: ${applied.reason}`);
        }
        state = applied.state;
        opIdx++;
      }
      const { positionsValue, totalValue, missingPrices } = valuePositions(state, entry.prices);
      if (missingPrices.length > 0) hasMissingPrices = true;
      points.push({
        date: entry.date,
        value: totalValue,
        cash: state.cash,
        positionsValue,
        totalDeposited: state.totalDeposited,
        missingPrices,
      });
    }
  } else {
    for (const [, entry] of sortedEntries) {
      const snap = valueLedgerAt(operations, entry.date, entry.prices);
      if (snap.missingPrices.length > 0) hasMissingPrices = true;
      points.push(snap);
    }
  }

  return { points, hasMissingPrices };
}

/**
 * Atajo para construir la serie de valoraciones del plan automático a partir de la serie de precios
 * de su ETF de referencia (`VWCE`).
 */
export function valueBenchmarkSeries(
  benchmark: Pick<BenchmarkResult, 'operations' | 'ticker'>,
  prices: readonly BenchmarkPricePoint[],
): ValuationSeriesResult {
  const timeline: PriceTimelineEntry[] = prices.map((p) => ({
    date: p.date,
    prices: { [benchmark.ticker]: p.price },
  }));
  return buildValuationSeries(benchmark.operations, timeline);
}
