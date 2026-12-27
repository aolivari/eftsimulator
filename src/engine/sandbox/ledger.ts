// Motor del libro de operaciones del simulador con dinero ficticio (SBX-03).
//
// Funciones PURAS (sin React, sin red, sin fechas del sistema) que validan y aplican operaciones
// (`LedgerOperation`) y derivan el estado de una cartera (`LedgerState`). La única fuente de verdad
// son las operaciones; el estado se recalcula siempre desde ellas.
//
// Aritmética exacta: dentro del motor el efectivo se lleva en CÉNTIMOS enteros y las participaciones
// en DIEZMILÉSIMAS enteras (4 decimales). Solo al exponer el estado se convierten a euros y
// participaciones. Así una secuencia de compra y venta al mismo precio no crea ni destruye dinero
// por errores de coma flotante.
//
// Reglas que hace cumplir:
//  - No se gasta más efectivo del que hay (comisión incluida) ni se venden más participaciones de las
//    que se tienen.
//  - Importes, precios y participaciones negativos, cero o no finitos se rechazan con un motivo en
//    español. La comisión puede ser 0, pero no negativa ni no finita.
//  - Los importes deben venir ya al céntimo y las participaciones a 4 decimales: el motor no redondea
//    en silencio datos que van a quedar guardados. Para construir órdenes válidas, usa `quoteBuy`
//    y `quoteSell`.
//  - La venta consume lotes FIFO (los más antiguos primero) y la comisión de compra de cada lote se
//    reparte en proporción a las participaciones que quedan.
//  - Cobra un dividendo quien tenía participaciones antes de su fecha ex, aunque ya las haya vendido: el
//    proveedor puede publicarlo después de la venta (`sharesHeldBefore`).
import { EUR_DECIMALS, SHARES_DECIMALS } from '../../types/sandbox.js';
import type {
  ApplyOperationResult,
  BuyOperation,
  DividendOperation,
  EUR,
  FifoLot,
  IsoDateTime,
  LedgerOperation,
  LedgerRejectionCode,
  LedgerState,
  Position,
  SellOperation,
  Shares,
} from '../../types/sandbox.js';

// ─── Escalas y redondeo ──────────────────────────────────────────────────────

const EUR_SCALE = 10 ** EUR_DECIMALS; // céntimos por euro
const SHARES_SCALE = 10 ** SHARES_DECIMALS; // diezmilésimas por participación
/** Tolerancia para aceptar un número "ya redondeado" pese al ruido de coma flotante (p. ej. 0.1 + 0.2). */
const SCALE_TOLERANCE = 1e-6;
/** Techo seguro en EUR compatible con `numeric(14, 2)` y con enteros exactos en céntimos (`<< MAX_SAFE_INTEGER`). */
export const MAX_LEDGER_EUR: EUR = 999_999_999_999.99;
/** Techo seguro de participaciones compatible con `numeric(18, 4)` y diezmilésimas enteras (`<< MAX_SAFE_INTEGER`). */
export const MAX_LEDGER_SHARES: Shares = 9_999_999_999.9999;
/** Techo seguro de precio unitario en EUR compatible con `numeric(18, 4)`. */
export const MAX_LEDGER_PRICE: EUR = 999_999_999.9999;

/** Redondea a `decimals` decimales, simétrico respecto al cero (half away from zero). */
function roundTo(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  const scaled = Math.abs(value) * scale;
  // El épsilon relativo corrige casos como 1.005 * 100 = 100.49999999999999.
  const rounded = Math.round(scaled * (1 + Number.EPSILON)) / scale;
  return value < 0 ? -rounded : rounded;
}

/** Redondea un importe al céntimo. */
export function roundEur(value: number): EUR {
  return roundTo(value, EUR_DECIMALS);
}

/** Redondea participaciones a 4 decimales. */
export function roundShares(value: number): Shares {
  return roundTo(value, SHARES_DECIMALS);
}

/** Pasa a entero escalado si el número ya tiene como mucho los decimales permitidos; si no, `null`. */
function toScaledInt(value: number, scale: number): number | null {
  const scaled = value * scale;
  const rounded = Math.round(scaled);
  return Math.abs(scaled - rounded) <= SCALE_TOLERANCE * Math.max(1, Math.abs(scaled)) ? rounded : null;
}

const toCents = (value: number): number => Math.round(value * EUR_SCALE);
const fromCents = (cents: number): EUR => cents / EUR_SCALE;
const toUnits = (shares: number): number => Math.round(shares * SHARES_SCALE);
const fromUnits = (units: number): Shares => units / SHARES_SCALE;

/** Importe bruto de una orden en céntimos: participaciones × precio, redondeado al céntimo. */
function grossCents(units: number, price: number): number {
  return toCents(roundEur((units / SHARES_SCALE) * price));
}

/** Importe bruto de una orden en euros: participaciones × precio, redondeado al céntimo. */
export function orderAmount(shares: Shares, price: EUR): EUR {
  return roundEur(shares * price);
}

// ─── Formato de los motivos de rechazo ───────────────────────────────────────

const EUR_FORMAT = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const SHARES_FORMAT = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 0,
  maximumFractionDigits: SHARES_DECIMALS,
});
const fmtEur = (value: number): string => `${EUR_FORMAT.format(value)} €`;
const fmtShares = (value: number): string => SHARES_FORMAT.format(value);

type Rejection = Extract<ApplyOperationResult, { ok: false }>;

function reject(code: LedgerRejectionCode, reason: string): Rejection {
  return { ok: false, code, reason };
}

// ─── Estado interno (enteros) ────────────────────────────────────────────────

interface InternalLot {
  operationId: string;
  ticker: string;
  acquiredAt: string;
  units: number; // diezmilésimas de participación que quedan
  price: number; // precio de compra por participación
  feeCents: number; // comisión de compra que corresponde a las participaciones que quedan
}

interface InternalState {
  cashCents: number;
  /** Tickers en el orden en que se abrió cada posición. */
  lotsByTicker: Map<string, InternalLot[]>;
  depositedCents: number;
  feesCents: number;
  custodyCents: number;
  dividendsNetCents: number;
}

function toInternal(state: LedgerState): InternalState {
  const lotsByTicker = new Map<string, InternalLot[]>();
  for (const position of state.positions) {
    lotsByTicker.set(
      position.ticker,
      position.lots.map((lot) => ({
        operationId: lot.operationId,
        ticker: lot.ticker,
        acquiredAt: lot.acquiredAt,
        units: toUnits(lot.shares),
        price: lot.price,
        feeCents: toCents(lot.fee),
      })),
    );
  }
  return {
    cashCents: toCents(state.cash),
    lotsByTicker,
    depositedCents: toCents(state.totalDeposited),
    feesCents: toCents(state.totalFees),
    custodyCents: toCents(state.totalCustody),
    dividendsNetCents: toCents(state.totalDividendsNet),
  };
}

function lotToPublic(lot: InternalLot): FifoLot {
  return {
    operationId: lot.operationId,
    ticker: lot.ticker,
    acquiredAt: lot.acquiredAt,
    shares: fromUnits(lot.units),
    price: lot.price,
    fee: fromCents(lot.feeCents),
  };
}

function toPublic(internal: InternalState, previous?: LedgerState): LedgerState {
  const positions: Position[] = [];
  for (const [ticker, lots] of internal.lotsByTicker) {
    const units = lots.reduce((sum, lot) => sum + lot.units, 0);
    if (units <= 0) continue;
    const costCents = lots.reduce((sum, lot) => sum + grossCents(lot.units, lot.price) + lot.feeCents, 0);
    const shares = fromUnits(units);
    const cost = fromCents(costCents);
    const old = previous?.positions.find((p) => p.ticker === ticker);
    const position: Position = {
      ticker,
      shares,
      cost,
      averagePrice: roundTo(cost / shares, SHARES_DECIMALS),
      lots: lots.map(lotToPublic),
    };
    // Conserva los datos descriptivos que el llamador haya añadido a la posición.
    if (old?.assetClass) position.assetClass = old.assetClass;
    if (old?.dividendPolicy) position.dividendPolicy = old.dividendPolicy;
    positions.push(position);
  }
  return {
    cash: fromCents(internal.cashCents),
    positions,
    totalDeposited: fromCents(internal.depositedCents),
    totalFees: fromCents(internal.feesCents),
    totalCustody: fromCents(internal.custodyCents),
    totalDividendsNet: fromCents(internal.dividendsNetCents),
  };
}

function heldUnits(internal: InternalState, ticker: string): number {
  return (internal.lotsByTicker.get(ticker) ?? []).reduce((sum, lot) => sum + lot.units, 0);
}

// ─── Validación de números ───────────────────────────────────────────────────

type Checked<T> = { ok: true; value: T } | Rejection;

/** Importe en euros estrictamente positivo y al céntimo. Devuelve céntimos. */
function checkPositiveEur(value: unknown, label: string): Checked<number> {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return reject('invalid_amount', `${label} no es un número válido.`);
  }
  if (value <= 0) {
    return reject('invalid_amount', `${label} debe ser mayor que cero (recibido: ${fmtEur(value)}).`);
  }
  if (value > MAX_LEDGER_EUR) {
    return reject('invalid_amount', `${label} supera el límite máximo permitido.`);
  }
  const cents = toScaledInt(value, EUR_SCALE);
  if (cents === null || !Number.isSafeInteger(cents)) {
    return reject('invalid_amount', `${label} debe expresarse en euros con como mucho ${EUR_DECIMALS} decimales.`);
  }
  if (cents <= 0) {
    return reject('invalid_amount', `${label} debe ser de al menos un céntimo.`);
  }
  return { ok: true, value: cents };
}

/** Comisión: cero o positiva, al céntimo. Devuelve céntimos. */
function checkFee(value: unknown): Checked<number> {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return reject('invalid_amount', 'La comisión no es un número válido.');
  }
  if (value < 0) {
    return reject('invalid_amount', `La comisión no puede ser negativa (recibido: ${fmtEur(value)}).`);
  }
  if (value > MAX_LEDGER_EUR) {
    return reject('invalid_amount', 'La comisión supera el límite máximo permitido.');
  }
  const cents = toScaledInt(value, EUR_SCALE);
  if (cents === null || !Number.isSafeInteger(cents)) {
    return reject('invalid_amount', `La comisión debe expresarse en euros con como mucho ${EUR_DECIMALS} decimales.`);
  }
  return { ok: true, value: cents };
}

/** Precio por participación: positivo y finito. */
function checkPrice(value: unknown): Checked<number> {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return reject('invalid_amount', 'El precio no es un número válido.');
  }
  if (value <= 0) {
    return reject('invalid_amount', `El precio debe ser mayor que cero (recibido: ${value}).`);
  }
  if (value > MAX_LEDGER_PRICE) {
    return reject('invalid_amount', 'El precio supera el límite máximo permitido.');
  }
  return { ok: true, value };
}

/** Participaciones: positivas y con como mucho 4 decimales. Devuelve diezmilésimas. */
function checkShares(value: unknown): Checked<number> {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return reject('invalid_shares', 'El número de participaciones no es válido.');
  }
  if (value <= 0) {
    return reject('invalid_shares', `Las participaciones deben ser mayores que cero (recibido: ${fmtShares(value)}).`);
  }
  if (value > MAX_LEDGER_SHARES) {
    return reject('invalid_shares', 'El número de participaciones supera el límite máximo permitido.');
  }
  const units = toScaledInt(value, SHARES_SCALE);
  if (units === null || !Number.isSafeInteger(units)) {
    return reject('invalid_shares', `Las participaciones admiten como mucho ${SHARES_DECIMALS} decimales.`);
  }
  if (units <= 0) {
    return reject('invalid_shares', 'Las participaciones deben ser de al menos 0,0001.');
  }
  return { ok: true, value: units };
}

function checkTicker(value: unknown): Checked<string> {
  if (typeof value !== 'string' || value.trim() === '') {
    return reject('unknown_ticker', 'Falta el ETF de la operación.');
  }
  return { ok: true, value };
}

// ─── Opciones ────────────────────────────────────────────────────────────────

export interface ApplyOptions {
  /**
   * Comprueba si un ticker se puede comprar (p. ej. `isSandboxTicker` del catálogo cerrado).
   * Si no se indica, se acepta cualquier ticker no vacío.
   */
  isKnownTicker?: (ticker: string) => boolean;
  /**
   * Nombre con el que los motivos de rechazo citan un ticker (p. ej. `getCampaignTickerLabel`: los de
   * la máquina del tiempo son códigos internos). Si no se indica, se cita el propio ticker.
   */
  tickerLabel?: (ticker: string) => string;
}

function citeTicker(ticker: string, options: ApplyOptions): string {
  return options.tickerLabel ? options.tickerLabel(ticker) : ticker;
}

// ─── Aplicación de operaciones ───────────────────────────────────────────────

/** Estado de una cartera sin operaciones. */
export function createEmptyState(): LedgerState {
  return {
    cash: 0,
    positions: [],
    totalDeposited: 0,
    totalFees: 0,
    totalCustody: 0,
    totalDividendsNet: 0,
  };
}

/** Comprueba que una orden de compra o venta es coherente: importe = participaciones × precio. */
function checkOrder(
  op: BuyOperation | SellOperation,
  options: ApplyOptions,
): Checked<{ ticker: string; units: number; price: number; amountCents: number; feeCents: number }> {
  const ticker = checkTicker(op.ticker);
  if (!ticker.ok) return ticker;
  if (op.type === 'buy' && options.isKnownTicker && !options.isKnownTicker(ticker.value)) {
    return reject('unknown_ticker', `${citeTicker(ticker.value, options)} no está en el catálogo del simulador.`);
  }
  const units = checkShares(op.shares);
  if (!units.ok) return units;
  const price = checkPrice(op.price);
  if (!price.ok) return price;
  const amount = checkPositiveEur(op.amount, 'El importe de la orden');
  if (!amount.ok) return amount;
  const fee = checkFee(op.fee);
  if (!fee.ok) return fee;

  const expected = grossCents(units.value, price.value);
  if (amount.value !== expected) {
    return reject(
      'invalid_amount',
      `El importe de la orden (${fmtEur(fromCents(amount.value))}) no coincide con participaciones × precio (${fmtEur(fromCents(expected))}).`,
    );
  }
  return {
    ok: true,
    value: {
      ticker: ticker.value,
      units: units.value,
      price: price.value,
      amountCents: amount.value,
      feeCents: fee.value,
    },
  };
}

function applyBuy(internal: InternalState, op: BuyOperation, options: ApplyOptions): Rejection | null {
  const order = checkOrder(op, options);
  if (!order.ok) return order;
  const { ticker, units, price, amountCents, feeCents } = order.value;

  const totalCents = amountCents + feeCents;
  if (totalCents > internal.cashCents) {
    return reject(
      'insufficient_cash',
      `No hay efectivo suficiente: la compra cuesta ${fmtEur(fromCents(totalCents))} (comisión incluida) y tienes ${fmtEur(fromCents(internal.cashCents))}.`,
    );
  }

  internal.cashCents -= totalCents;
  internal.feesCents += feeCents;
  const lots = internal.lotsByTicker.get(ticker) ?? [];
  lots.push({ operationId: op.id, ticker, acquiredAt: op.executedAt, units, price, feeCents });
  internal.lotsByTicker.set(ticker, lots);
  return null;
}

/** Resultado de consumir lotes FIFO al vender. */
export interface FifoConsumption {
  /** Lotes que siguen vivos tras la venta (el primero puede quedar parcial). */
  remaining: FifoLot[];
  /** Parte de cada lote que se vende, con su comisión de compra proporcional. */
  consumed: FifoLot[];
}

/** Reparte la comisión de un lote entre la parte que se vende y la que queda (en céntimos). */
function splitLotFee(lot: InternalLot, soldUnits: number): { soldFee: number; keptFee: number } {
  if (soldUnits >= lot.units) return { soldFee: lot.feeCents, keptFee: 0 };
  const keptFee = Math.round((lot.feeCents * (lot.units - soldUnits)) / lot.units);
  return { soldFee: lot.feeCents - keptFee, keptFee };
}

function consumeInternal(lots: InternalLot[], unitsToSell: number): { remaining: InternalLot[]; consumed: InternalLot[] } {
  const remaining: InternalLot[] = [];
  const consumed: InternalLot[] = [];
  let pending = unitsToSell;
  for (const lot of lots) {
    if (pending <= 0) {
      remaining.push({ ...lot });
      continue;
    }
    const sold = Math.min(pending, lot.units);
    const { soldFee, keptFee } = splitLotFee(lot, sold);
    consumed.push({ ...lot, units: sold, feeCents: soldFee });
    if (lot.units > sold) remaining.push({ ...lot, units: lot.units - sold, feeCents: keptFee });
    pending -= sold;
  }
  return { remaining, consumed };
}

/**
 * Consume lotes FIFO (los más antiguos primero) para vender `shares` participaciones.
 * Lo usa la venta y lo puede reutilizar el cálculo de impuestos (SBX-05) para saber el coste
 * de cada parte vendida. Lanza un error si se piden más participaciones de las que hay en los lotes.
 */
export function consumeFifo(lots: readonly FifoLot[], shares: Shares): FifoConsumption {
  const units = toUnits(shares);
  const internalLots: InternalLot[] = lots.map((lot) => ({
    operationId: lot.operationId,
    ticker: lot.ticker,
    acquiredAt: lot.acquiredAt,
    units: toUnits(lot.shares),
    price: lot.price,
    feeCents: toCents(lot.fee),
  }));
  const available = internalLots.reduce((sum, lot) => sum + lot.units, 0);
  if (units > available) {
    throw new Error(`consumeFifo: se piden ${fmtShares(shares)} participaciones y los lotes solo tienen ${fmtShares(fromUnits(available))}.`);
  }
  const { remaining, consumed } = consumeInternal(internalLots, units);
  return { remaining: remaining.map(lotToPublic), consumed: consumed.map(lotToPublic) };
}

/** Rechaza vender más participaciones de las que se tienen. `held` y `units` van en diezmilésimas. */
function rejectOversell(ticker: string, held: number, units: number, options: ApplyOptions): Rejection {
  const name = citeTicker(ticker, options);
  return reject(
    'insufficient_shares',
    held <= 0
      ? `No tienes participaciones de ${name} para vender.`
      : `Solo tienes ${fmtShares(fromUnits(held))} participaciones de ${name} y quieres vender ${fmtShares(fromUnits(units))}.`,
  );
}

function applySell(internal: InternalState, op: SellOperation, options: ApplyOptions): Rejection | null {
  const order = checkOrder(op, options);
  if (!order.ok) return order;
  const { ticker, units, amountCents, feeCents } = order.value;

  const held = heldUnits(internal, ticker);
  if (units > held) return rejectOversell(ticker, held, units, options);
  // La comisión se cobra del importe de la venta; si es mayor, del efectivo que haya.
  const cashAfter = internal.cashCents + amountCents - feeCents;
  if (cashAfter < 0) {
    return reject(
      'insufficient_cash',
      `No hay efectivo suficiente para pagar la comisión de ${fmtEur(fromCents(feeCents))}.`,
    );
  }

  const { remaining } = consumeInternal(internal.lotsByTicker.get(ticker) ?? [], units);
  if (remaining.length > 0) internal.lotsByTicker.set(ticker, remaining);
  else internal.lotsByTicker.delete(ticker);
  internal.cashCents = cashAfter;
  internal.feesCents += feeCents;
  return null;
}

function applyCashOut(internal: InternalState, amount: unknown, label: string, kind: 'fee' | 'custody'): Rejection | null {
  const cents = checkPositiveEur(amount, label);
  if (!cents.ok) return cents;
  if (cents.value > internal.cashCents) {
    return reject(
      'insufficient_cash',
      `No hay efectivo suficiente para pagar ${kind === 'fee' ? 'la comisión' : 'la custodia'} de ${fmtEur(fromCents(cents.value))}: tienes ${fmtEur(fromCents(internal.cashCents))}.`,
    );
  }
  internal.cashCents -= cents.value;
  if (kind === 'fee') internal.feesCents += cents.value;
  else internal.custodyCents += cents.value;
  return null;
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
  const limit = Date.parse(exDate);
  let held = 0;
  for (const op of operations) {
    if (op.type !== 'buy' && op.type !== 'sell') continue;
    if (op.ticker !== ticker) continue;
    if (!(Date.parse(op.executedAt) < limit)) continue;
    held = roundShares(held + (op.type === 'buy' ? op.shares : -op.shares));
  }
  return Math.max(0, held);
}

function applyDividend(
  internal: InternalState,
  op: DividendOperation,
  options: ApplyOptions,
  previous: readonly LedgerOperation[],
): Rejection | null {
  const ticker = checkTicker(op.ticker);
  if (!ticker.ok) return ticker;
  const gross = checkPositiveEur(op.amount, 'El dividendo bruto');
  if (!gross.ok) return gross;
  if (typeof op.withholding !== 'number' || !Number.isFinite(op.withholding) || op.withholding < 0 || op.withholding >= 1) {
    return reject('invalid_amount', 'La retención del dividendo debe ser una fracción entre 0 y 1 (0.19 = 19 %).');
  }
  const net = checkPositiveEur(op.netAmount, 'El dividendo neto');
  if (!net.ok) return net;
  const expectedNet = toCents(roundEur(fromCents(gross.value) * (1 - op.withholding)));
  if (net.value !== expectedNet) {
    return reject(
      'invalid_amount',
      `El dividendo neto (${fmtEur(fromCents(net.value))}) no coincide con el bruto menos la retención (${fmtEur(fromCents(expectedNet))}).`,
    );
  }
  // Un dividendo publicado tarde se añade al libro después de la venta: manda lo que se tenía en la fecha ex.
  if (heldUnits(internal, ticker.value) <= 0 && sharesHeldBefore(previous, ticker.value, op.exDate) <= 0) {
    return reject(
      'insufficient_shares',
      `No tienes participaciones de ${citeTicker(ticker.value, options)}: no corresponde cobrar su dividendo.`,
    );
  }
  internal.cashCents += net.value;
  internal.dividendsNetCents += net.value;
  return null;
}

/** `previous` son las operaciones ya aplicadas; solo hacen falta para los dividendos de posiciones cerradas. */
function applyToInternal(
  internal: InternalState,
  op: LedgerOperation,
  options: ApplyOptions,
  previous: readonly LedgerOperation[],
): Rejection | null {
  switch (op.type) {
    case 'deposit': {
      const cents = checkPositiveEur(op.amount, 'El ingreso');
      if (!cents.ok) return cents;
      internal.cashCents += cents.value;
      internal.depositedCents += cents.value;
      return null;
    }
    case 'buy':
      return applyBuy(internal, op, options);
    case 'sell':
      return applySell(internal, op, options);
    case 'fee':
      return applyCashOut(internal, op.amount, 'La comisión', 'fee');
    case 'custody':
      return applyCashOut(internal, op.amount, 'La custodia', 'custody');
    case 'dividend':
      return applyDividend(internal, op, options, previous);
    default: {
      const unknownType = (op as { type?: unknown }).type;
      return reject('invalid_amount', `Tipo de operación desconocido: ${String(unknownType)}.`);
    }
  }
}

function applyToState(
  state: LedgerState,
  op: LedgerOperation,
  options: ApplyOptions,
  previous: readonly LedgerOperation[],
): ApplyOperationResult {
  const internal = toInternal(state);
  const rejection = applyToInternal(internal, op, options, previous);
  if (rejection) return rejection;
  return { ok: true, state: toPublic(internal, state) };
}

/**
 * Aplica una operación a un estado y devuelve el estado nuevo, o el motivo del rechazo.
 * No modifica el estado recibido. Sin el libro delante, un dividendo exige tener la posición abierta;
 * para cobrar el de una posición ya vendida usa `appendOperation`.
 */
export function applyOperation(state: LedgerState, op: LedgerOperation, options: ApplyOptions = {}): ApplyOperationResult {
  return applyToState(state, op, options, []);
}

/** Rechazo al derivar el estado, con la posición de la operación que falló. */
export type DeriveRejection = Rejection & { index: number; operationId: string };

export type DeriveStateResult = { ok: true; state: LedgerState } | DeriveRejection;

/**
 * Deriva el estado de una cartera aplicando sus operaciones en el orden recibido (el de alta).
 * Si alguna es inválida o repite una clave de idempotencia, devuelve el motivo y su posición:
 * un libro guardado nunca debería contener una operación así.
 */
export function deriveLedgerState(operations: readonly LedgerOperation[], options: ApplyOptions = {}): DeriveStateResult {
  const internal = toInternal(createEmptyState());
  const seenKeys = new Set<string>();
  for (let index = 0; index < operations.length; index++) {
    const op = operations[index];
    if (seenKeys.has(op.idempotencyKey)) {
      return {
        ...reject('duplicate', `La operación con clave ${op.idempotencyKey} está repetida.`),
        index,
        operationId: op.id,
      };
    }
    seenKeys.add(op.idempotencyKey);
    const previous = op.type === 'dividend' ? operations.slice(0, index) : [];
    const rejection = applyToInternal(internal, op, options, previous);
    if (rejection) return { ...rejection, index, operationId: op.id };
  }
  return { ok: true, state: toPublic(internal) };
}

/**
 * Valida una operación nueva contra el libro existente: rechaza claves de idempotencia repetidas
 * y aplica la operación al estado derivado. Pensado para la API antes de guardar.
 */
export function appendOperation(
  operations: readonly LedgerOperation[],
  op: LedgerOperation,
  options: ApplyOptions = {},
): ApplyOperationResult {
  if (operations.some((existing) => existing.idempotencyKey === op.idempotencyKey)) {
    return reject('duplicate', 'Esta operación ya se registró.');
  }
  const derived = deriveLedgerState(operations, options);
  if (!derived.ok) return { ok: false, code: derived.code, reason: derived.reason };
  return applyToState(derived.state, op, options, operations);
}

// ─── Presupuestos de órdenes ─────────────────────────────────────────────────

/** Orden calculada lista para registrar como `buy` o `sell` (falta id, fechas y clave). */
export interface OrderQuote {
  ticker: string;
  shares: Shares;
  price: EUR;
  /** Importe bruto: participaciones × precio, al céntimo. */
  amount: EUR;
  fee: EUR;
  /** Efectivo tras la orden. */
  cashAfter: EUR;
}

export type QuoteResult = { ok: true; quote: OrderQuote } | Rejection;

export interface BuyQuoteInput {
  ticker: string;
  price: EUR;
  fee: EUR;
  /** Participaciones a comprar (4 decimales). Usa esto o `budget`. */
  shares?: Shares;
  /**
   * Euros máximos a gastar, comisión incluida. Se calculan las participaciones máximas (redondeadas
   * hacia abajo a 4 decimales) cuyo importe más la comisión no supera el presupuesto.
   */
  budget?: EUR;
}

/**
 * Prepara una compra: calcula participaciones e importe y comprueba que hay efectivo suficiente.
 * La comisión la decide el llamador (reglas del bróker, SBX-04).
 */
export function quoteBuy(state: LedgerState, input: BuyQuoteInput, options: ApplyOptions = {}): QuoteResult {
  const ticker = checkTicker(input.ticker);
  if (!ticker.ok) return ticker;
  if (options.isKnownTicker && !options.isKnownTicker(ticker.value)) {
    return reject('unknown_ticker', `${citeTicker(ticker.value, options)} no está en el catálogo del simulador.`);
  }
  const price = checkPrice(input.price);
  if (!price.ok) return price;
  const fee = checkFee(input.fee);
  if (!fee.ok) return fee;
  const cashCents = toCents(state.cash);

  let units: number;
  if (input.shares !== undefined) {
    const checked = checkShares(input.shares);
    if (!checked.ok) return checked;
    units = checked.value;
  } else if (input.budget !== undefined) {
    const budget = checkPositiveEur(input.budget, 'El importe a invertir');
    if (!budget.ok) return budget;
    const spendable = budget.value - fee.value;
    if (spendable <= 0) {
      return reject('invalid_amount', `El importe a invertir no cubre la comisión de ${fmtEur(fromCents(fee.value))}.`);
    }
    // Participaciones máximas hacia abajo y ajuste por si el redondeo del importe se pasa.
    units = Math.floor((spendable / EUR_SCALE / price.value) * SHARES_SCALE + SCALE_TOLERANCE);
    while (units > 0 && grossCents(units, price.value) > spendable) units--;
    if (units <= 0) {
      return reject('invalid_shares', `Con ${fmtEur(fromCents(budget.value))} no llega para 0,0001 participaciones a ${fmtEur(price.value)}.`);
    }
  } else {
    return reject('invalid_shares', 'Indica las participaciones o el importe a invertir.');
  }

  const rawGross = roundEur((units / SHARES_SCALE) * price.value);
  if (!Number.isFinite(rawGross) || rawGross > MAX_LEDGER_EUR) {
    return reject('invalid_amount', 'El importe de la orden supera el límite máximo permitido.');
  }
  const amountCents = grossCents(units, price.value);
  if (amountCents <= 0) {
    return reject('invalid_amount', 'El importe de la orden es inferior a un céntimo.');
  }
  const totalCents = amountCents + fee.value;
  if (totalCents > cashCents) {
    return reject(
      'insufficient_cash',
      `No hay efectivo suficiente: la compra cuesta ${fmtEur(fromCents(totalCents))} (comisión incluida) y tienes ${fmtEur(fromCents(cashCents))}.`,
    );
  }
  return {
    ok: true,
    quote: {
      ticker: ticker.value,
      shares: fromUnits(units),
      price: price.value,
      amount: fromCents(amountCents),
      fee: fromCents(fee.value),
      cashAfter: fromCents(cashCents - totalCents),
    },
  };
}

export interface SellQuoteInput {
  ticker: string;
  price: EUR;
  fee: EUR;
  /** Participaciones a vender (4 decimales). Si se omite, se vende la posición entera. */
  shares?: Shares;
}

/** Prepara una venta: comprueba participaciones disponibles y efectivo para la comisión. */
export function quoteSell(state: LedgerState, input: SellQuoteInput, options: ApplyOptions = {}): QuoteResult {
  const ticker = checkTicker(input.ticker);
  if (!ticker.ok) return ticker;
  const price = checkPrice(input.price);
  if (!price.ok) return price;
  const fee = checkFee(input.fee);
  if (!fee.ok) return fee;

  const position = state.positions.find((p) => p.ticker === ticker.value);
  const heldU = position ? toUnits(position.shares) : 0;
  let units: number;
  if (input.shares === undefined) {
    units = heldU;
    if (units <= 0) return rejectOversell(ticker.value, heldU, units, options);
  } else {
    const checked = checkShares(input.shares);
    if (!checked.ok) return checked;
    units = checked.value;
  }
  if (units > heldU) return rejectOversell(ticker.value, heldU, units, options);
  const rawGross = roundEur((units / SHARES_SCALE) * price.value);
  if (!Number.isFinite(rawGross) || rawGross > MAX_LEDGER_EUR) {
    return reject('invalid_amount', 'El importe de la orden supera el límite máximo permitido.');
  }
  const amountCents = grossCents(units, price.value);
  if (amountCents <= 0) {
    return reject('invalid_amount', 'El importe de la orden es inferior a un céntimo.');
  }
  const cashAfter = toCents(state.cash) + amountCents - fee.value;
  if (cashAfter < 0) {
    return reject('insufficient_cash', `No hay efectivo suficiente para pagar la comisión de ${fmtEur(fromCents(fee.value))}.`);
  }
  return {
    ok: true,
    quote: {
      ticker: ticker.value,
      shares: fromUnits(units),
      price: price.value,
      amount: fromCents(amountCents),
      fee: fromCents(fee.value),
      cashAfter: fromCents(cashAfter),
    },
  };
}

// ─── Consultas ───────────────────────────────────────────────────────────────

/** Posición de un ticker, o `undefined` si no hay participaciones. */
export function getPosition(state: LedgerState, ticker: string): Position | undefined {
  return state.positions.find((p) => p.ticker === ticker);
}

/**
 * Valor de mercado de las posiciones con los precios indicados (ticker → precio en EUR).
 * Las posiciones sin precio se valoran a coste y se devuelven en `missingPrices`, para que la
 * interfaz lo indique en vez de valorar mal en silencio.
 */
export function valuePositions(
  state: LedgerState,
  prices: Readonly<Record<string, number | undefined>>,
): { positionsValue: EUR; totalValue: EUR; missingPrices: string[] } {
  let positionsCents = 0;
  const missingPrices: string[] = [];
  for (const position of state.positions) {
    const price = Object.prototype.hasOwnProperty.call(prices, position.ticker) ? prices[position.ticker] : undefined;
    if (typeof price === 'number' && Number.isFinite(price) && price > 0) {
      positionsCents += grossCents(toUnits(position.shares), price);
    } else {
      missingPrices.push(position.ticker);
      positionsCents += toCents(position.cost);
    }
  }
  return {
    positionsValue: fromCents(positionsCents),
    totalValue: fromCents(positionsCents + toCents(state.cash)),
    missingPrices,
  };
}
