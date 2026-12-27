// Construcción de órdenes con comisión del bróker para el simulador con dinero ficticio (SBX-10).
//
// Funciones PURAS (sin red, sin React, sin reloj) que unen las comisiones por bróker de `fees.ts`
// (SBX-04) con los presupuestos exactos del libro `quoteBuy` y `quoteSell` de `ledger.ts` (SBX-03).
// Resuelven el punto fijo `amount + fee(amount) <= budget` para cualquier bróker de `BROKER_CONFIGS`,
// tanto de comisión fija (Trade Republic, banca tradicional) como porcentual o mixta (MyInvestor, ING).
//
// Reutilizable tanto en el servidor (`api/sandbox.ts`) como en la previsualización de órdenes (SBX-14).
import { SHARES_DECIMALS } from '../../types/sandbox.js';
import type {
  BuyOperation,
  EUR,
  LedgerOperation,
  LedgerRejectionCode,
  LedgerState,
  SellOperation,
  Shares,
} from '../../types/sandbox.js';
import { calculateOrderFee, getBrokerRule } from './fees.js';
import type { OrderFeeOptions } from './fees.js';
import {
  MAX_LEDGER_EUR,
  MAX_LEDGER_PRICE,
  MAX_LEDGER_SHARES,
  createEmptyState,
  orderAmount,
  quoteBuy,
  quoteSell,
  roundShares,
} from './ledger.js';
import type { ApplyOptions, QuoteResult } from './ledger.js';

const EUR_CENTS_SCALE = 100;
const SHARES_SCALE = 10 ** SHARES_DECIMALS; // diezmilésimas de participación

const toCents = (eur: number): number => Math.round(eur * EUR_CENTS_SCALE);

export interface BrokerBuyQuoteInput {
  brokerId: string;
  ticker: string;
  /** Precio por participación fijado en EUR (máximo 4 decimales). */
  price: EUR;
  /** Participaciones exactas a comprar (máximo 4 decimales). Mutuamente excluyente con `budget`. */
  shares?: Shares;
  /** Importe total máximo a gastar en EUR, comisión del bróker incluida. Mutuamente excluyente con `shares`. */
  budget?: EUR;
  feeOptions?: OrderFeeOptions;
}

export interface BrokerSellQuoteInput {
  brokerId: string;
  ticker: string;
  /** Precio por participación fijado en EUR (máximo 4 decimales). */
  price: EUR;
  /** Participaciones a vender (máximo 4 decimales). Si se omite, vende la posición completa. */
  shares?: Shares;
}

function rejectQuote(code: LedgerRejectionCode, reason: string): QuoteResult {
  return { ok: false, code, reason };
}

/**
 * Prepara una orden manual de compra aplicando la comisión del bróker elegido:
 * - Con `shares`: calcula `amount = orderAmount(shares, price)` y `fee = calculateOrderFee(...)`,
 *   y valida efectivo disponible con `quoteBuy`.
 * - Con `budget`: halla por búsqueda binaria el máximo número de participaciones (a 4 decimales)
 *   tal que `orderAmount(shares, price) + calculateOrderFee(brokerId, 'buy', amount) <= budget`,
 *   y valida después contra el efectivo disponible en `state.cash` mediante `quoteBuy`.
 */
export function quoteBrokerBuy(
  state: LedgerState,
  input: BrokerBuyQuoteInput,
  options: ApplyOptions = {},
): QuoteResult {
  try {
    getBrokerRule(input.brokerId);
  } catch (err) {
    return rejectQuote('invalid_amount', err instanceof Error ? err.message : 'Bróker desconocido.');
  }

  if (input.shares !== undefined && input.budget !== undefined) {
    return rejectQuote(
      'invalid_shares',
      'Indica las participaciones o el importe total a invertir, pero no ambos a la vez.',
    );
  }

  if (input.shares !== undefined) {
    if (
      typeof input.price !== 'number' ||
      !Number.isFinite(input.price) ||
      input.price <= 0 ||
      input.price > MAX_LEDGER_PRICE
    ) {
      return quoteBuy(state, { ticker: input.ticker, price: input.price, fee: 0, shares: input.shares }, options);
    }
    if (
      typeof input.shares !== 'number' ||
      !Number.isFinite(input.shares) ||
      input.shares <= 0 ||
      input.shares > MAX_LEDGER_SHARES
    ) {
      return quoteBuy(state, { ticker: input.ticker, price: input.price, fee: 0, shares: input.shares }, options);
    }
    const gross = orderAmount(input.shares, input.price);
    if (!Number.isFinite(gross) || gross > MAX_LEDGER_EUR) {
      return rejectQuote('invalid_amount', 'El importe de la orden supera el límite máximo permitido.');
    }
    const fee = gross > 0 ? calculateOrderFee(input.brokerId, 'buy', gross, input.feeOptions) : 0;
    return quoteBuy(state, { ticker: input.ticker, price: input.price, fee, shares: input.shares }, options);
  }

  if (input.budget !== undefined) {
    if (
      typeof input.price !== 'number' ||
      !Number.isFinite(input.price) ||
      input.price <= 0 ||
      input.price > MAX_LEDGER_PRICE
    ) {
      return quoteBuy(state, { ticker: input.ticker, price: input.price, fee: 0, budget: input.budget }, options);
    }
    if (
      typeof input.budget !== 'number' ||
      !Number.isFinite(input.budget) ||
      input.budget <= 0 ||
      input.budget > MAX_LEDGER_EUR
    ) {
      return quoteBuy(state, { ticker: input.ticker, price: input.price, fee: 0, budget: input.budget }, options);
    }

    // Validamos primero que `budget` tenga como máximo 2 decimales y el ticker sea válido usando `quoteBuy` con comisión mínima.
    const minFee = calculateOrderFee(input.brokerId, 'buy', 0.01, input.feeOptions);
    const budgetCents = toCents(input.budget);
    if (Math.abs(input.budget * EUR_CENTS_SCALE - budgetCents) > 1e-6 * Math.max(1, Math.abs(budgetCents))) {
      return quoteBuy(state, { ticker: input.ticker, price: input.price, fee: minFee, budget: input.budget }, options);
    }
    if (budgetCents <= toCents(minFee)) {
      return quoteBuy(state, { ticker: input.ticker, price: input.price, fee: minFee, budget: input.budget }, options);
    }

    // Como `orderAmount` y `calculateOrderFee` son monótonas no decrecientes respecto a las unidades,
    // la búsqueda binaria encuentra las participaciones máximas exactas cuyo coste total no supera `budget`.
    const maxSafeUnits = Math.round(MAX_LEDGER_SHARES * SHARES_SCALE);
    const maxUnits = Math.min(
      maxSafeUnits,
      Math.max(1, Math.floor((input.budget / input.price) * SHARES_SCALE) + 2),
    );
    let low = 1;
    let high = maxUnits;
    let bestUnits = 0;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const midShares = roundShares(mid / SHARES_SCALE);
      const amount = orderAmount(midShares, input.price);
      if (!Number.isFinite(amount) || amount > MAX_LEDGER_EUR) {
        high = mid - 1;
        continue;
      }
      const fee = amount > 0 ? calculateOrderFee(input.brokerId, 'buy', amount, input.feeOptions) : minFee;
      const totalCents = toCents(amount) + toCents(fee);

      if (totalCents <= budgetCents) {
        bestUnits = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    if (bestUnits <= 0) {
      return quoteBuy(state, { ticker: input.ticker, price: input.price, fee: minFee, budget: input.budget }, options);
    }

    const finalShares = roundShares(bestUnits / SHARES_SCALE);
    const finalAmount = orderAmount(finalShares, input.price);
    if (finalAmount <= 0) {
      return quoteBuy(state, { ticker: input.ticker, price: input.price, fee: minFee, budget: input.budget }, options);
    }

    const finalFee = calculateOrderFee(input.brokerId, 'buy', finalAmount, input.feeOptions);
    return quoteBuy(state, { ticker: input.ticker, price: input.price, fee: finalFee, shares: finalShares }, options);
  }

  return quoteBuy(state, { ticker: input.ticker, price: input.price, fee: 0 }, options);
}

/**
 * Prepara una orden manual de venta aplicando la comisión del bróker elegido.
 * Si `shares` se omite, calcula la venta de toda la posición abierta del ETF.
 */
export function quoteBrokerSell(
  state: LedgerState,
  input: BrokerSellQuoteInput,
  options: ApplyOptions = {},
): QuoteResult {
  try {
    getBrokerRule(input.brokerId);
  } catch (err) {
    return rejectQuote('invalid_amount', err instanceof Error ? err.message : 'Bróker desconocido.');
  }

  if (
    typeof input.price !== 'number' ||
    !Number.isFinite(input.price) ||
    input.price <= 0 ||
    input.price > MAX_LEDGER_PRICE
  ) {
    return quoteSell(state, { ticker: input.ticker, price: input.price, fee: 0, shares: input.shares }, options);
  }

  const normalizedTicker = typeof input.ticker === 'string' ? input.ticker.trim() : '';
  const position = state.positions.find((p) => p.ticker === normalizedTicker);
  const targetShares = input.shares ?? position?.shares;

  if (
    typeof targetShares !== 'number' ||
    !Number.isFinite(targetShares) ||
    targetShares <= 0 ||
    targetShares > MAX_LEDGER_SHARES
  ) {
    return quoteSell(state, { ticker: input.ticker, price: input.price, fee: 0, shares: input.shares }, options);
  }

  const gross = orderAmount(targetShares, input.price);
  if (!Number.isFinite(gross) || gross > MAX_LEDGER_EUR) {
    return rejectQuote('invalid_amount', 'El importe de la orden supera el límite máximo permitido.');
  }
  const fee = gross > 0 ? calculateOrderFee(input.brokerId, 'sell', gross) : 0;
  return quoteSell(state, { ticker: input.ticker, price: input.price, fee, shares: input.shares }, options);
}

/** Orden manual tal como la pide el usuario, antes de que el servidor fije el precio. */
export interface ManualOrderRequest {
  side: 'buy' | 'sell';
  ticker: string;
  /** Participaciones exactas. Una venta sin `shares` es de toda la posición. */
  shares?: Shares;
  /** Importe total de una compra, comisión incluida. */
  budget?: EUR;
}

/** Participaciones que había de ese ETF justo antes de `recorded`. */
function sharesHeldBeforeOrder(
  operations: readonly LedgerOperation[],
  recorded: BuyOperation | SellOperation,
): Shares {
  let held = 0;
  for (const op of operations) {
    if (op.idempotencyKey === recorded.idempotencyKey) break;
    if (op.type === 'buy' && op.ticker === recorded.ticker) held = roundShares(held + op.shares);
    if (op.type === 'sell' && op.ticker === recorded.ticker) held = roundShares(held - op.shares);
  }
  return held;
}

/**
 * Distingue un reintento (misma clave, misma orden) de una clave reutilizada con otra cantidad.
 *
 * El libro no guarda si se pidió un importe, unas participaciones o la posición entera, así que se
 * recalcula cuántas participaciones daría la petición con el precio y el bróker de la operación ya
 * registrada. `operations` es el libro completo, en orden, con `recorded` dentro.
 */
export function isSameManualOrder(
  recorded: LedgerOperation,
  request: ManualOrderRequest,
  context: { brokerId: string; operations: readonly LedgerOperation[] },
): recorded is BuyOperation | SellOperation {
  if (recorded.type !== 'buy' && recorded.type !== 'sell') return false;
  if (recorded.type !== request.side || recorded.ticker !== request.ticker) return false;

  if (request.shares !== undefined) {
    return roundShares(request.shares) === recorded.shares;
  }
  if (request.side === 'sell') {
    return sharesHeldBeforeOrder(context.operations, recorded) === recorded.shares;
  }
  if (request.budget === undefined) return false;

  // Con el propio importe como efectivo basta: el coste total de la orden nunca lo supera.
  const requote = quoteBrokerBuy(
    { ...createEmptyState(), cash: request.budget },
    {
      brokerId: context.brokerId,
      ticker: recorded.ticker,
      price: recorded.price,
      budget: request.budget,
    },
    { isKnownTicker: () => true },
  );
  return requote.ok && requote.quote.shares === recorded.shares;
}
